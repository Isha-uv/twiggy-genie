import mongoose, { Schema, Document } from "mongoose";

export interface IRestaurant extends Document<string> {
  _id: string;
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

const RestaurantSchema = new Schema<IRestaurant>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    city: { type: String, required: true, index: true },
    cuisine: { type: String, required: true, index: true },
    description: { type: String, default: "" },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    rating: { type: Number, required: true, index: true },
    open_hours: { type: String, default: "" },
    is_open: { type: Boolean, required: true, index: true },
    price_band: { type: Number, required: true, min: 1, max: 4 },
  },
  { _id: false }
);

export const Restaurant = mongoose.model<IRestaurant>("Restaurant", RestaurantSchema);