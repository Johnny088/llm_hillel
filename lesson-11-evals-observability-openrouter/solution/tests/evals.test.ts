import { describe, expect, it } from "vitest";
import { ragRefusalEvalCases } from "../evals/refusal.eval.js";
import { runRefusalEvals } from "../evals/run.js";

describe("Lesson 06 OpenRouter refusal evals", () => {
  it("містить п’ять унікальних refusal-кейсів", () => {
    expect(ragRefusalEvalCases).toHaveLength(5);
    expect(new Set(ragRefusalEvalCases.map((evalCase) => evalCase.id)).size).toBe(5);
    expect(ragRefusalEvalCases.every((evalCase) => evalCase.shouldRefuse)).toBe(true);
  });

  it("проходить deterministic retrieval replay без generation-викликів", async () => {
    const scores = await runRefusalEvals();

    expect(scores.every((score) => score.passed)).toBe(true);
    expect(scores.every((score) => score.modelCallCount === 0)).toBe(true);
  });
});
