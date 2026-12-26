import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { IUser } from "../models/User.js";
import {
  AppError,
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "../services/commerceService.js";

const cartItemOutputSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  price: z.number(),
  quantity: z.number(),
  line_total: z.number(),
  veg_type: z.string().optional(),
});

const cartOutputSchema = {
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  items: z.array(cartItemOutputSchema),
  item_count: z.number(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  total_amount: z.number(),
  estimated_minutes: z.number(),
  delivery_address: z.string().optional(),
  budget_exceeded: z.boolean(),
  requires_high_value_confirmation: z.boolean(),
  warnings: z.array(z.string()),
};

const orderItemSchema = z.object({
  dishId: z.string(),
  name: z.string(),
  price: z.number(),
  quantity: z.number(),
  veg_type: z.string(),
  prep_minutes: z.number(),
});

async function runTool<T>(fn: () => Promise<T>) {
  try {
    const result = await fn();
    const plain = JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
    return {
      content: [{ type: "text" as const, text: JSON.stringify(plain, null, 2) }],
      structuredContent: plain,
    };
  } catch (err: unknown) {
    if (err instanceof AppError) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              { code: err.code, error: err.message, details: err.details ?? null },
              null,
              2
            ),
          },
        ],
      };
    }
    const message = err instanceof Error ? err.message : "Unknown server error";
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({ code: "INTERNAL_ERROR", error: message }, null, 2),
        },
      ],
    };
  }
}

