import dns from "node:dns";
import mongoose from "mongoose";

// Fix local ISP/Windows DNS refusing mongodb+srv SRV lookups
dns.setServers(["8.8.8.8", "1.1.1.1"]);

export async function connectDB(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI missing in backend/.env");
  await mongoose.connect(uri);
  console.log("MongoDB connected");
}