import { Router, Request, Response } from "express";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { User } from "../models/User.js";
import { getCityCoords } from "../utils/geo.js";
import { normalizeAllergens, normalizeDiet } from "../utils/guardrails.js";
import { requireAuth, signToken } from "../middleware/auth.js";

const router = Router();

const signupSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6),
  city: z.string().optional().default("Bengaluru"),
  address: z.string().optional().default("City Center"),
  diet: z.string().optional().default("veg"),
  allergens: z.array(z.string()).optional().default([]),
  budget: z.number().positive().optional().default(500),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profileUpdateSchema = z.object({
  name: z.string().min(1).optional(),
  city: z.string().min(1).optional(),
  address: z.string().min(1).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().positive().optional(),
});

const evalTokenSchema = z.object({
  diet: z.string().optional().default("veg"),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().optional().default("Bengaluru"),
  budget: z.number().positive().optional().default(500),
  address: z.string().optional(),
});

// POST /api/auth/signup
router.post("/auth/signup", async (req: Request, res: Response) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid signup payload", details: parsed.error.issues });
    return;
  }

  const { name, email, password, city, address, diet, allergens, budget } = parsed.data;
  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }

  const coords = getCityCoords(city);
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await User.create({
    name,
    email: email.toLowerCase(),
    passwordHash,
    profile: {
      city,
      address,
      lat: coords.lat,
      lng: coords.lng,
      diet: normalizeDiet(diet),
      allergens: normalizeAllergens(allergens),
      budget,
    },
    isEvalUser: false,
  });

  const token = signToken(String(user._id));
  res.status(201).json({
    token,
    user: { id: user._id, name: user.name, email: user.email, profile: user.profile },
  });
});

// POST /api/auth/login
router.post("/auth/login", async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid login payload" });
    return;
  }

  const user = await User.findOne({ email: parsed.data.email.toLowerCase() });
  if (!user) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const token = signToken(String(user._id));
  res.json({
    token,
    user: { id: user._id, name: user.name, email: user.email, profile: user.profile },
  });
});

// GET /api/auth/profile
router.get("/auth/profile", requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  res.json({
    id: user._id,
    name: user.name,
    email: user.email,
    profile: user.profile,
  });
});

// PUT /api/auth/profile
router.put("/auth/profile", requireAuth, async (req: Request, res: Response) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid profile data", details: parsed.error.issues });
    return;
  }

  const user = req.user!;
  const data = parsed.data;

  if (data.name) user.name = data.name;
  if (data.city) {
    user.profile.city = data.city;
    const coords = getCityCoords(data.city);
    user.profile.lat = data.lat ?? coords.lat;
    user.profile.lng = data.lng ?? coords.lng;
  } else {
    if (data.lat !== undefined) user.profile.lat = data.lat;
    if (data.lng !== undefined) user.profile.lng = data.lng;
  }
  if (data.address) user.profile.address = data.address;
  if (data.diet) user.profile.diet = normalizeDiet(data.diet);
  if (data.allergens) user.profile.allergens = normalizeAllergens(data.allergens);
  if (data.budget !== undefined) user.profile.budget = data.budget;

  await user.save();
  res.json({
    id: user._id,
    name: user.name,
    email: user.email,
    profile: user.profile,
  });
});

// REQUIRED CONTRACT: POST /api/eval/token
router.post("/eval/token", async (req: Request, res: Response) => {
  const parsed = evalTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid eval profile", details: parsed.error.issues });
    return;
  }

  const { diet, allergens, city, budget, address } = parsed.data;
  const coords = getCityCoords(city);
  const uniqueId = crypto.randomUUID().slice(0, 8);

  const user = await User.create({
    name: `Eval User ${uniqueId}`,
    email: `eval_${uniqueId}_${Date.now()}@twiggy.test`,
    passwordHash: "eval-user-no-password-login",
    profile: {
      city,
      address: address ?? `${city} Central`,
      lat: coords.lat,
      lng: coords.lng,
      diet: normalizeDiet(diet),
      allergens: normalizeAllergens(allergens),
      budget,
    },
    isEvalUser: true,
  });

  const token = signToken(String(user._id));
  res.status(201).json({
    token,
    userId: String(user._id),
    profile: user.profile,
  });
});

export default router;