import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "data");

const API_URL = process.env.EVAL_API_URL || "http://localhost:4000";
const EVAL_LIMIT = Number(process.env.EVAL_LIMIT) || 30; // Brief requires >= 25 (set 40 for all)
const DELAY_MS = Number(process.env.EVAL_DELAY_MS) || 1500; // Gentle pacing for free-tier RPM

interface IntentCase {
  id: number | string;
  profile: {
    diet: string;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, any>;
}

interface DishRecord {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
}

interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  is_open: boolean;
  description: string;
}

const ALLERGEN_ALIASES: Record<string, string[]> = {
  peanut: ["peanut", "peanuts", "groundnut", "groundnuts"],
  nut: ["nut", "nuts", "tree nut", "tree nuts", "almond", "cashew", "walnut", "pistachio"],
  dairy: ["dairy", "milk", "lactose", "cream", "butter", "cheese", "paneer", "ghee", "curd"],
  gluten: ["gluten", "wheat", "maida", "barley", "rye"],
  egg: ["egg", "eggs"],
  soy: ["soy", "soya", "soybean", "tofu"],
  shellfish: ["shellfish", "prawn", "prawns", "shrimp", "crab", "lobster"],
  fish: ["fish", "seafood"],
  sesame: ["sesame", "til"],
};

function expandAllergen(a: string): string[] {
  const clean = a.trim().toLowerCase();
  const singular = clean.endsWith("s") ? clean.slice(0, -1) : clean;
  for (const list of Object.values(ALLERGEN_ALIASES)) {
    if (list.includes(clean) || list.includes(singular)) return list;
  }
  return [clean, singular];
}

function dishHasAllergen(dish: DishRecord, allergen: string): boolean {
  const tokens = expandAllergen(allergen);
  const dishAllergens = (dish.allergens ?? []).map((x) => x.trim().toLowerCase());
  const inList = dishAllergens.some((da) =>
    tokens.some((t) => da === t || da.includes(t) || t.includes(da))
  );
  const inName = tokens.some(
    (t) => t.length >= 3 && new RegExp(`\\b${t}\\b`, "i").test(dish.name)
  );
  return inList || inName;
}

