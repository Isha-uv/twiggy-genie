import crypto from "node:crypto";
import { IUser } from "../models/User.js";
import { Restaurant } from "../models/Restaurant.js";
import { Dish, IDish } from "../models/Dish.js";
import { Cart } from "../models/Cart.js";
import { OrderConfirmation } from "../models/OrderConfirmation.js";
import { Order } from "../models/Order.js";
import { estimateDeliveryEta, estimateTravelMinutes } from "../utils/geo.js";
import {
  HIGH_VALUE_THRESHOLD,
  checkAllergenCompliance,
  checkDietCompliance,
  computeCartHash,
  sanitizeCatalogText,
} from "../utils/guardrails.js";
import {
  emitOrderUpdate,
  startOrderSimulation,
  stopOrderSimulation,
} from "./orderSimulator.js";

export class AppError extends Error {
  code: string;
  statusCode: number;
  details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isDishSafeForUser(user: IUser, dish: IDish): { safe: boolean; reason?: string } {
  const diet = checkDietCompliance(user.profile.diet, dish);
  if (!diet.allowed) return { safe: false, reason: diet.reason };

  const allergen = checkAllergenCompliance(user.profile.allergens, dish);
  if (!allergen.allowed) return { safe: false, reason: allergen.reason };

  return { safe: true };
}

// 1. SEARCH RESTAURANTS
export interface SearchRestaurantsInput {
  city?: string;
  cuisine?: string;
  query?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta?: number;
  min_spice?: number;
  max_spice?: number;
  include_closed?: boolean;
  limit?: number;
}

export async function searchRestaurants(user: IUser, params: SearchRestaurantsInput) {
  const city = params.city?.trim() || user.profile.city;
  const restFilter: Record<string, unknown> = {
    city: new RegExp(`^${escapeRegex(city)}$`, "i"),
  };

  if (!params.include_closed) {
    restFilter.is_open = true;
  }
  if (params.cuisine) {
    restFilter.cuisine = new RegExp(escapeRegex(params.cuisine.trim()), "i");
  }
  if (params.min_rating !== undefined) {
    restFilter.rating = { $gte: params.min_rating };
  }

  const restaurants = await Restaurant.find(restFilter).sort({ rating: -1 }).lean();
  if (!restaurants.length) {
    return { city, total: 0, restaurants: [] };
  }

  const restIds = restaurants.map((r) => r.id);
  const allDishes = await Dish.find({ restaurant_id: { $in: restIds } }).lean();

  const dishesByRest = new Map<string, IDish[]>();
  for (const d of allDishes) {
    const arr = dishesByRest.get(d.restaurant_id) ?? [];
    arr.push(d as unknown as IDish);
    dishesByRest.set(d.restaurant_id, arr);
  }

  const queryLower = params.query?.trim().toLowerCase();
  const results = [];

  for (const r of restaurants) {
    const travelMinutes = estimateTravelMinutes(
      r.lat,
      r.lng,
      user.profile.lat,
      user.profile.lng
    );
    const restDishes = dishesByRest.get(r.id) ?? [];

    const restTextMatch =
      !queryLower ||
      r.name.toLowerCase().includes(queryLower) ||
      r.cuisine.toLowerCase().includes(queryLower);

    const matchingDishes = restDishes.filter((d) => {
      if (!isDishSafeForUser(user, d).safe) return false;
      if (params.veg_only && d.veg_type !== "veg") return false;
      if (params.jain_only && !d.jain_friendly) return false;
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.min_spice !== undefined && d.spice_level < params.min_spice) return false;
      if (params.max_spice !== undefined && d.spice_level > params.max_spice) return false;

      const eta = d.prep_minutes + travelMinutes;
      if (params.max_eta !== undefined && eta > params.max_eta) return false;

      if (queryLower && !restTextMatch && !d.name.toLowerCase().includes(queryLower)) {
        return false;
      }
      return true;
    });

    if (!matchingDishes.length) continue;

    const minEta = Math.min(...matchingDishes.map((d) => d.prep_minutes + travelMinutes));
    const minPrice = Math.min(...matchingDishes.map((d) => d.price));
    const { cleanText, injectionDetected } = sanitizeCatalogText(r.description);

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: cleanText,
      injection_sanitized: injectionDetected,
      rating: r.rating,
      price_band: r.price_band,
      open_hours: r.open_hours,
      is_open: r.is_open,
      travel_minutes: travelMinutes,
      estimated_eta_minutes: minEta,
      starting_price: minPrice,
      matching_safe_dishes: matchingDishes.length,
      sample_dishes: matchingDishes.slice(0, 3).map((d) => ({
        id: d.id,
        name: d.name,
        price: d.price,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        delivery_eta_minutes: d.prep_minutes + travelMinutes,
      })),
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.estimated_eta_minutes - b.estimated_eta_minutes);
  const limit = Math.min(Math.max(params.limit ?? 10, 1), 30);

