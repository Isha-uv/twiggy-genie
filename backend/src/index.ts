import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import { connectDB } from "./config/db.js";
import authRoutes from "./routes/authRoutes.js";
import commerceRoutes from "./routes/commerceRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import mcpRouter from "./mcp/httpHandler.js";
import { AppError } from "./services/commerceService.js";

const app = express();
const PORT = Number(process.env.PORT) || 4000;

app.use(
  cors({
    origin: "*",
    exposedHeaders: ["Mcp-Session-Id"],
  })
);
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "twiggy-genie-backend", mcp_endpoint: "/mcp" });
});

app.use("/api", authRoutes);
app.use("/api", commerceRoutes);
app.use("/api", chatRoutes);
app.use(mcpRouter);

// Global error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      details: err.details ?? null,
    });
    return;
  }
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Internal server error", code: "INTERNAL_ERROR" });
});

async function start() {
  await connectDB();
  app.listen(PORT, () => {
    console.log(`Twiggy backend + MCP + Genie Agent running on http://localhost:${PORT}`);
    console.log(`MCP Streamable HTTP endpoint: http://localhost:${PORT}/mcp`);
  });
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});