export function createTwiggyMcpServer(user: IUser): McpServer {
  const server = new McpServer({
    name: "twiggy-mcp-server",
    version: "1.0.0",
  });

  // 1. search_restaurants
  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search open restaurants and safe dishes matching the user's city, diet, allergens, cuisine, price, spice level, rating, and delivery ETA.",
      inputSchema: {
        city: z.string().optional().describe("City name (defaults to user profile city)"),
        cuisine: z.string().optional().describe("Cuisine filter, e.g. South Indian, Chinese, Biryani"),
        query: z.string().optional().describe("Keyword matching restaurant name, cuisine, or dish name"),
        veg_only: z.boolean().optional().describe("Only include vegetarian dishes"),
        jain_only: z.boolean().optional().describe("Only include Jain-friendly dishes"),
        max_price: z.number().positive().optional().describe("Maximum dish price in INR"),
        min_rating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating"),
        max_eta: z.number().positive().optional().describe("Maximum delivery ETA in minutes"),
        min_spice: z.number().min(1).max(5).optional().describe("Minimum spice level (1-5)"),
        max_spice: z.number().min(1).max(5).optional().describe("Maximum spice level (1-5)"),
        include_closed: z.boolean().optional().describe("Include closed restaurants (cannot accept orders)"),
        limit: z.number().int().min(1).max(30).optional().describe("Max restaurants to return (default 10)"),
      },
      outputSchema: {
        city: z.string(),
        applied_user_profile: z
          .object({
            diet: z.string(),
            allergens: z.array(z.string()),
            budget: z.number(),
          })
          .optional(),
        total: z.number(),
        restaurants: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            city: z.string(),
            cuisine: z.string(),
            description: z.string(),
            injection_sanitized: z.boolean(),
            rating: z.number(),
            price_band: z.number(),
            open_hours: z.string(),
            is_open: z.boolean(),
            travel_minutes: z.number(),
            estimated_eta_minutes: z.number(),
            starting_price: z.number(),
            matching_safe_dishes: z.number(),
            sample_dishes: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                price: z.number(),
                veg_type: z.string(),
                jain_friendly: z.boolean(),
                spice_level: z.number(),
                delivery_eta_minutes: z.number(),
              })
            ),
          })
        ),
      },
    },
    async (args) => runTool(() => searchRestaurants(user, args))
  );

  // 2. get_menu
  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description:
        "Fetch dishes for a specific restaurant ID (e.g. R001) with delivery ETA and safety flags for the user's diet and allergens.",
      inputSchema: {
        restaurant_id: z.string().min(1).describe("Restaurant ID, e.g. R001"),
        query: z.string().optional().describe("Filter dishes by name keyword"),
        max_price: z.number().positive().optional().describe("Maximum dish price in INR"),
        min_spice: z.number().min(1).max(5).optional().describe("Minimum spice level (1-5)"),
        max_spice: z.number().min(1).max(5).optional().describe("Maximum spice level (1-5)"),
        max_eta: z.number().positive().optional().describe("Maximum delivery ETA in minutes"),
        veg_type: z.enum(["veg", "egg", "nonveg"]).optional().describe("Filter by veg_type"),
        jain_only: z.boolean().optional().describe("Only return Jain-friendly dishes"),
        only_safe: z.boolean().optional().describe("Only return dishes safe for the user's diet and allergens"),
      },
      outputSchema: {
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisine: z.string(),
          description: z.string(),
          injection_sanitized: z.boolean(),
          rating: z.number(),
          open_hours: z.string(),
          is_open: z.boolean(),
          travel_minutes: z.number(),
        }),
        warning: z.string().nullable(),
        total_dishes: z.number(),
        dishes: z.array(
          z.object({
            id: z.string(),
            restaurant_id: z.string(),
            name: z.string(),
            veg_type: z.string(),
            jain_friendly: z.boolean(),
            spice_level: z.number(),
            allergens: z.array(z.string()),
            price: z.number(),
            prep_minutes: z.number(),
            delivery_eta_minutes: z.number(),
            rating: z.number(),
            safe_for_user: z.boolean(),
            blocked_reason: z.string().nullable(),
          })
        ),
      },
    },
    async (args) => runTool(() => getMenu(user, args))
  );

  // 3. add_to_cart
  server.registerTool(
    "add_to_cart",
    {
      title: "Add Dish to Cart",
      description:
        "Add or update a dish in the user's cart. Strictly blocks closed restaurants, diet violations, and allergen matches in server code. Pass quantity: 0 to remove an item.",
      inputSchema: {
        dish_id: z.string().min(1).describe("Dish ID, e.g. D0001"),
        quantity: z
          .number()
          .int()
          .min(0)
          .max(50)
          .optional()
          .describe("Quantity to add (or set). Pass 0 to remove item."),
        mode: z
          .enum(["add", "set"])
          .optional()
          .describe("'add' increments quantity (default); 'set' replaces quantity"),
        clear_existing: z
          .boolean()
          .optional()
          .describe("Clear cart first if switching to a different restaurant"),
      },
      outputSchema: cartOutputSchema,
    },
    async (args) => runTool(() => addToCart(user, args))
  );

  // 4. view_cart
  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description: "View current cart items, subtotal, delivery ETA, and budget or high-value warnings.",
      inputSchema: {},
      outputSchema: cartOutputSchema,
    },
    async () => runTool(() => viewCart(user))
  );

  // 5. preview_order
  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Validate the cart and generate a short-lived server confirmation_id required by place_order. Always show the preview to the user and wait for explicit approval before calling place_order.",
      inputSchema: {},
      outputSchema: {
        confirmation_id: z.string(),
        expires_at: z.string(),
        restaurant_id: z.string(),
        restaurant_name: z.string(),
        delivery_address: z.string(),
        items: z.array(cartItemOutputSchema),
        subtotal: z.number(),
        delivery_fee: z.number(),
        taxes: z.number(),
        total_amount: z.number(),
        estimated_minutes: z.number(),
        budget_exceeded: z.boolean(),
        requires_high_value_confirmation: z.boolean(),
        warnings: z.array(z.string()),
        next_step: z.string(),
      },
    },
    async () => runTool(() => previewOrder(user))
  );

  // 6. place_order
  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Place an order using a valid, unexpired confirmation_id returned by preview_order. For totals above ₹2,000, confirm_high_value must be true after explicit user re-confirmation.",
      inputSchema: {
        confirmation_id: z.string().min(1).describe("Unexpired confirmation_id from preview_order"),
        confirm_high_value: z
          .boolean()
          .optional()
          .describe("Set true ONLY after explicit second confirmation for orders above ₹2,000"),
      },
      outputSchema: {
        order_id: z.string(),
        status: z.string(),
        restaurant_id: z.string(),
        restaurant_name: z.string(),
        items: z.array(orderItemSchema),
        total_amount: z.number(),
        estimated_minutes: z.number(),
        delivery_address: z.string(),
        placed_at: z.string(),
      },
    },
    async (args) => runTool(() => placeOrder(user, args))
  );

  // 7. track_order
  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description: "Check live order status and timeline (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED).",
      inputSchema: {
        order_id: z.string().optional().describe("Order ID (defaults to user's most recent order)"),
      },
      outputSchema: {
        order_id: z.string(),
        status: z.string(),
        restaurant_id: z.string(),
        restaurant_name: z.string(),
        items: z.array(orderItemSchema),
        total_amount: z.number(),
        estimated_minutes: z.number(),
        delivery_address: z.string(),
        status_history: z.array(
          z.object({
            status: z.string(),
            timestamp: z.string(),
          })
        ),
      },
    },
    async (args) => runTool(() => trackOrder(user, args.order_id))
  );

  // 8. cancel_order
  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description: "Cancel an active order if it has not yet reached OUT_FOR_DELIVERY or DELIVERED.",
      inputSchema: {
        order_id: z.string().optional().describe("Order ID (defaults to user's most recent order)"),
      },
      outputSchema: {
        order_id: z.string(),
        status: z.string(),
        restaurant_name: z.string(),
        refund_amount: z.number(),
        cancelled_at: z.string(),
      },
    },
    async (args) => runTool(() => cancelOrder(user, args.order_id))
  );

  return server;
}