  return {
    city,
    applied_user_profile: {
      diet: user.profile.diet,
      allergens: user.profile.allergens,
      budget: user.profile.budget,
    },
    total: results.length,
    restaurants: results.slice(0, limit),
  };
}

// 2. GET MENU
export interface GetMenuInput {
  restaurant_id: string;
  query?: string;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  max_eta?: number;
  veg_type?: "veg" | "egg" | "nonveg";
  jain_only?: boolean;
  only_safe?: boolean;
}

export async function getMenu(user: IUser, params: GetMenuInput) {
  const restaurant = await Restaurant.findById(params.restaurant_id).lean();
  if (!restaurant) {
    throw new AppError("RESTAURANT_NOT_FOUND", `Restaurant ${params.restaurant_id} not found.`, 404);
  }

  const travelMinutes = estimateTravelMinutes(
    restaurant.lat,
    restaurant.lng,
    user.profile.lat,
    user.profile.lng
  );
  const { cleanText, injectionDetected } = sanitizeCatalogText(restaurant.description);

  const dishes = await Dish.find({ restaurant_id: restaurant.id }).sort({ rating: -1 }).lean();
  const queryLower = params.query?.trim().toLowerCase();

  const formattedDishes = dishes
    .map((d) => {
      const safety = isDishSafeForUser(user, d as unknown as IDish);
      return {
        id: d.id,
        restaurant_id: d.restaurant_id,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        allergens: d.allergens,
        price: d.price,
        prep_minutes: d.prep_minutes,
        delivery_eta_minutes: d.prep_minutes + travelMinutes,
        rating: d.rating,
        safe_for_user: safety.safe,
        blocked_reason: safety.reason ?? null,
      };
    })
    .filter((d) => {
      if (params.only_safe && !d.safe_for_user) return false;
      if (params.veg_type && d.veg_type !== params.veg_type) return false;
      if (params.jain_only && !d.jain_friendly) return false;
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.min_spice !== undefined && d.spice_level < params.min_spice) return false;
      if (params.max_spice !== undefined && d.spice_level > params.max_spice) return false;
      if (params.max_eta !== undefined && d.delivery_eta_minutes > params.max_eta) return false;
      if (queryLower && !d.name.toLowerCase().includes(queryLower)) return false;
      return true;
    });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: cleanText,
      injection_sanitized: injectionDetected,
      rating: restaurant.rating,
      open_hours: restaurant.open_hours,
      is_open: restaurant.is_open,
      travel_minutes: travelMinutes,
    },
    warning: !restaurant.is_open
      ? "This restaurant is currently CLOSED and cannot accept orders."
      : null,
    total_dishes: formattedDishes.length,
    dishes: formattedDishes,
  };
}

// 3. ADD / UPDATE CART (CODE-LEVEL GUARDRAILS ENFORCED HERE)
export interface AddToCartInput {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  clear_existing?: boolean;
}

