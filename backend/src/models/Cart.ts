import mongoose, { Schema, Document, Types } from "mongoose";

export interface ICartItem {
  dishId: string;
  name: string;
  price: number;
  quantity: number;
  veg_type: "veg" | "egg" | "nonveg";
  prep_minutes: number;
}

export interface ICart extends Document {
  userId: Types.ObjectId;
  restaurantId: string | null;
  restaurantName: string | null;
  items: ICartItem[];
}

const CartItemSchema = new Schema<ICartItem>(
  {
    dishId: { type: String, required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true },
    quantity: { type: Number, required: true, min: 1 },
    veg_type: { type: String, enum: ["veg", "egg", "nonveg"], required: true },
    prep_minutes: { type: Number, required: true },
  },
  { _id: false }
);

const CartSchema = new Schema<ICart>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
    restaurantId: { type: String, default: null },
    restaurantName: { type: String, default: null },
    items: { type: [CartItemSchema], default: [] },
  },
  { timestamps: true }
);

export const Cart = mongoose.model<ICart>("Cart", CartSchema);