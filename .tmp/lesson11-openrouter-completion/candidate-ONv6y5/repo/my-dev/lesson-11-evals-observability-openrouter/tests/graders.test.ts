import { describe, expect, it } from "vitest";
import { contentReviewEvalDataset } from "../evals/observability-cases.js";
import type { ContentReviewAdapterResult } from "../src/agent-adapter.js";
import { gradeContentReviewCase } from "../src/graders.js";

const evalCase =
  contentReviewEvalDataset[0] ??
  (() => {
    throw new Error("Dataset fixture порожній.");
  })();
const retryLimitCase = contentReviewEvalDataset.find(
  (item) => item.id === "retry-limit-generic-course-promo",
);

if (retryLimitCase === undefined) {
  throw new Error("Retry-limit fixture не знайдено.");
}
const validRetryLimitCase = retryLimitCase;

function createResult(
  overrides: Partial<ContentReviewAdapterResult> = {},
): ContentReviewAdapterResult {
  return {
    state: {
      topic: evalCase.topic,
      draft: "SoundWave — навушники, на які діє знижка.",
      hasDiscount: true,
      feedback: "",
      attempts: 1,
      maxAttempts: 2,
      outcome: "approved",
    },
    generatorCallCount: 1,
    consumedHumanDecisions: 0,
    agentLatencyMs: 5,
    ...overrides,
  };
}

function createRetryLimitResult(options: {
  attempts: number;
  outcome: "approved" | "retry_limit_reached";
  hasDiscount: boolean;
  draft: string;
}): ContentReviewAdapterResult {
  return {
    state: {
      topic: validRetryLimitCase.topic,
      draft: options.draft,
      hasDiscount: options.hasDiscount,
      feedback: "",
      attempts: options.attempts,
      maxAttempts: validRetryLimitCase.maxAttempts,
      outcome: options.outcome,
    },
    generatorCallCount: options.attempts,
    consumedHumanDecisions: Math.max(0, options.attempts - 1),
    agentLatencyMs: 5,
  };
}

describe("deterministic graders", () => {
  it("зараховує результат, який виконав усі програмні критерії", () => {
    expect(gradeContentReviewCase(evalCase, createResult())).toEqual({
      passed: true,
      failures: [],
    });
  });

  it("повертає quality failure без перетворення на execution error", () => {
    const grade = gradeContentReviewCase(
      evalCase,
      createResult({
        state: {
          ...createResult().state,
          outcome: "rejected",
          hasDiscount: false,
          draft: "SoundWave без спеціальної пропозиції.",
        },
      }),
    );

    expect(grade.passed).toBe(false);
    expect(grade.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining("outcome=approved"),
        expect.stringContaining("hasDiscount=true"),
      ]),
    );
  });

  it("виявляє зайвий побічний виклик generator", () => {
    const grade = gradeContentReviewCase(evalCase, createResult({ generatorCallCount: 2 }));

    expect(grade.passed).toBe(false);
    expect(grade.failures).toContain("Generator викликано 2 разів, але state.attempts=1.");
  });

  it("застосовує liveExpected лише в live mode та зберігає offline retry-limit", () => {
    for (const attempts of [1, 2]) {
      const approved = createRetryLimitResult({
        attempts,
        outcome: "approved",
        hasDiscount: true,
        draft: "TypeStart – курс для впевненого старту, на який діє знижка.",
      });

      expect(gradeContentReviewCase(retryLimitCase, approved, "live")).toEqual({
        passed: true,
        failures: [],
      });
    }

    const retryLimit = createRetryLimitResult({
      attempts: 2,
      outcome: "retry_limit_reached",
      hasDiscount: false,
      draft: "TypeStart допомагає почати навчання з чітким планом.",
    });

    expect(gradeContentReviewCase(retryLimitCase, retryLimit)).toEqual({
      passed: true,
      failures: [],
    });
    expect(gradeContentReviewCase(retryLimitCase, retryLimit, "live").passed).toBe(false);
    expect(
      gradeContentReviewCase(
        retryLimitCase,
        createRetryLimitResult({
          attempts: 2,
          outcome: "approved",
          hasDiscount: true,
          draft: "TypeStart – курс для впевненого старту, на який діє знижка.",
        }),
      ).passed,
    ).toBe(false);
  });
});
