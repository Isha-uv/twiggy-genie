import { EventEmitter } from "node:events";
import { Order, OrderStatus } from "../models/Order.js";

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const activeTimers = new Map<string, NodeJS.Timeout>();

const NEXT_STAGE: Record<string, { next: OrderStatus; delayMs: number }> = {
  PLACED: { next: "ACCEPTED", delayMs: 8000 },
  ACCEPTED: { next: "PREPARING", delayMs: 10000 },
  PREPARING: { next: "OUT_FOR_DELIVERY", delayMs: 12000 },
  OUT_FOR_DELIVERY: { next: "DELIVERED", delayMs: 15000 },
};

export function emitOrderUpdate(
  userId: string,
  payload: {
    orderId: string;
    status: OrderStatus;
    restaurantName: string;
    timestamp: Date;
  }
): void {
  orderEvents.emit(`order:${userId}`, payload);
}

export function stopOrderSimulation(orderId: string): void {
  const timer = activeTimers.get(orderId);
  if (timer) {
    clearTimeout(timer);
    activeTimers.delete(orderId);
  }
}

export function startOrderSimulation(orderId: string, userId: string): void {
  stopOrderSimulation(orderId);

  const scheduleNext = (currentStatus: OrderStatus) => {
    const step = NEXT_STAGE[currentStatus];
    if (!step) {
      activeTimers.delete(orderId);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const order = await Order.findOne({ orderId });
        if (!order || order.status === "CANCELLED" || order.status === "DELIVERED") {
          activeTimers.delete(orderId);
          return;
        }

        const now = new Date();
        order.status = step.next;
        order.statusHistory.push({ status: step.next, timestamp: now });
        await order.save();

        emitOrderUpdate(userId, {
          orderId: order.orderId,
          status: step.next,
          restaurantName: order.restaurantName,
          timestamp: now,
        });

        scheduleNext(step.next);
      } catch (err) {
        console.error(`Order simulator error for ${orderId}:`, err);
        activeTimers.delete(orderId);
      }
    }, step.delayMs);

    activeTimers.set(orderId, timer);
  };

  scheduleNext("PLACED");
}