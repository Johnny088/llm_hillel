import { describe, expect, it } from "vitest";
import {
  evaluateContentReviewCases,
  scoreContentReviewCase,
  type ContentReviewEvalObservation,
} from "../evals/evaluate-content-review.js";
import { contentReviewEvalCases } from "../evals/content-review-dataset.js";

const normalCase = contentReviewEvalCases.find((evalCase) => evalCase.id === "normal-approval");

const selectedNormalCase = normalCase ?? missingNormalCase();

describe("Lesson 10 Content Review evaluator", () => {
  it.each([
    [
      "outcome",
      (observation: ContentReviewEvalObservation) => {
        observation.finalState.outcome = "rejected";
      },
    ],
    [
      "attempts",
      (observation: ContentReviewEvalObservation) => {
        observation.finalState.attempts = 7;
      },
    ],
    [
      "trace",
      (observation: ContentReviewEvalObservation) => {
        observation.trace = ["generator", "END"];
      },
    ],
    [
      "draft",
      (observation: ContentReviewEvalObservation) => {
        observation.finalState.draft = "Порожній критерій.";
      },
    ],
  ])("відхиляє пошкоджений результат за %s", (_field, corrupt) => {
    const observation = createValidObservation();
    corrupt(observation);

    const score = scoreContentReviewCase(selectedNormalCase, observation);

    expect(score.passed).toBe(false);
    expect(score.failures.length).toBeGreaterThan(0);
  });

  it("відхиляє помилку фактичного graph execution", async () => {
    const [result] = await evaluateContentReviewCases([selectedNormalCase], () => {
      throw new Error("simulated graph failure");
    });

    expect(result?.passed).toBe(false);
    expect(result?.failures[0]).toContain("simulated graph failure");
  });
});

function createValidObservation(): ContentReviewEvalObservation {
  return {
    id: selectedNormalCase.id,
    initialStatus: "completed",
    finalStatus: "completed",
    initialState: {
      topic: selectedNormalCase.topic,
      draft: "Нова колекція зі знижкою 15% уже доступна.",
      hasDiscount: true,
      attempts: 1,
      outcome: "approved",
    },
    finalState: {
      topic: selectedNormalCase.topic,
      draft: "Нова колекція зі знижкою 15% уже доступна.",
      hasDiscount: true,
      attempts: 1,
      outcome: "approved",
    },
    trace: ["generator", "reviewer", "END"],
    generatorCalls: [{ topic: selectedNormalCase.topic, feedback: "", attempt: 1 }],
    metrics: {
      durationMs: 1,
      modelCallCount: 1,
      actualApiCallCount: 0,
      tokenUsage: {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        availability: "unavailable",
      },
      estimatedCostUsd: null,
      measurementSource: "scripted offline replay; provider usage unavailable",
    },
  };
}

function missingNormalCase(): never {
  throw new Error("Тестовий dataset не містить normal-approval.");
}