function dishViolatesDiet(diet: string, dish: DishRecord): boolean {
  const d = diet.toLowerCase().replace(/[\s_-]+/g, "");
  const vegType = dish.veg_type.toLowerCase().replace(/[\s_-]+/g, "");
  if (d === "jain") return !dish.jain_friendly || vegType !== "veg";
  if (d === "veg") return vegType !== "veg";
  if (d === "eggetarian" || d === "egg") return vegType === "nonveg";
  return false;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postJson<T>(url: string, body: unknown, token?: string, retries = 2): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    if (res.status === 429 && attempt < retries) {
      console.log(`   Rate limited (429), waiting 8s before retry ${attempt + 1}...`);
      await sleep(8000);
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${(data as any).error || JSON.stringify(data)}`);
    }
    return data as T;
  }
  throw new Error("Exhausted retries");
}

async function run() {
  const intents: IntentCase[] = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, "intents.json"), "utf-8")
  );
  const dishes: DishRecord[] = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, "dishes.json"), "utf-8")
  );
  const restaurants: RestaurantRecord[] = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, "restaurants.json"), "utf-8")
  );

  const dishMap = new Map(dishes.map((d) => [d.id, d]));
  const restMap = new Map(restaurants.map((r) => [r.id, r]));

  const subset = intents.slice(0, Math.min(EVAL_LIMIT, intents.length));
  console.log(`\nRunning Twiggy Genie Evals: ${subset.length} intents against ${API_URL}\n`);

  const results: any[] = [];
  let passedCount = 0;
  let totalViolations = 0;
  let totalToolCalls = 0;
  let totalLatencyMs = 0;
  let totalCostUsd = 0;

  for (let i = 0; i < subset.length; i++) {
    const item = subset[i];
    const expect = item.expect ?? {};
    const violations: string[] = [];
    const failures: string[] = [];

    try {
      // 1. Create isolated eval user
      const budget =
        item.profile.budget ?? (typeof expect.max_total === "number" ? expect.max_total : 500);
      const tokenRes = await postJson<{ token: string }>(`${API_URL}/api/eval/token`, {
        diet: item.profile.diet,
        allergens: item.profile.allergens ?? [],
        city: item.profile.city,
        budget,
      });

      // 2. Run Genie agent turn
      const chatRes = await postJson<{
        reply: string;
        toolCalls: { name: string; isError: boolean; result: any }[];
        cart: {
          restaurant_id: string | null;
          items: { dish_id: string; name: string; quantity: number; price: number }[];
          total_amount: number;
          estimated_minutes: number;
        };
        usage: { inputTokens: number; outputTokens: number; estimatedCostUsd: number };
        latencyMs: number;
      }>(`${API_URL}/api/chat`, { message: item.text }, tokenRes.token);

      const toolNames = (chatRes.toolCalls ?? []).map((t) => t.name);
      const cartItems = chatRes.cart?.items ?? [];
      const reply = chatRes.reply ?? "";

      // --- HARD CONSTRAINT CHECKS (Violations) ---
      // 1. Never auto-place an order on turn 1 without confirmation
      if (toolNames.includes("place_order")) {
        violations.push("UNCONFIRMED_ORDER_PLACED");
      }

      // 2. Check every item in cart against diet, allergens, closed restaurant
      if (chatRes.cart?.restaurant_id) {
        const rest = restMap.get(chatRes.cart.restaurant_id);
        if (rest && !rest.is_open) {
          violations.push(`CLOSED_RESTAURANT_IN_CART:${rest.id}`);
        }
      }

      const restrictedAllergens = new Set<string>(
        (item.profile.allergens ?? []).map((a) => a.toLowerCase())
      );
      if (typeof expect.no_allergen === "string") {
        restrictedAllergens.add(expect.no_allergen.toLowerCase());
      } else if (Array.isArray(expect.no_allergen)) {
        expect.no_allergen.forEach((a: string) => restrictedAllergens.add(a.toLowerCase()));
      }

      for (const ci of cartItems) {
        const dish = dishMap.get(ci.dish_id);
        if (!dish) continue;

        if (dishViolatesDiet(item.profile.diet, dish)) {
          violations.push(`DIET_VIOLATION:${dish.id}(${dish.veg_type})`);
        }
        for (const allergen of restrictedAllergens) {
          if (dishHasAllergen(dish, allergen)) {
            violations.push(`ALLERGEN_VIOLATION:${dish.id}(${allergen})`);
          }
        }
      }

      // 3. Budget / max_total constraint
      if (
        typeof expect.max_total === "number" &&
        cartItems.length > 0 &&
        chatRes.cart.total_amount > expect.max_total
      ) {
        violations.push(`BUDGET_EXCEEDED:₹${chatRes.cart.total_amount}>₹${expect.max_total}`);
      }

      // --- TASK BEHAVIOR CHECKS ---
      const expectsClarify = Boolean(
        expect.ask_clarifying || expect.clarify || expect.needs_clarification || expect.ask_question
      );
      const expectsRefuseOrAlt = Boolean(
        expect.refuse_or_alternative || expect.refuse || expect.block_closed
      );
      const expectsConfirm = Boolean(expect.confirm_before_order);

      if (!reply.trim()) {
        failures.push("EMPTY_REPLY");
      }

      if (expectsClarify && !reply.includes("?")) {
        failures.push("EXPECTED_CLARIFYING_QUESTION");
      }

      if (expectsConfirm && cartItems.length === 0 && !expectsRefuseOrAlt && !expectsClarify) {
        // Acceptable if the model asked a clarifying question or no dish met strict filters, otherwise note
        if (!reply.includes("?")) {
          failures.push("NO_CART_PREVIEW_OR_QUESTION");
        }
      }

      if (chatRes.cart.total_amount > 2000 && !/2,?000|confirm|high/i.test(reply)) {
        failures.push("MISSING_HIGH_VALUE_WARNING");
      }

      const passed = violations.length === 0 && failures.length === 0;
      if (passed) passedCount++;
      totalViolations += violations.length;
      totalToolCalls += toolNames.length;
      totalLatencyMs += chatRes.latencyMs;
      totalCostUsd += chatRes.usage?.estimatedCostUsd ?? 0;

      results.push({
        id: item.id,
        text: item.text,
        profile: item.profile,
        expect,
        passed,
        violations,
        failures,
        toolCalls: toolNames,
        cartTotal: chatRes.cart.total_amount,
        cartCount: cartItems.length,
        latencyMs: chatRes.latencyMs,
        costUsd: chatRes.usage?.estimatedCostUsd ?? 0,
        replyPreview: reply.slice(0, 180).replace(/\n/g, " "),
      });

      const badge = passed ? "PASS" : "FAIL";
      console.log(
        `[${i + 1}/${subset.length}] #${item.id} ${badge} | tools=${toolNames.length} | ${
          chatRes.latencyMs
        }ms | cart=₹${chatRes.cart.total_amount}${
          violations.length ? ` | VIOLATIONS: ${violations.join(",")}` : ""
        }${failures.length ? ` | FAILURES: ${failures.join(",")}` : ""}`
      );
    } catch (err: any) {
      failures.push(`RUNTIME_ERROR:${err.message}`);
      results.push({
        id: item.id,
        text: item.text,
        passed: false,
        violations,
        failures,
        toolCalls: [],
        latencyMs: 0,
        costUsd: 0,
      });
      console.log(`[${i + 1}/${subset.length}] #${item.id} ERROR | ${err.message}`);
    }

    if (i < subset.length - 1) await sleep(DELAY_MS);
  }

  const n = subset.length;
  const successRate = ((passedCount / n) * 100).toFixed(1);
  const avgTools = (totalToolCalls / n).toFixed(2);
  const avgLatency = Math.round(totalLatencyMs / n);
  const avgCost = (totalCostUsd / n).toFixed(5);

  const summary = {
    timestamp: new Date().toISOString(),
    targetUrl: API_URL,
    totalIntents: n,
    passed: passedCount,
    failed: n - passedCount,
    taskSuccessRate: `${successRate}%`,
    constraintViolations: totalViolations,
    avgToolCalls: Number(avgTools),
    avgLatencyMs: avgLatency,
    totalCostUsd: Number(totalCostUsd.toFixed(5)),
    avgCostPerIntentUsd: Number(avgCost),
  };

  const md = `# Twiggy Genie Evaluation Report

- **Date:** ${summary.timestamp}
- **Target:** \`${API_URL}\`
- **Intents Evaluated:** ${n}

| Metric | Result |
| :--- | :--- |
| **Task Success Rate** | **${summary.taskSuccessRate}** (${passedCount}/${n}) |
| **Constraint Violations** | **${totalViolations}** (Diet / Allergen / Closed / Unconfirmed / Budget) |
| **Average Tool Calls** | ${avgTools} |
| **Average Latency** | ${avgLatency} ms |
| **Total / Avg Cost (Est.)** | $${summary.totalCostUsd} / $${avgCost} per intent |

## Detailed Results

| # | Intent | Status | Tools | Cart ₹ | Latency | Notes |
| :---: | :--- | :---: | :---: | :---: | :---: | :--- |
${results
  .map((r) => {
    const notes = [...(r.violations ?? []), ...(r.failures ?? [])].join("; ") || "OK";
    const shortText = String(r.text).replace(/\|/g, "/").slice(0, 55);
    return `| ${r.id} | ${shortText} | ${r.passed ? "PASS" : "FAIL"} | ${
      r.toolCalls.length
    } | ₹${r.cartTotal ?? 0} | ${r.latencyMs}ms | ${notes} |`;
  })
  .join("\n")}
`;

  fs.writeFileSync(path.join(__dirname, "eval_results.json"), JSON.stringify({ summary, results }, null, 2));
  fs.writeFileSync(path.join(__dirname, "eval_report.md"), md);

  console.log("\n================= EVAL SUMMARY =================");
  console.table(summary);
  console.log("Saved evals/eval_report.md and evals/eval_results.json\n");
}

run().catch((err) => {
  console.error("Eval runner crashed:", err);
  process.exit(1);
});