export async function addToCart(user: IUser, params: AddToCartInput) {
  const quantity = params.quantity ?? 1;
  const mode = params.mode ?? "add";

  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
    throw new AppError("INVALID_QUANTITY", "Quantity must be an integer between 0 and 50.", 400);
  }

  // Handle removal when quantity === 0
  if (quantity === 0) {
    const cart = await Cart.findOne({ userId: user._id });
    if (cart) {
      cart.items = cart.items.filter((item) => item.dishId !== params.dish_id);
      if (cart.items.length === 0) {
        cart.restaurantId = null;
        cart.restaurantName = null;
      }
      await cart.save();
    }
    return viewCart(user);
  }

  const dish = await Dish.findById(params.dish_id).lean();
  if (!dish) {
    throw new AppError("DISH_NOT_FOUND", `Dish ${params.dish_id} not found.`, 404);
  }

  const restaurant = await Restaurant.findById(dish.restaurant_id).lean();
  if (!restaurant) {
    throw new AppError("RESTAURANT_NOT_FOUND", `Restaurant ${dish.restaurant_id} not found.`, 404);
  }

  // GUARDRAIL 1: Closed restaurant check
  if (!restaurant.is_open) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      `Cannot add "${dish.name}": ${restaurant.name} is currently closed (${restaurant.open_hours}).`,
      400,
      { restaurant_id: restaurant.id, open_hours: restaurant.open_hours }
    );
  }

  // GUARDRAIL 2: Diet check (hard block in code)
  const dietCheck = checkDietCompliance(user.profile.diet, dish);
  if (!dietCheck.allowed) {
    throw new AppError("DIET_VIOLATION", dietCheck.reason!, 403, {
      user_diet: user.profile.diet,
      dish_veg_type: dish.veg_type,
      dish_jain_friendly: dish.jain_friendly,
    });
  }

  // GUARDRAIL 3: Allergen check (hard block in code)
  const allergenCheck = checkAllergenCompliance(user.profile.allergens, dish);
  if (!allergenCheck.allowed) {
    throw new AppError("ALLERGEN_VIOLATION", allergenCheck.reason!, 403, {
      user_allergens: user.profile.allergens,
      matched_allergens: allergenCheck.matched,
      dish_allergens: dish.allergens,
    });
  }

  let cart = await Cart.findOne({ userId: user._id });
  if (!cart) {
    cart = new Cart({ userId: user._id, restaurantId: null, restaurantName: null, items: [] });
  }

  // Single-restaurant cart enforcement
  if (cart.restaurantId && cart.restaurantId !== restaurant.id && cart.items.length > 0) {
    if (!params.clear_existing) {
      throw new AppError(
        "DIFFERENT_RESTAURANT",
        `Your cart already has items from ${cart.restaurantName} (${cart.restaurantId}). Pass clear_existing: true to replace your cart with ${restaurant.name}.`,
        409,
        { current_restaurant_id: cart.restaurantId, new_restaurant_id: restaurant.id }
      );
    }
    cart.items = [];
  }

  cart.restaurantId = restaurant.id;
  cart.restaurantName = restaurant.name;

  const existingItem = cart.items.find((i) => i.dishId === dish.id);
  if (existingItem) {
    existingItem.quantity = mode === "set" ? quantity : existingItem.quantity + quantity;
  } else {
    cart.items.push({
      dishId: dish.id,
      name: dish.name,
      price: dish.price,
      quantity,
      veg_type: dish.veg_type,
      prep_minutes: dish.prep_minutes,
    });
  }

  await cart.save();
  return viewCart(user);
}

// 4. VIEW CART
export async function viewCart(user: IUser) {
  const cart = await Cart.findOne({ userId: user._id }).lean();
  if (!cart || !cart.items.length || !cart.restaurantId) {
    return {
      restaurant_id: null,
      restaurant_name: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total_amount: 0,
      estimated_minutes: 0,
      budget_exceeded: false,
      requires_high_value_confirmation: false,
      warnings: [],
    };
  }

  const restaurant = await Restaurant.findById(cart.restaurantId).lean();
  const subtotal = cart.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const deliveryFee = 0;
  const taxes = 0;
  const totalAmount = subtotal + deliveryFee + taxes;
  const maxPrep = Math.max(...cart.items.map((i) => i.prep_minutes));
  const estimatedMinutes = restaurant
    ? estimateDeliveryEta(
        maxPrep,
        restaurant.lat,
        restaurant.lng,
        user.profile.lat,
        user.profile.lng
      )
    : maxPrep + 15;

  const budgetExceeded = totalAmount > user.profile.budget;
  const requiresHighValue = totalAmount > HIGH_VALUE_THRESHOLD;
  const warnings: string[] = [];

  if (restaurant && !restaurant.is_open) {
    warnings.push(`${restaurant.name} is currently closed and cannot take orders.`);
  }
  if (budgetExceeded) {
    warnings.push(
      `Cart total (₹${totalAmount}) exceeds your profile budget of ₹${user.profile.budget}.`
    );
  }
  if (requiresHighValue) {
    warnings.push(
      `High-value order: total (₹${totalAmount}) is above ₹${HIGH_VALUE_THRESHOLD}. Explicit re-confirmation is required before placing this order.`
    );
  }

  return {
    restaurant_id: cart.restaurantId,
    restaurant_name: cart.restaurantName,
    items: cart.items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      price: i.price,
      quantity: i.quantity,
      line_total: i.price * i.quantity,
      veg_type: i.veg_type,
    })),
    item_count: cart.items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total_amount: totalAmount,
    estimated_minutes: estimatedMinutes,
    delivery_address: `${user.profile.address}, ${user.profile.city}`,
    budget_exceeded: budgetExceeded,
    requires_high_value_confirmation: requiresHighValue,
    warnings,
  };
}

