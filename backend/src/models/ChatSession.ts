import mongoose, { Schema, Document, Types } from "mongoose";

export interface IChatSession extends Document {
  sessionId: string;
  userId: Types.ObjectId;
  history: unknown[];
}

const ChatSessionSchema = new Schema<IChatSession>(
  {
    sessionId: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    history: { type: Schema.Types.Mixed, default: [] },
  },
  { timestamps: true }
);

export const ChatSession = mongoose.model<IChatSession>("ChatSession", ChatSessionSchema);