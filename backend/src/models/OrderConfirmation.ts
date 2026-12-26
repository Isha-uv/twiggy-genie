import mongoose, { Schema, Document, Types } from "mongoose";
import { ICartItem } from "./Cart.js";

export interface IOrderConfirmation extends Document {
  confirmationId: string;
  userId: Types.ObjectId;
  restaurantId: string;
  restaurantName: string;
  cartHash: string;
  items: ICartItem[];
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  estimatedMinutes: number;
  requiresHighValueConfirmation: boolean;
  budgetExceeded: boolean;
  used: boolean;
  expiresAt: Date;
}

const OrderConfirmationSchema = new Schema<IOrderConfirmation>(
  {
    confirmationId: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    restaurantId: { type: String, required: true },
    restaurantName: { type: String, required: true },
    cartHash: { type: String, required: true },
    items: { type: Schema.Types.Mixed, required: true },
    subtotal: { type: Number, required: true },
    deliveryFee: { type: Number, required: true },
    taxes: { type: Number, required: true },
    totalAmount: { type: Number, required: true },
    estimatedMinutes: { type: Number, required: true },
    requiresHighValueConfirmation: { type: Boolean, default: false },
    budgetExceeded: { type: Boolean, default: false },
    used: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true }
);

export const OrderConfirmation = mongoose.model<IOrderConfirmation>(
  "OrderConfirmation",
  OrderConfirmationSchema
);