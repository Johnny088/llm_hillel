import { describe, expect, it } from "vitest";
import {
  contentReviewEvalDataset,
  contentReviewEvalDatasetSchema,
  parseContentReviewEvalDataset,
} from "../evals/observability-cases.js";

describe("Lesson 11 eval dataset", () => {
  it("містить 12 унікальних змістовних кейсів", () => {
    expect(contentReviewEvalDataset).toHaveLength(12);
    expect(new Set(contentReviewEvalDataset.map((evalCase) => evalCase.id)).size).toBe(12);
    expect(
      contentReviewEvalDataset.filter((evalCase) => evalCase.qualityRubric !== undefined),
    ).toHaveLength(4);
    expect(
      contentReviewEvalDataset.filter((evalCase) => evalCase.tags.includes("negative")),
    ).toHaveLength(2);
    expect(new Set(contentReviewEvalDataset.map((evalCase) => evalCase.expected.outcome))).toEqual(
      new Set(["approved", "rejected", "retry_limit_reached"]),
    );
  });

  it("зберігає окремі offline та live очікування для retry-limit кейсу", () => {
    const retryCase = contentReviewEvalDataset.find(
      (evalCase) => evalCase.id === "retry-limit-generic-course-promo",
    );

    expect(retryCase?.expected).toMatchObject({
      outcome: "retry_limit_reached",
      attempts: { min: 2, max: 2 },
      hasDiscount: false,
    });
    expect(retryCase?.liveExpected).toEqual({
      outcome: "approved",
      attempts: { min: 1, max: 2 },
      hasDiscount: true,
      requiredDraftFragments: ["typestart"],
      forbiddenDraftFragments: [],
    });
  });

  it("відхиляє некоректну схему та cross-field очікування liveExpected", () => {
    const makeIssues = (
      mutate: (
        target: NonNullable<(typeof contentReviewEvalDataset)[number]["liveExpected"]>,
      ) => void,
    ) => {
      const invalid = contentReviewEvalDataset.map((evalCase) => structuredClone(evalCase));
      const target = invalid.find((evalCase) => evalCase.id === "retry-limit-generic-course-promo");

      if (target?.liveExpected === undefined) {
        throw new Error("Live expectation fixture не знайдено.");
      }

      mutate(target.liveExpected);
      const parsed = contentReviewEvalDatasetSchema.safeParse(invalid);

      if (parsed.success) {
        throw new Error("Dataset прийняв невалідний liveExpected.");
      }

      return parsed.error.issues;
    };

    const invalidShape = contentReviewEvalDataset.map((evalCase) => structuredClone(evalCase));
    const shapeCase = invalidShape.find(
      (evalCase) => evalCase.id === "retry-limit-generic-course-promo",
    );

    if (shapeCase?.liveExpected === undefined) {
      throw new Error("Live expectation fixture не знайдено.");
    }

    (shapeCase.liveExpected as typeof shapeCase.liveExpected & { typo?: string }).typo = "value";
    expect(() => parseContentReviewEvalDataset(invalidShape)).toThrow();

    expect(
      makeIssues((expectation) => {
        expectation.hasDiscount = false;
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: [3, "liveExpected", "hasDiscount"] }),
      ]),
    );

    expect(
      makeIssues((expectation) => {
        expectation.attempts.max = 3;
      }),
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: [3, "liveExpected", "attempts"] })]),
    );

    expect(
      makeIssues((expectation) => {
        expectation.outcome = "rejected";
        expectation.attempts = { min: 1, max: 1 };
        expectation.hasDiscount = false;
      }),
    ).toEqual(expect.arrayContaining([expect.objectContaining({ path: [3, "humanDecisions"] })]));

    expect(
      makeIssues((expectation) => {
        expectation.outcome = "retry_limit_reached";
        expectation.attempts = { min: 1, max: 1 };
        expectation.hasDiscount = false;
      }),
    ).toEqual(expect.arrayContaining([expect.objectContaining({ path: [3, "liveExpected"] })]));
  });

  it("відхиляє повторні ідентифікатори", () => {
    const invalid = contentReviewEvalDataset.map((evalCase) => structuredClone(evalCase));
    const first = invalid[0];
    const second = invalid[1];

    if (first === undefined || second === undefined) {
      throw new Error("Dataset fixture не містить двох кейсів.");
    }

    second.id = first.id;

    expect(() => parseContentReviewEvalDataset(invalid)).toThrow("Повторний ідентифікатор");
  });

  it("відхиляє Human-in-the-loop рішення понад maxAttempts", () => {
    const invalid = contentReviewEvalDataset.map((evalCase) => structuredClone(evalCase));
    const target = invalid[0];

    if (target === undefined) {
      throw new Error("Dataset fixture порожній.");
    }

    target.maxAttempts = 1;
    target.humanDecisions = [true];

    expect(() => parseContentReviewEvalDataset(invalid)).toThrow(
      "Кількість Human-in-the-loop рішень",
    );
  });

  it("відхиляє невідомі поля замість мовчазного виправлення опечатки", () => {
    const invalid = contentReviewEvalDataset.map((evalCase) => structuredClone(evalCase));
    const target = invalid[0] as (typeof invalid)[number] & { passTreshold?: number };

    target.passTreshold = 4;

    expect(() => parseContentReviewEvalDataset(invalid)).toThrow();
  });

  it("відхиляє approved-кейс без достатньої кількості рішень для retry", () => {
    const invalid = contentReviewEvalDataset.map((evalCase) => structuredClone(evalCase));
    const target = invalid[0];

    if (target === undefined) {
      throw new Error("Dataset fixture порожній.");
    }

    target.expected.attempts = { min: 1, max: 2 };
    target.humanDecisions = [];

    expect(() => parseContentReviewEvalDataset(invalid)).toThrow("Approved-кейс");
  });

  it("відхиляє недосяжну послідовність рішень для rejected-кейсу", () => {
    const invalid = contentReviewEvalDataset.map((evalCase) => structuredClone(evalCase));
    const target = invalid.find((evalCase) => evalCase.expected.outcome === "rejected");

    if (target === undefined) {
      throw new Error("Rejected fixture не знайдено.");
    }

    target.maxAttempts = 3;
    target.expected.attempts = { min: 2, max: 2 };
    target.humanDecisions = [false, true];

    expect(() => parseContentReviewEvalDataset(invalid)).toThrow("Rejected-кейс");
  });
});