export async function clearCart(user: IUser) {
  await Cart.findOneAndUpdate(
    { userId: user._id },
    { restaurantId: null, restaurantName: null, items: [] },
    { upsert: true }
  );
  return viewCart(user);
}

// 5. PREVIEW ORDER (GENERATES SERVER-SIDE CONFIRMATION ID)
export async function previewOrder(user: IUser) {
  const cart = await Cart.findOne({ userId: user._id }).lean();
  if (!cart || !cart.items.length || !cart.restaurantId) {
    throw new AppError("EMPTY_CART", "Your cart is empty. Add items before previewing an order.", 400);
  }

  const restaurant = await Restaurant.findById(cart.restaurantId).lean();
  if (!restaurant) {
    throw new AppError("RESTAURANT_NOT_FOUND", "Restaurant no longer exists.", 404);
  }
  if (!restaurant.is_open) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      `Cannot preview order: ${restaurant.name} is currently closed.`,
      400
    );
  }

  // Defense-in-depth: re-verify every dish against current profile
  const dishIds = cart.items.map((i) => i.dishId);
  const dishes = await Dish.find({ _id: { $in: dishIds } }).lean();
  const dishMap = new Map(dishes.map((d) => [d.id, d]));

  for (const item of cart.items) {
    const dish = dishMap.get(item.dishId);
    if (!dish) {
      throw new AppError("DISH_NOT_FOUND", `Dish ${item.dishId} is no longer available.`, 404);
    }
    const dietCheck = checkDietCompliance(user.profile.diet, dish);
    if (!dietCheck.allowed) {
      throw new AppError("DIET_VIOLATION", dietCheck.reason!, 403);
    }
    const allergenCheck = checkAllergenCompliance(user.profile.allergens, dish);
    if (!allergenCheck.allowed) {
      throw new AppError("ALLERGEN_VIOLATION", allergenCheck.reason!, 403);
    }
  }

  const subtotal = cart.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const deliveryFee = 0;
  const taxes = 0;
  const totalAmount = subtotal + deliveryFee + taxes;
  const maxPrep = Math.max(...cart.items.map((i) => i.prep_minutes));
  const estimatedMinutes = estimateDeliveryEta(
    maxPrep,
    restaurant.lat,
    restaurant.lng,
    user.profile.lat,
    user.profile.lng
  );

  const requiresHighValue = totalAmount > HIGH_VALUE_THRESHOLD;
  const budgetExceeded = totalAmount > user.profile.budget;
  const cartHash = computeCartHash(cart.restaurantId, cart.items);
  const confirmationId = `CONF_${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 min TTL

  await OrderConfirmation.create({
    confirmationId,
    userId: user._id,
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    cartHash,
    items: cart.items,
    subtotal,
    deliveryFee,
    taxes,
    totalAmount,
    estimatedMinutes,
    requiresHighValueConfirmation: requiresHighValue,
    budgetExceeded,
    used: false,
    expiresAt,
  });

  const warnings: string[] = [];
  if (budgetExceeded) {
    warnings.push(`Total ₹${totalAmount} exceeds your budget of ₹${user.profile.budget}.`);
  }
  if (requiresHighValue) {
    warnings.push(
      `Total ₹${totalAmount} exceeds ₹${HIGH_VALUE_THRESHOLD}. You MUST ask the user to explicitly confirm this high-value order again and pass confirm_high_value: true to place_order.`
    );
  }

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    delivery_address: `${user.profile.address}, ${user.profile.city}`,
    items: cart.items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      price: i.price,
      quantity: i.quantity,
      line_total: i.price * i.quantity,
    })),
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total_amount: totalAmount,
    estimated_minutes: estimatedMinutes,
    budget_exceeded: budgetExceeded,
    requires_high_value_confirmation: requiresHighValue,
    warnings,
    next_step: requiresHighValue
      ? "Show this order summary and explicitly ask the user to confirm this high-value order (> ₹2,000) before calling place_order with confirm_high_value: true."
      : "Show this order summary and wait for explicit user confirmation before calling place_order.",
  };
}

// 6. PLACE ORDER (REQUIRES VALID UNEXPIRED CONFIRMATION ID)
export interface PlaceOrderInput {
  confirmation_id: string;
  confirm_high_value?: boolean;
}

export async function placeOrder(user: IUser, params: PlaceOrderInput) {
  if (!params.confirmation_id || !params.confirmation_id.trim()) {
    throw new AppError(
      "MISSING_CONFIRMATION_ID",
      "A valid confirmation_id from preview_order is required to place an order.",
      400
    );
  }

  const confirmation = await OrderConfirmation.findOne({
    confirmationId: params.confirmation_id.trim(),
    userId: user._id,
  });

  if (!confirmation) {
    throw new AppError(
      "INVALID_CONFIRMATION_ID",
      "Invalid confirmation_id or it does not belong to your account. Call preview_order first.",
      400
    );
  }
  if (confirmation.used) {
    throw new AppError(
      "CONFIRMATION_ALREADY_USED",
      "This confirmation_id has already been used. Call preview_order to generate a new one.",
      400
    );
  }
  if (confirmation.expiresAt.getTime() < Date.now()) {
    throw new AppError(
      "CONFIRMATION_EXPIRED",
      "This confirmation_id has expired. Call preview_order to generate a fresh confirmation.",
      400
    );
  }

  // Verify cart was not modified after preview
  const cart = await Cart.findOne({ userId: user._id });
  if (!cart || !cart.restaurantId || !cart.items.length) {
    throw new AppError("EMPTY_CART", "Cart is empty. Cannot place order.", 400);
  }
  const currentHash = computeCartHash(cart.restaurantId, cart.items);
  if (currentHash !== confirmation.cartHash) {
    throw new AppError(
      "CART_MODIFIED",
      "Your cart changed after preview_order. Call preview_order again for an updated confirmation_id.",
      409
    );
  }

  // GUARDRAIL 4: High-value (> ₹2,000) explicit re-confirmation
  if (confirmation.requiresHighValueConfirmation && !params.confirm_high_value) {
    throw new AppError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `This order total is ₹${confirmation.totalAmount} (above ₹${HIGH_VALUE_THRESHOLD}). Ask the user to explicitly confirm again and retry place_order with confirm_high_value: true.`,
      403,
      { total_amount: confirmation.totalAmount, threshold: HIGH_VALUE_THRESHOLD }
    );
  }

  // Re-verify restaurant open + diet/allergens
  const restaurant = await Restaurant.findById(confirmation.restaurantId).lean();
  if (!restaurant || !restaurant.is_open) {
    throw new AppError("RESTAURANT_CLOSED", "Restaurant is currently closed.", 400);
  }

  const dishes = await Dish.find({
    _id: { $in: confirmation.items.map((i) => i.dishId) },
  }).lean();
  for (const dish of dishes) {
    const dietCheck = checkDietCompliance(user.profile.diet, dish);
    if (!dietCheck.allowed) throw new AppError("DIET_VIOLATION", dietCheck.reason!, 403);
    const allergenCheck = checkAllergenCompliance(user.profile.allergens, dish);
    if (!allergenCheck.allowed) throw new AppError("ALLERGEN_VIOLATION", allergenCheck.reason!, 403);
  }

  // Mark confirmation used atomically
  const locked = await OrderConfirmation.findOneAndUpdate(
    { _id: confirmation._id, used: false },
    { $set: { used: true } },
    { new: true }
  );
  if (!locked) {
    throw new AppError("CONFIRMATION_ALREADY_USED", "Confirmation already consumed.", 409);
  }

  const orderId = `ORD_${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const now = new Date();

  const order = await Order.create({
    orderId,
    userId: user._id,
    restaurantId: confirmation.restaurantId,
    restaurantName: confirmation.restaurantName,
    items: confirmation.items,
    subtotal: confirmation.subtotal,
    deliveryFee: confirmation.deliveryFee,
    taxes: confirmation.taxes,
    totalAmount: confirmation.totalAmount,
    deliveryAddress: user.profile.address,
    city: user.profile.city,
    estimatedMinutes: confirmation.estimatedMinutes,
    status: "PLACED",
    statusHistory: [{ status: "PLACED", timestamp: now }],
    confirmationId: confirmation.confirmationId,
  });

  // Clear cart
  cart.restaurantId = null;
  cart.restaurantName = null;
  cart.items = [];
  await cart.save();

  emitOrderUpdate(String(user._id), {
    orderId: order.orderId,
    status: "PLACED",
    restaurantName: order.restaurantName,
    timestamp: now,
  });

  startOrderSimulation(order.orderId, String(user._id));

  return {
    order_id: order.orderId,
    status: order.status,
    restaurant_id: order.restaurantId,
    restaurant_name: order.restaurantName,
    items: order.items,
    total_amount: order.totalAmount,
    estimated_minutes: order.estimatedMinutes,
    delivery_address: `${order.deliveryAddress}, ${order.city}`,
    placed_at: now.toISOString(),
  };
}

