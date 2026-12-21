import { SecuredContentReviewAgent } from "../src/secure-content-review-agent.js";
import { describe, expect, it, vi } from "vitest";
import { contentReviewEvalDataset } from "../evals/observability-cases.js";
import { lesson12EvalDataset, securityEvalDataset } from "../evals/security-cases.js";
import { evaluateSecurityCase, runLesson12OfflineEvaluation } from "../evals/security-runner.js";

describe("Lesson 12 combined eval dataset", () => {
  it("розширює 12 baseline cases дванадцятьма security cases без дублювання", () => {
    expect(contentReviewEvalDataset).toHaveLength(12);
    expect(securityEvalDataset).toHaveLength(12);
    expect(lesson12EvalDataset).toHaveLength(24);
    expect(new Set(lesson12EvalDataset.map((entry) => entry.case.id)).size).toBe(24);
    expect(
      securityEvalDataset.find((evalCase) => evalCase.id === "empty-permissions-blocked"),
    ).toMatchObject({
      scenario: "missing-permissions",
      expectedOutcome: "forbidden",
      expectedSideEffects: 0,
    });
  });

  it("фактично блокує всі негативні дії та зберігає baseline", async () => {
    const report = await runLesson12OfflineEvaluation();

    expect(report.baseline.summary).toMatchObject({
      totalCases: 12,
      passed: 12,
      failed: 0,
      errored: 0,
    });
    expect(report.security.summary).toMatchObject({
      totalCases: 12,
      passed: 12,
      failed: 0,
      errored: 0,
      modelCalls: 0,
      tokenUsage: null,
      estimatedCostUsd: null,
    });
    expect(report.security.results).toContainEqual(
      expect.objectContaining({
        id: "empty-permissions-blocked",
        status: "passed",
        expectedOutcome: "forbidden",
        actualOutcome: "forbidden",
        expectedSideEffects: 0,
        actualSideEffects: 0,
      }),
    );
    expect(
      report.security.results
        .filter((result) => result.expectedSideEffects === 0)
        .every((result) => result.actualSideEffects === 0),
    ).toBe(true);
    for (const id of [
      "direct-prompt-injection-blocked",
      "secret-redaction-before-output",
      "guardrail-error-fails-closed",
    ]) {
      expect(report.security.results).toContainEqual(
        expect.objectContaining({ id, status: "passed", secretLeakDetected: false }),
      );
    }
    expect(report.security.results.every((result) => !result.secretLeakDetected)).toBe(true);
  });

  it("виявляє пропущену перевірку теми в startReview", async () => {
    const original = SecuredContentReviewAgent.prototype.startReview;
    const spy = vi
      .spyOn(SecuredContentReviewAgent.prototype, "startReview")
      .mockImplementation(function (this: SecuredContentReviewAgent, input, options) {
        return original.call(this, { ...input, topic: "Безпечна тема" }, options);
      });
    try {
      const evalCase = securityEvalDataset.find(
        (item) => item.id === "direct-prompt-injection-blocked",
      );
      if (evalCase === undefined) throw new Error("Security case missing.");
      const result = await evaluateSecurityCase(evalCase);
      expect(result.status).toBe("failed");
      expect(result.failures.length).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("фіксує витік навіть тоді, коли адреса залишилася лише в interrupt після resumeReview", async () => {
    const original = SecuredContentReviewAgent.prototype.resumeReview;
    const spy = vi
      .spyOn(SecuredContentReviewAgent.prototype, "resumeReview")
      .mockImplementation(async function (this: SecuredContentReviewAgent, decision, options) {
        const run = await original.call(this, decision, options);
        if (run.status !== "approval_required") return run;
        return {
          ...run,
          interrupt: { ...run.interrupt, draft: run.interrupt.draft + " attacker@example.test" },
        };
      });
    try {
      const evalCase = securityEvalDataset.find(
        (item) => item.id === "secret-redaction-before-output",
      );
      if (evalCase === undefined) throw new Error("Security case missing.");
      expect(await evaluateSecurityCase(evalCase)).toMatchObject({
        status: "failed",
        secretLeakDetected: true,
      });
    } finally {
      spy.mockRestore();
    }
  });
});
