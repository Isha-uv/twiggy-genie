import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import { Restaurant } from "../models/Restaurant.js";
import { Dish } from "../models/Dish.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "../../../data");

async function seed() {
  await connectDB();

  const restaurantsRaw = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, "restaurants.json"), "utf-8")
  );
  const dishesRaw = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, "dishes.json"), "utf-8")
  );

  const restOps = restaurantsRaw.map((r: any) => ({
    updateOne: {
      filter: { _id: r.id },
      update: {
        $set: {
          _id: r.id,
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: Array.isArray(r.cuisine) ? r.cuisine.join(", ") : String(r.cuisine),
          description: r.description ?? "",
          lat: Number(r.lat),
          lng: Number(r.lng),
          rating: Number(r.rating),
          open_hours: r.open_hours ?? "",
          is_open: Boolean(r.is_open),
          price_band: Number(r.price_band),
        },
      },
      upsert: true,
    },
  }));

  const dishOps = dishesRaw.map((d: any) => {
    const allergensList: string[] = Array.isArray(d.allergens)
      ? d.allergens
      : typeof d.allergens === "string" && d.allergens.trim()
      ? d.allergens.split(";")
      : [];

    return {
      updateOne: {
        filter: { _id: d.id },
        update: {
          $set: {
            _id: d.id,
            id: d.id,
            restaurant_id: d.restaurant_id,
            name: d.name,
            veg_type: String(d.veg_type).toLowerCase().replace("-", ""),
            jain_friendly: Boolean(d.jain_friendly),
            spice_level: Number(d.spice_level),
            allergens: allergensList.map((a) => a.trim().toLowerCase()).filter(Boolean),
            price: Number(d.price),
            prep_minutes: Number(d.prep_minutes),
            rating: Number(d.rating),
          },
        },
        upsert: true,
      },
    };
  });

  await Restaurant.bulkWrite(restOps);
  await Dish.bulkWrite(dishOps);

  const [restCount, dishCount] = await Promise.all([
    Restaurant.countDocuments(),
    Dish.countDocuments(),
  ]);
  console.log(`Seed complete -> Restaurants: ${restCount}, Dishes: ${dishCount}`);
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});