import { z } from "zod";
import { AgentRequestSchema } from "./agent-request.js";
import { SessionIdSchema } from "./conversation-request.js";

const ConversationIdSchema = z
  .string()
  .trim()
  .min(1, "Поле conversationId не може бути порожнім.")
  .max(128, "Поле conversationId не може перевищувати 128 символів.");

export const RagRequestSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("session"),
      sessionId: SessionIdSchema,
      question: AgentRequestSchema.shape.message,
    })
    .strict(),
  z
    .object({
      mode: z.literal("conversation"),
      conversationId: ConversationIdSchema.optional(),
      question: AgentRequestSchema.shape.message,
    })
    .strict(),
]);

export type RagRequest = z.infer<typeof RagRequestSchema>;
