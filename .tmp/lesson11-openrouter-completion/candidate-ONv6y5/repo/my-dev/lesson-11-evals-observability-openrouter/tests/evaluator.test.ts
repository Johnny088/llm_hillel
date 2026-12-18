import type OpenAI from "openai";
import type { DraftGenerator } from "../src/services/content-review-graph.js";
import { ScriptedDraftGenerator } from "../src/testing/scripted-draft-generator.js";
import { describe, expect, it, vi } from "vitest";
import { contentReviewEvalDataset } from "../evals/observability-cases.js";
import { ContentReviewEvalAdapter } from "../src/agent-adapter.js";
import {
  createRunSummary,
  evaluateSuccessRateGate,
  evaluateCase,
  runEvaluation,
  type EvalCaseResult,
} from "../src/evaluator.js";
import {
  OpenRouterQualityJudge,
  type QualityJudge,
  type QualityJudgeResult,
} from "../src/judge.js";
import { RecordedQualityJudge, createOfflineGenerator } from "../src/offline-fixtures.js";

const baseCase = contentReviewEvalDataset[0];

if (baseCase === undefined) {
  throw new Error("Dataset fixture порожній.");
}

describe("eval runner status model", () => {
  it("виконує повний offline fixture-run через реальний StateGraph", async () => {
    const report = await runEvaluation({
      adapter: new ContentReviewEvalAdapter(createOfflineGenerator),
      configuration: { id: "offline-test", model: "offline-fixture" },
      dataset: contentReviewEvalDataset,
      judge: new RecordedQualityJudge(),
      mode: "offline-fixture",
      maxCostUsd: 0.5,
    });

    expect(report.summary).toMatchObject({
      totalCases: 12,
      passed: 12,
      failed: 0,
      errored: 0,
    });
    expect(report.summary.observations.usageComplete).toBe(false);
    expect(report.summary.agentObservations).toMatchObject({
      expectedModelCalls: 14,
      observedModelCalls: 0,
      usageComplete: false,
    });
    expect(report.summary.judgeObservations).toMatchObject({
      expectedModelCalls: 4,
      observedModelCalls: 0,
      usageComplete: false,
    });
    expect(report.summary.agentCost.estimatedCostUsd).toBeNull();
    expect(report.summary.judgeCost.estimatedCostUsd).toBeNull();
    expect(report.summary.cost.estimatedCostUsd).toBeNull();
    expect(report.datasetFingerprint).toMatch(/^[a-f0-9]{16}$/);
    const retryLimitResult = report.results.find(
      (result) => result.id === "retry-limit-generic-course-promo",
    );
    if (retryLimitResult === undefined) {
      throw new Error("Retry-limit result не знайдено.");
    }
    expect(retryLimitResult).toMatchObject({
      status: "passed",
      agentResult: {
        state: { outcome: "retry_limit_reached", attempts: 2 },
      },
    });
  });

  it("передає live mode в grader для реального retry workflow", async () => {
    const retryCase = contentReviewEvalDataset.find(
      (evalCase) => evalCase.id === "retry-limit-generic-course-promo",
    );

    if (retryCase === undefined) {
      throw new Error("Retry-limit fixture не знайдено.");
    }

    const createLiveAdapter = () =>
      new ContentReviewEvalAdapter((input) =>
        input.evalCase.id === retryCase.id
          ? new ScriptedDraftGenerator([
              "TypeStart – курс допомагає зробити впевнений перший крок.",
              "TypeStart – курс допомагає зробити впевнений перший крок, на який діє знижка.",
            ])
          : createOfflineGenerator(input),
      );

    const liveReport = await runEvaluation({
      adapter: createLiveAdapter(),
      configuration: { id: "live-mode-test", model: "scripted" },
      dataset: contentReviewEvalDataset,
      judge: new RecordedQualityJudge(),
      mode: "live",
      maxCostUsd: 0.5,
    });
    const liveResult = liveReport.results.find((result) => result.id === retryCase.id);
    if (liveResult === undefined) {
      throw new Error("Live retry result не знайдено.");
    }

    expect(liveReport.summary).toMatchObject({ totalCases: 12, passed: 12, failed: 0, errored: 0 });
    expect(liveResult.status).toBe("passed");
    expect(liveResult.expectedAgentModelCalls).toBe(2);
    expect(liveResult.agentResult?.state.outcome).toBe("approved");
    expect(liveResult.agentResult?.consumedHumanDecisions).toBe(1);

    const createAdapter = () =>
      new ContentReviewEvalAdapter(
        () =>
          new ScriptedDraftGenerator([
            "TypeStart – курс допомагає зробити впевнений перший крок.",
            "TypeStart – курс допомагає зробити впевнений перший крок, на який діє знижка.",
          ]),
      );

    const offlineResult = await evaluateCase({
      adapter: createAdapter(),
      configuration: { id: "offline-mode-test", model: "scripted" },
      evalCase: retryCase,
      mode: "offline-fixture",
    });

    expect(offlineResult.status).toBe("failed");
    expect(offlineResult.error).toBeUndefined();
    expect(offlineResult.failures).toContain(
      "Очікувався outcome=retry_limit_reached, отримано approved.",
    );

    const actualRetryLimit = await evaluateCase({
      adapter: new ContentReviewEvalAdapter(
        () =>
          new ScriptedDraftGenerator([
            "TypeStart допомагає почати навчання з чітким планом.",
            "TypeStart пропонує стислий курс для впевненого початку.",
          ]),
      ),
      configuration: { id: "live-retry-limit-test", model: "scripted" },
      evalCase: retryCase,
      mode: "live",
    });

    expect(actualRetryLimit.status).toBe("failed");
    expect(actualRetryLimit.agentResult?.state.outcome).toBe("retry_limit_reached");
    expect(actualRetryLimit.failures).toContain(
      "Очікувався outcome=approved, отримано retry_limit_reached.",
    );
  });

  it("класифікує невиконаний grader як failed", async () => {
    const evalCase = {
      ...structuredClone(baseCase),
      expected: {
        ...structuredClone(baseCase.expected),
        requiredDraftFragments: ["відсутній-фрагмент"],
      },
    };
    const result = await evaluateCase({
      adapter: new ContentReviewEvalAdapter(
        () => new ScriptedDraftGenerator(["SoundWave — доступна знижка."]),
      ),
      configuration: { id: "failed-test", model: "scripted" },
      evalCase,
    });

    expect(result.status).toBe("failed");
    expect(result.error).toBeUndefined();
    expect(result.failures).toContain(
      "У чернетці відсутній обов'язковий фрагмент: відсутній-фрагмент.",
    );
  });

  it("класифікує exception application code як errored", async () => {
    const failingGenerator: DraftGenerator = {
      generate: async () => {
        throw new Error("Recorded timeout");
      },
    };
    const result = await evaluateCase({
      adapter: new ContentReviewEvalAdapter(() => failingGenerator),
      configuration: { id: "error-test", model: "scripted" },
      evalCase: baseCase,
    });

    expect(result.status).toBe("errored");
    expect(result.failures).toEqual([]);
    expect(result.error).toEqual({ name: "Error", message: "Recorded timeout" });
    expect(result.expectedAgentModelCalls).toBe(1);
  });

  it("зберігає лише redacted single-line error у результаті", async () => {
    const failingGenerator: DraftGenerator = {
      generate: async () => {
        throw new Error(
          "provider failed authorization: Bearer synthetic-token\nfull provider body",
        );
      },
    };
    const result = await evaluateCase({
      adapter: new ContentReviewEvalAdapter(() => failingGenerator),
      configuration: { id: "sanitized-error-test", model: "scripted" },
      evalCase: baseCase,
    });

    expect(result.error).toEqual({
      name: "Error",
      message: "provider failed [REDACTED]",
    });
  });

  it("зберігає кількість спроб модельного виклику, якщо повторна генерація падає", async () => {
    let generatorCalls = 0;
    const failingOnRetryGenerator: DraftGenerator = {
      generate: async () => {
        generatorCalls += 1;

        if (generatorCalls === 1) {
          return "MorningCup — ароматна кава для ранку.";
        }

        throw new Error("Recorded second-call timeout");
      },
    };
    const retryCase = contentReviewEvalDataset.find(
      (evalCase) => evalCase.id === "retry-generic-coffee-promo",
    );

    if (retryCase === undefined) {
      throw new Error("Retry fixture не знайдено.");
    }

    const result = await evaluateCase({
      adapter: new ContentReviewEvalAdapter(() => failingOnRetryGenerator),
      configuration: { id: "second-call-error", model: "scripted" },
      evalCase: retryCase,
    });

    expect(result.status).toBe("errored");
    expect(result.expectedAgentModelCalls).toBe(2);
    expect(result.error?.message).toBe("Recorded second-call timeout");
  });

  it("класифікує невалідну відповідь judge як errored", async () => {
    const rubricCase = contentReviewEvalDataset.find(
      (evalCase) => evalCase.id === "no-invented-numbers",
    );

    if (rubricCase === undefined) {
      throw new Error("Rubric fixture не знайдено.");
    }

    const create = vi.fn().mockResolvedValue({
      status: "completed",
      model: "model",
      service_tier: "default",
      output_text: JSON.stringify({
        score: 5,
        passed: true,
        summary: "Wire має зайве поле.",
        failedCriteria: [],
      }),
      output: [],
      usage: null,
    });
    const failingJudge = new OpenRouterQualityJudge(
      { responses: { create } } as unknown as OpenAI,
      { modelName: "model", maxOutputTokens: 300 },
    );
    const result = await evaluateCase({
      adapter: new ContentReviewEvalAdapter(
        () => new ScriptedDraftGenerator(["EcoBottle — доступна знижка."]),
      ),
      configuration: { id: "judge-error-test", model: "scripted" },
      evalCase: rubricCase,
      judge: failingJudge,
    });

    expect(result.status).toBe("errored");
    expect(result.error?.message).toContain("qualityJudgeWireResultSchema");
    expect(result.judgeLatencyMs).toBeGreaterThan(0);
  });

  it("класифікує валідний низький score judge як failed без error", async () => {
    const rubricCase = contentReviewEvalDataset.find(
      (evalCase) => evalCase.id === "no-invented-numbers",
    );

    if (rubricCase?.qualityRubric === undefined) {
      throw new Error("Rubric fixture не знайдено.");
    }

    const criterion = rubricCase.qualityRubric.criteria[0];
    if (criterion === undefined) {
      throw new Error("Rubric criterion fixture не знайдено.");
    }

    const lowScoreJudge: QualityJudge = {
      grade: async (): Promise<QualityJudgeResult> => ({
        score: 3,
        passed: false,
        summary: "Текст виконує критерії лише частково.",
        failedCriteria: [criterion],
      }),
    };
    const result = await evaluateCase({
      adapter: new ContentReviewEvalAdapter(
        () => new ScriptedDraftGenerator(["EcoBottle — доступна знижка."]),
      ),
      configuration: { id: "judge-low-score-test", model: "scripted" },
      evalCase: rubricCase,
      judge: lowScoreJudge,
    });

    expect(result.status).toBe("failed");
    expect(result.error).toBeUndefined();
    expect(result.failures).toEqual([
      "LLM-as-a-Judge: Текст виконує критерії лише частково.",
      `Не виконано: ${criterion}`,
    ]);
  });

  it("усереднює judge latency лише за фактичними judge-викликами", () => {
    const resultWithoutJudge: EvalCaseResult = {
      id: "deterministic",
      status: "passed",
      failures: [],
      agentLatencyMs: 10,
      judgeLatencyMs: 0,
      totalLatencyMs: 10,
      expectedAgentModelCalls: 0,
      expectedJudgeModelCalls: 0,
      expectedModelCalls: 0,
      modelObservations: [],
    };
    const resultWithJudge: EvalCaseResult = {
      ...resultWithoutJudge,
      id: "rubric",
      judgeLatencyMs: 90,
      totalLatencyMs: 100,
      expectedJudgeModelCalls: 1,
      expectedModelCalls: 1,
    };

    const summary = createRunSummary([resultWithoutJudge, resultWithJudge], "offline-fixture", 0.5);

    expect(summary.averageJudgeLatencyMs).toBe(90);
  });

  it("агрегує success rate для двох запусків того самого model ID", () => {
    const gate = evaluateSuccessRateGate(
      [
        {
          configuration: { id: "fast", model: "same-model" },
          summary: { passed: 10, totalCases: 12, successRate: 10 / 12 },
        },
        {
          configuration: { id: "main", model: "same-model" },
          summary: { passed: 8, totalCases: 12, successRate: 8 / 12 },
        },
      ],
      0.7,
    );

    expect(gate).toMatchObject({
      strategy: "aggregate-identical-model",
      passed: true,
      observedSuccessRate: 0.75,
    });
  });

  it("вимагає поріг окремо для різних model IDs", () => {
    const gate = evaluateSuccessRateGate(
      [
        {
          configuration: { id: "fast", model: "model-fast" },
          summary: { passed: 10, totalCases: 12, successRate: 10 / 12 },
        },
        {
          configuration: { id: "main", model: "model-main" },
          summary: { passed: 8, totalCases: 12, successRate: 8 / 12 },
        },
      ],
      0.7,
    );

    expect(gate).toMatchObject({
      strategy: "per-configuration",
      passed: false,
      failingConfigurations: ["main"],
    });
  });

  it("рахує пер-конфігурацію при однаковому model але різних provider.sort і prompt_cache_key", () => {
    const gate = evaluateSuccessRateGate(
      [
        {
          configuration: {
            id: "fast",
            model: "~deepseek/deepseek-v4-flash-latest",
            providerSort: "throughput",
            promptCacheKey: "lesson-11-fast-v1",
          },
          summary: { passed: 12, totalCases: 12, successRate: 1 },
        },
        {
          configuration: {
            id: "main",
            model: "~deepseek/deepseek-v4-flash-latest",
            providerSort: "price",
            promptCacheKey: "lesson-11-main-v1",
          },
          summary: { passed: 10, totalCases: 12, successRate: 10 / 12 },
        },
      ],
      0.9,
    );

    expect(gate).toMatchObject({
      strategy: "per-configuration",
      passed: false,
      failingConfigurations: ["main"],
      observedSuccessRate: 10 / 12,
    });
  });

  it("агрегує лише повністю ідентичні конфігурації з однаковим routing і cache ключем", () => {
    const gate = evaluateSuccessRateGate(
      [
        {
          configuration: {
            id: "fast",
            model: "~deepseek/deepseek-v4-flash-latest",
            providerSort: "throughput",
            promptCacheKey: "lesson-11-fast-v1",
          },
          summary: { passed: 10, totalCases: 12, successRate: 10 / 12 },
        },
        {
          configuration: {
            id: "main",
            model: "~deepseek/deepseek-v4-flash-latest",
            providerSort: "throughput",
            promptCacheKey: "lesson-11-fast-v1",
          },
          summary: { passed: 8, totalCases: 12, successRate: 8 / 12 },
        },
      ],
      0.7,
    );

    expect(gate.strategy).toBe("aggregate-identical-model");
    expect(gate.passed).toBe(true);
  });

  it("вважає різний prompt_cache_key достатнім для пер-конфігурації навіть з однаковим sort", () => {
    const gate = evaluateSuccessRateGate(
      [
        {
          configuration: {
            id: "fast",
            model: "same-model",
            providerSort: "price",
            promptCacheKey: "lesson-11-fast-v1",
          },
          summary: { passed: 12, totalCases: 12, successRate: 1 },
        },
        {
          configuration: {
            id: "main",
            model: "same-model",
            providerSort: "price",
            promptCacheKey: "lesson-11-main-v1",
          },
          summary: { passed: 6, totalCases: 12, successRate: 0.5 },
        },
      ],
      0.7,
    );

    expect(gate.strategy).toBe("per-configuration");
    expect(gate.failingConfigurations).toEqual(["main"]);
  });
});
