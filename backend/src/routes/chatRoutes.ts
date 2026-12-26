import { Router, Request, Response, NextFunction } from "express";
import { requireAuth } from "../middleware/auth.js";
import { runGenieTurn } from "../agent/genieAgent.js";
import { ChatSession } from "../models/ChatSession.js";

const router = Router();

// POST /api/chat (JSON - ideal for eval script & API testing)
router.post("/chat", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { message, sessionId } = req.body ?? {};
    if (!message || typeof message !== "string" || !message.trim()) {
      res.status(400).json({ error: "message is required" });
      return;
    }

    const result = await runGenieTurn(req.user!, {
      sessionId: typeof sessionId === "string" ? sessionId : undefined,
      message: message.trim(),
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/chat/stream (SSE - streaming replies + live tool-call trace for Genie UI)
router.post("/chat/stream", requireAuth, async (req: Request, res: Response) => {
  const { message, sessionId } = req.body ?? {};
  if (!message || typeof message !== "string" || !message.trim()) {
    res.status(400).json({ error: "message is required" });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await runGenieTurn(
      req.user!,
      {
        sessionId: typeof sessionId === "string" ? sessionId : undefined,
        message: message.trim(),
      },
      (ev) => send(ev.type, ev)
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Agent error";
    console.error("Genie stream error:", err);
    send("error", { error: msg });
  } finally {
    res.end();
  }
});

// DELETE /api/chat/:sessionId (Start fresh conversation)
router.delete("/chat/:sessionId", requireAuth, async (req: Request, res: Response) => {
  await ChatSession.deleteOne({
    sessionId: String(req.params.sessionId),
    userId: req.user!._id,
  });
  res.json({ cleared: true });
});

export default router;