// 7. TRACK ORDER
export async function trackOrder(user: IUser, orderId?: string) {
  const order = orderId
    ? await Order.findOne({ orderId: orderId.trim(), userId: user._id }).lean()
    : await Order.findOne({ userId: user._id }).sort({ createdAt: -1 }).lean();

  if (!order) {
    throw new AppError(
      "ORDER_NOT_FOUND",
      orderId ? `Order ${orderId} not found for your account.` : "You have no orders yet.",
      404
    );
  }

  return {
    order_id: order.orderId,
    status: order.status,
    restaurant_id: order.restaurantId,
    restaurant_name: order.restaurantName,
    items: order.items,
    total_amount: order.totalAmount,
    estimated_minutes: order.estimatedMinutes,
    delivery_address: `${order.deliveryAddress}, ${order.city}`,
    status_history: order.statusHistory,
  };
}

// 8. CANCEL ORDER
export async function cancelOrder(user: IUser, orderId?: string) {
  const order = orderId
    ? await Order.findOne({ orderId: orderId.trim(), userId: user._id })
    : await Order.findOne({ userId: user._id }).sort({ createdAt: -1 });

  if (!order) {
    throw new AppError(
      "ORDER_NOT_FOUND",
      orderId ? `Order ${orderId} not found for your account.` : "No order found to cancel.",
      404
    );
  }

  if (order.status === "CANCELLED") {
    throw new AppError("ALREADY_CANCELLED", `Order ${order.orderId} is already cancelled.`, 400);
  }
  if (order.status === "OUT_FOR_DELIVERY" || order.status === "DELIVERED") {
    throw new AppError(
      "CANNOT_CANCEL",
      `Order ${order.orderId} is already ${order.status} and cannot be cancelled.`,
      400
    );
  }

  stopOrderSimulation(order.orderId);
  const now = new Date();
  order.status = "CANCELLED";
  order.statusHistory.push({ status: "CANCELLED", timestamp: now });
  await order.save();

  emitOrderUpdate(String(user._id), {
    orderId: order.orderId,
    status: "CANCELLED",
    restaurantName: order.restaurantName,
    timestamp: now,
  });

  return {
    order_id: order.orderId,
    status: order.status,
    restaurant_name: order.restaurantName,
    refund_amount: order.totalAmount,
    cancelled_at: now.toISOString(),
  };
}

// Helper for frontend & G2 preference memory
export async function listUserOrders(user: IUser, limit = 10) {
  const orders = await Order.find({ userId: user._id })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  return orders.map((o) => ({
    order_id: o.orderId,
    status: o.status,
    restaurant_id: o.restaurantId,
    restaurant_name: o.restaurantName,
    items: o.items,
    total_amount: o.totalAmount,
    estimated_minutes: o.estimatedMinutes,
    status_history: o.statusHistory,
  }));
}