import mongoose, { Schema, Document } from "mongoose";

export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

export interface IUser extends Document {
  name: string;
  email: string;
  passwordHash: string;
  profile: {
    city: string;
    address: string;
    lat: number;
    lng: number;
    diet: DietType;
    allergens: string[];
    budget: number;
  };
  isEvalUser: boolean;
}

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    profile: {
      city: { type: String, required: true, default: "Bengaluru" },
      address: { type: String, default: "City Center" },
      lat: { type: Number, required: true },
      lng: { type: Number, required: true },
      diet: { type: String, enum: ["veg", "jain", "eggetarian", "nonveg"], default: "veg" },
      allergens: { type: [String], default: [] },
      budget: { type: Number, default: 500 },
    },
    isEvalUser: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>("User", UserSchema);