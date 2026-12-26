import mongoose, { Schema, Document, Types } from "mongoose";
import { ICartItem } from "./Cart.js";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface IOrder extends Document {
  orderId: string;
  userId: Types.ObjectId;
  restaurantId: string;
  restaurantName: string;
  items: ICartItem[];
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  deliveryAddress: string;
  city: string;
  estimatedMinutes: number;
  status: OrderStatus;
  statusHistory: { status: OrderStatus; timestamp: Date }[];
  confirmationId: string;
}

const OrderSchema = new Schema<IOrder>(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    restaurantId: { type: String, required: true },
    restaurantName: { type: String, required: true },
    items: { type: Schema.Types.Mixed, required: true },
    subtotal: { type: Number, required: true },
    deliveryFee: { type: Number, required: true },
    taxes: { type: Number, required: true },
    totalAmount: { type: Number, required: true },
    deliveryAddress: { type: String, required: true },
    city: { type: String, required: true },
    estimatedMinutes: { type: Number, required: true },
    status: {
      type: String,
      enum: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
      default: "PLACED",
    },
    statusHistory: [
      {
        status: { type: String, required: true },
        timestamp: { type: Date, default: Date.now },
      },
    ],
    confirmationId: { type: String, required: true, unique: true },
  },
  { timestamps: true }
);

export const Order = mongoose.model<IOrder>("Order", OrderSchema);