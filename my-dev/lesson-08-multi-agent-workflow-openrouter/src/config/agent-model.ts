import { z } from "zod";
import { DEFAULT_OPENROUTER_MODEL } from "./openrouter.js";

const optionalModel = (message: string) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().trim().min(1, message).optional(),
  );

const AgentModelEnvironmentSchema = z.object({
  OPENROUTER_MODEL: optionalModel("OPENROUTER_MODEL не може бути порожнім."),
});

export interface AgentModelConfiguration {
  model: string;
}

export function loadAgentModelConfiguration(
  source: Readonly<Record<string, unknown>>,
): AgentModelConfiguration {
  const parsed = AgentModelEnvironmentSchema.safeParse(source);

  if (!parsed.success) {
    throw new Error("Некоректна конфігурація моделі Agent Loop. Значення не виводяться.");
  }

  return { model: parsed.data.OPENROUTER_MODEL ?? DEFAULT_OPENROUTER_MODEL };
}
