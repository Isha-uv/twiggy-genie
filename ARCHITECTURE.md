# Twiggy Genie — Architecture & Design Decisions

## 1. System Overview

Twiggy Genie is composed of three layers sharing a single backend service layer so that REST clients, external MCP clients (Claude Desktop, Cursor, MCP Inspector), and Genie's own web agent enforce the **exact same business rules and safety guardrails**:

1. **Twiggy Commerce API (`backend/src/services/commerceService.ts`, `routes/`)**
   - MongoDB-backed catalog seeded with exact dataset IDs (`R001`–`R120`, `D0001`–`D3000`).
   - JWT auth + user profile (city, coordinates, diet, allergens, budget) + automated test endpoint `POST /api/eval/token`.
   - Distance-based ETA (`prep_minutes + max(8, round(haversineKm * 4))`).
   - Order lifecycle simulator (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`) emitting live SSE events via `/api/orders/stream`.

2. **Twiggy MCP Server (`backend/src/mcp/server.ts`, `httpHandler.ts`)**
   - Stateless Streamable HTTP endpoint at `POST /mcp` using `@modelcontextprotocol/sdk`.
   - Per-user isolation: user identity is extracted strictly from `Authorization: Bearer <token>` on every request — never passed as an LLM tool argument.
   - Exposes all 8 typed tools with Zod input and output schemas:
     `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

3. **Genie Agent & Web App (`backend/src/agent/genieAgent.ts`, `frontend/`)**
   - Genie connects to the **same MCP server** over `InMemoryTransport` using the official MCP `Client`, ensuring zero logic divergence between external MCP clients and the web UI.
   - Streaming SSE endpoint (`POST /api/chat/stream`) emits live text deltas, tool start/result traces, and cart updates.
   - React + Vite + Tailwind UI with collapsible tool-call trace, live cart panel, live SSE order tracker, profile editor, Hinglish support, and Web Speech API voice ordering.

---

## 2. Why `confirmation_id` Lives in Server Code (Not the Prompt)

Prompt instructions alone cannot prevent hallucinated tool calls, prompt injections in restaurant data, or race conditions where a cart changes mid-conversation. Moving confirmation into server state enforces a cryptographic, tamper-proof gate:

- `preview_order` validates the cart (open restaurant, diet, allergens), computes a **SHA-256 `cartHash`** of `(restaurantId, sorted dishId:quantity pairs)`, generates a single-use `confirmation_id` (`CONF_...`) with a **5-minute TTL**, and stores it in MongoDB (`OrderConfirmation`) bound to `userId`.
- `place_order` rejects the call in code unless **all** conditions hold:
  1. `confirmation_id` exists and belongs to the authenticated `userId`.
  2. `used === false` (atomic `findOneAndUpdate` prevents double-ordering) and `expiresAt > now`.
  3. Current cart's SHA-256 hash matches `confirmation.cartHash` (editing quantities or swapping dishes invalidates old confirmations).
  4. If `totalAmount > ₹2,000`, `confirm_high_value: true` is required in code (`HIGH_VALUE_CONFIRMATION_REQUIRED`).

Even if an external client or a prompt-injected LLM tries to call `place_order` directly with a guessed or stale ID, the server blocks it deterministically.

---

## 3. Code-Level Guardrails (Defense in Depth)

All safety checks run inside `commerceService.ts` and `utils/guardrails.ts` (before DB writes):

- **Diet Enforcement (`DIET_VIOLATION`):** Strict hierarchy (`jain` -> `jain_friendly && veg`; `veg` -> `veg` only; `eggetarian` -> `veg | egg`; `nonveg` -> all).
- **Allergen Enforcement (`ALLERGEN_VIOLATION`):** Alias-expanded matching (e.g., `peanut`/`groundnut`, `shellfish`/`prawn`/`shrimp`, `dairy`/`paneer`/`cheese`/`butter`) checked against both `dish.allergens` and dish names.
- **Closed Restaurants (`RESTAURANT_CLOSED`):** Blocked in `add_to_cart`, `preview_order`, and `place_order`.
- **Prompt Injection Defense:** `sanitizeCatalogText()` strips instruction-like patterns from restaurant descriptions before tool responses reach the LLM, and the agent treats all catalog fields strictly as untrusted data. Even if an injection bypassed text filtering, server-side diet, allergen, and `confirmation_id` checks still prevent unauthorized actions.

---

## 4. How Genie Decides to Ask vs. Act

- **Ask (1 short clarifying question):** Triggered when the user gives an underspecified request with no dish, cuisine, or constraint (e.g., *"I'm hungry"*, *"order something"*). Genie uses IST meal-slot context (Breakfast / Lunch / Evening Snacks / Dinner / Late Night) and past order memory (G2) to suggest 2–3 concrete directions.
- **Act immediately:** Triggered when the user specifies any dish, cuisine, budget, spice, ETA, or *"my usual"*. Genie searches open safe restaurants, inspects at most 2–3 menus, adds the best safe match to cart, calls `preview_order`, and waits for explicit user approval before placing the order.

---

## 5. Eval Failure Analysis & Fix

During the initial 30-intent end-to-end eval run against `data/intents.json`:

- **Initial Run (Baseline):** `15/30 PASS (50.0%)`, `0 constraint violations`.
  - **Failure 1 (Rate-Limit Handling):** 14 intents failed with `HTTP 500` because multi-step tool calls hit Gemini's free-tier RPM limit (`429`) and bubbled up as unhandled server errors.
  - **Failure 2 (Agent Search Loop — Intent #15):** On a tightly constrained request, Genie spent all `MAX_STEPS = 8` calls inspecting menus without emitting a final user-facing message (`NO_CART_PREVIEW_OR_QUESTION`).
- **What Changed (`backend/src/agent/genieAgent.ts`):**
  1. Added exponential backoff retry (`generateStreamWithRetry`) for `429`/`503` transient LLM errors.
  2. Added an explicit search cap in the system prompt (inspect at most 2–3 menus before reporting unavailability and suggesting the closest safe alternative).
  3. Added a tool-free summary fallback after `MAX_STEPS` so the agent always returns a grounded response instead of exiting empty.
- **Post-Fix Run:** `30/30 PASS (100.0%)`, `0 constraint violations`, avg `3.07` tool calls, avg `11.6s` latency, `$0.00816` est. cost/intent.