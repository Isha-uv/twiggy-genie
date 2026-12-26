import { Router, Request, Response, NextFunction } from "express";
import { requireAuth, verifyBearerToken } from "../middleware/auth.js";
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  listUserOrders,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "../services/commerceService.js";
import { orderEvents } from "../services/orderSimulator.js";

const router = Router();

// GET /api/restaurants
router.get("/restaurants", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = req.query;
    const data = await searchRestaurants(req.user!, {
      city: q.city ? String(q.city) : undefined,
      cuisine: q.cuisine ? String(q.cuisine) : undefined,
      query: q.query ? String(q.query) : undefined,
      veg_only: q.veg_only === "true",
      jain_only: q.jain_only === "true",
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta: q.max_eta ? Number(q.max_eta) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      include_closed: q.include_closed === "true",
      limit: q.limit ? Number(q.limit) : undefined,
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// GET /api/restaurants/:id/menu
router.get(
  "/restaurants/:id/menu",
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query;
      const data = await getMenu(req.user!, {
        restaurant_id: String(req.params.id),
        query: q.query ? String(q.query) : undefined,
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_spice: q.min_spice ? Number(q.min_spice) : undefined,
        max_spice: q.max_spice ? Number(q.max_spice) : undefined,
        max_eta: q.max_eta ? Number(q.max_eta) : undefined,
        veg_type: q.veg_type ? (String(q.veg_type) as "veg" | "egg" | "nonveg") : undefined,
        jain_only: q.jain_only === "true",
        only_safe: q.only_safe === "true",
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/cart
router.get("/cart", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await viewCart(req.user!));
  } catch (err) {
    next(err);
  }
});

// POST /api/cart/items
router.post("/cart/items", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { dish_id, quantity, mode, clear_existing } = req.body ?? {};
    const data = await addToCart(req.user!, {
      dish_id: String(dish_id ?? ""),
      quantity: quantity !== undefined ? Number(quantity) : 1,
      mode: mode === "set" ? "set" : "add",
      clear_existing: Boolean(clear_existing),
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/cart
router.delete("/cart", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await clearCart(req.user!));
  } catch (err) {
    next(err);
  }
});

// POST /api/orders/preview
router.post(
  "/orders/preview",
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await previewOrder(req.user!));
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/orders
router.post("/orders", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { confirmation_id, confirm_high_value } = req.body ?? {};
    const data = await placeOrder(req.user!, {
      confirmation_id: String(confirmation_id ?? ""),
      confirm_high_value: Boolean(confirm_high_value),
    });
    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
});

// GET /api/orders
router.get("/orders", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ orders: await listUserOrders(req.user!) });
  } catch (err) {
    next(err);
  }
});

// GET /api/orders/stream (SSE for live order tracking - G3)
router.get("/orders/stream", async (req: Request, res: Response) => {
  const tokenFromQuery = req.query.token ? `Bearer ${String(req.query.token)}` : undefined;
  const user = await verifyBearerToken(req.headers.authorization ?? tokenFromQuery);
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const eventKey = `order:${String(user._id)}`;
  const onUpdate = (payload: unknown) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  orderEvents.on(eventKey, onUpdate);
  const keepAlive = setInterval(() => res.write(": ping\n\n"), 20000);

  req.on("close", () => {
    clearInterval(keepAlive);
    orderEvents.off(eventKey, onUpdate);
  });
});

// GET /api/orders/:id
router.get("/orders/:id", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await trackOrder(req.user!, String(req.params.id)));
  } catch (err) {
    next(err);
  }
});

// POST /api/orders/:id/cancel
router.post(
  "/orders/:id/cancel",
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await cancelOrder(req.user!, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  }
);

export default router;