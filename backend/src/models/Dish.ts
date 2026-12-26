import mongoose, { Schema, Document } from "mongoose";

export type VegType = "veg" | "egg" | "nonveg";

export interface IDish extends Document<string> {
  _id: string;
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

const DishSchema = new Schema<IDish>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true, index: true },
    restaurant_id: { type: String, required: true, ref: "Restaurant", index: true },
    name: { type: String, required: true },
    veg_type: { type: String, enum: ["veg", "egg", "nonveg"], required: true, index: true },
    jain_friendly: { type: Boolean, required: true, index: true },
    spice_level: { type: Number, required: true, min: 1, max: 5 },
    allergens: { type: [String], default: [] },
    price: { type: Number, required: true, index: true },
    prep_minutes: { type: Number, required: true },
    rating: { type: Number, required: true },
  },
  { _id: false }
);

export const Dish = mongoose.model<IDish>("Dish", DishSchema);