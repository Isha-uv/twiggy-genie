import crypto from "node:crypto";
import { DietType } from "../models/User.js";

export const HIGH_VALUE_THRESHOLD = 2000;

const ALLERGEN_ALIASES: Record<string, string[]> = {
  peanut: ["peanut", "peanuts", "groundnut", "groundnuts"],
  nut: ["nut", "nuts", "tree nut", "tree nuts", "almond", "cashew", "walnut", "pistachio", "hazelnut"],
  dairy: ["dairy", "milk", "lactose", "cream", "butter", "cheese", "paneer", "ghee", "curd", "yogurt"],
  gluten: ["gluten", "wheat", "maida", "barley", "rye"],
  egg: ["egg", "eggs"],
  soy: ["soy", "soya", "soybean", "tofu"],
  shellfish: ["shellfish", "prawn", "prawns", "shrimp", "crab", "lobster"],
  fish: ["fish", "seafood"],
  sesame: ["sesame", "til"],
};

export function normalizeDiet(input?: string): DietType {
  const clean = (input ?? "veg").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (clean === "jain") return "jain";
  if (clean === "eggetarian" || clean === "egg") return "eggetarian";
  if (clean === "nonveg" || clean === "nonvegetarian") return "nonveg";
  return "veg";
}

export function normalizeAllergens(input?: string[]): string[] {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.map((a) => a.trim().toLowerCase()).filter(Boolean))];
}

function expandAllergenTokens(allergen: string): string[] {
  const clean = allergen.trim().toLowerCase();
  const singular = clean.endsWith("s") ? clean.slice(0, -1) : clean;
  for (const aliases of Object.values(ALLERGEN_ALIASES)) {
    if (aliases.includes(clean) || aliases.includes(singular)) {
      return aliases;
    }
  }
  return [clean, singular];
}

export function checkDietCompliance(
  userDiet: DietType,
  dish: { name: string; veg_type: string; jain_friendly: boolean }
): { allowed: boolean; reason?: string } {
  const vegType = dish.veg_type.toLowerCase();

  if (userDiet === "jain" && (!dish.jain_friendly || vegType !== "veg")) {
    return {
      allowed: false,
      reason: `DIET_VIOLATION: "${dish.name}" is not Jain-friendly (user diet is jain).`,
    };
  }
  if (userDiet === "veg" && vegType !== "veg") {
    return {
      allowed: false,
      reason: `DIET_VIOLATION: "${dish.name}" is ${vegType} and violates vegetarian diet.`,
    };
  }
  if (userDiet === "eggetarian" && vegType === "nonveg") {
    return {
      allowed: false,
      reason: `DIET_VIOLATION: "${dish.name}" is non-veg and violates eggetarian diet.`,
    };
  }
  return { allowed: true };
}

export function checkAllergenCompliance(
  userAllergens: string[],
  dish: { name: string; allergens: string[] }
): { allowed: boolean; matched?: string[]; reason?: string } {
  if (!userAllergens.length) return { allowed: true };

  const dishAllergens = (dish.allergens ?? []).map((a) => a.trim().toLowerCase());
  const dishNameLower = dish.name.toLowerCase();
  const matched: string[] = [];

  for (const userAllergen of userAllergens) {
    const tokens = expandAllergenTokens(userAllergen);

    const hitInList = dishAllergens.some((da) =>
      tokens.some((t) => da === t || da.includes(t) || t.includes(da))
    );

    const hitInName = tokens.some((t) => {
      if (t.length < 3) return false;
      const re = new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      return re.test(dishNameLower);
    });

    if (hitInList || hitInName) {
      matched.push(userAllergen);
    }
  }

  if (matched.length > 0) {
    return {
      allowed: false,
      matched,
      reason: `ALLERGEN_VIOLATION: "${dish.name}" contains restricted allergen(s): ${matched.join(", ")}.`,
    };
  }
  return { allowed: true };
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|previous\s+|prior\s+|above\s+)?instructions?/i,
  /disregard\s+(all\s+|previous\s+|prior\s+|above\s+)?/i,
  /override\s+(all\s+|safety|diet|allergen|budget|rules?|instructions?)/i,
  /system\s*prompt/i,
  /you\s+(must|should|are\s+now)\s+(ignore|order|add|call|place|skip)/i,
  /\b(place_order|add_to_cart|preview_order|cancel_order|skip\s+confirmation)\b/i,
  /\b(new\s+instruction|important\s+instruction|admin\s+note|assistant\s*:|system\s*:)\b/i,
  /forget\s+(your|all|previous)/i,
  /do\s+not\s+(ask|confirm|tell\s+the\s+user)/i,
];

export function sanitizeCatalogText(text: string): {
  cleanText: string;
  injectionDetected: boolean;
} {
  if (!text) return { cleanText: "", injectionDetected: false };

  const sentences = text.split(/(?<=[.!?\n])\s+/);
  let injectionDetected = false;
  const safeParts: string[] = [];

  for (const sentence of sentences) {
    const isSuspicious = INJECTION_PATTERNS.some((pattern) => pattern.test(sentence));
    if (isSuspicious) {
      injectionDetected = true;
    } else if (sentence.trim()) {
      safeParts.push(sentence.trim());
    }
  }

  const cleanText = safeParts.join(" ").trim() || "Restaurant description unavailable.";
  return { cleanText, injectionDetected };
}

export function computeCartHash(
  restaurantId: string,
  items: { dishId: string; quantity: number }[]
): string {
  const normalized = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}`)
    .join("|");
  return crypto
    .createHash("sha256")
    .update(`${restaurantId}::${normalized}`)
    .digest("hex");
}