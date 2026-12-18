import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { detectPII, isSensitive, parseAssistantReply, type ParsedReply } from "./cohorte";
import { answerQuestion, generateSuggestions } from "./cohorte.server";

const askSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "model"]),
        parts: z.array(z.object({ text: z.string().max(8000) })).min(1),
      }),
    )
    .max(60),
  modelId: z.string().min(1).max(120).optional(),
});

export type AskResult =
  | { ok: true; reply: ParsedReply }
  | { ok: false; reason: "pii" | "referral" | "unavailable" };

export const askAssistant = createServerFn({ method: "POST" })
  .inputValidator((data) => askSchema.parse(data))
  .handler(async ({ data }): Promise<AskResult> => {
    // Same checks as the chat screen: private data and high-impact topics never reach the AI.
    if (detectPII(data.question).length > 0) return { ok: false, reason: "pii" };
    if (isSensitive(data.question)) return { ok: false, reason: "referral" };
    try {
      const raw = await answerQuestion(data.question, data.history, data.modelId);
      if (raw.trim() === "") return { ok: false, reason: "unavailable" };
      return { ok: true, reply: parseAssistantReply(raw) };
    } catch (error) {
      console.error("Fallo al consultar la IA", error);
      return { ok: false, reason: "unavailable" };
    }
  });

export const getSuggestions = createServerFn({ method: "POST" }).handler(async () =>
  generateSuggestions(),
);