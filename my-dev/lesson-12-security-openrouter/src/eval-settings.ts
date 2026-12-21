import { z } from "zod";

export const DEFAULT_JUDGE_MAX_OUTPUT_TOKENS = 4_096;

const evalEnvironmentSchema = z.object({
  EVAL_MAX_COST_USD: z.coerce.number().positive().default(0.5),
  EVAL_MIN_SUCCESS_RATE: z.coerce.number().min(0).max(1).default(0.7),
  EVAL_JUDGE_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .min(256)
    .max(16_384)
    .default(DEFAULT_JUDGE_MAX_OUTPUT_TOKENS),
});

export type EvalSettings = z.infer<typeof evalEnvironmentSchema>;

export function parseEvalSettings(environment: Record<string, string | undefined>): EvalSettings {
  return evalEnvironmentSchema.parse(environment);
}
