import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { loadEnvironment } from "../src/config/env.js";
import {
  CANONICAL_MODEL,
  REPORT_MODEL_SOURCE,
  resolveEvaluationModels,
} from "../src/model-contract.js";
import { createRunSummary, type EvalCaseResult } from "../src/evaluator.js";
import type { ModelCallObservation } from "../src/model-observation.js";
import { summarizeModelObservations } from "../src/model-observation.js";
import { calculateObservationCost } from "../src/pricing.js";
import { printComparisonReport } from "../src/report.js";

const TEST_MODEL_PRICES = {
  [CANONICAL_MODEL]: {
    inputCostPerMillion: 0.03,
    cachedInputCostPerMillion: 0.013,
    outputCostPerMillion: 0.16,
  },
};

function observation(model = "~deepseek/deepseek-v4-flash-latest"): ModelCallObservation {
  return {
    kind: "agent",
    requestedModel: model,
    responseModel: "deepseek/deepseek-v4-flash-0731",
    serviceTier: "default",
    latencyMs: 10,
    providerReportedCostUsd: null,
    usage: {
      input_tokens: 1_000,
      output_tokens: 100,
      total_tokens: 1_100,
      input_tokens_details: { cached_tokens: 200, cache_write_tokens: 0 },
    },
  };
}
describe("OpenRouter pricing and cache-aware cost", () => {
  it("uses the inherited fast/main selectors for the comparison profiles", () => {
    const environment = loadEnvironment({
      OPENROUTER_API_KEY: "test-key",
      OPENROUTER_MODEL: CANONICAL_MODEL,
    });

    expect(resolveEvaluationModels(environment)).toEqual([
      {
        id: "fast",
        model: CANONICAL_MODEL,
        source: REPORT_MODEL_SOURCE,
        providerSort: "throughput",
        promptCacheKey: "lesson-11-fast-v1",
      },
      {
        id: "main",
        model: CANONICAL_MODEL,
        source: REPORT_MODEL_SOURCE,
        providerSort: "price",
        promptCacheKey: "lesson-11-main-v1",
      },
    ]);
  });

  it("ізолює fast і main різними provider.sort та prompt_cache_key", () => {
    const environment = loadEnvironment({
      OPENROUTER_API_KEY: "test-key",
      OPENROUTER_MODEL: CANONICAL_MODEL,
    });
    const [fast, main] = resolveEvaluationModels(environment);
    expect(fast.providerSort).toBe("throughput");
    expect(main.providerSort).toBe("price");
    expect(fast.promptCacheKey).not.toBe(main.promptCacheKey);
    expect(fast.model).toBe(main.model);
  });
  it("retains existing fast/main model selectors for configured route profiles", () => {
    const environment = loadEnvironment({
      OPENROUTER_API_KEY: "test-key",
      OPENROUTER_MODEL: "inherited-theme-model",
      OPENROUTER_MODEL_FAST: "existing-fast-profile",
      OPENROUTER_MODEL_MAIN: "existing-main-profile",
    });
    const [fast, main] = resolveEvaluationModels(environment);
    expect(fast.model).toBe("existing-fast-profile");
    expect(main.model).toBe("existing-main-profile");
  });
  it("оцінює uncached input, cached input та output за explicit test prices", () => {
    const result = calculateObservationCost([observation()], {
      expectedModelCalls: 1,
      mode: "live",
      prices: TEST_MODEL_PRICES,
    });
    expect(result.costComplete).toBe(true);
    expect(result.estimatedCostUsd).toBeCloseTo(0.0000426, 9);
  });
  it("використовує provider-reported cost як пріоритетне значення", () => {
    const result = calculateObservationCost(
      [{ ...observation("unknown"), providerReportedCostUsd: 0.00042 }],
      { expectedModelCalls: 1, mode: "live" },
    );
    expect(result).toMatchObject({ costComplete: true, estimatedCostUsd: 0.00042 });
  });
  it("позначає відсутній provider cost без explicit prices", () => {
    const result = calculateObservationCost([observation()], {
      expectedModelCalls: 1,
      mode: "live",
    });
    expect(result).toMatchObject({
      costComplete: false,
      estimatedCostUsd: null,
      knownCostUsd: 0,
    });
    expect(result.unavailableReasons).toEqual([
      "PROVIDER_COST_UNAVAILABLE:~deepseek/deepseek-v4-flash-latest",
    ]);
  });
  it("не вигадує вартість для невідомої моделі", () => {
    const result = calculateObservationCost([observation("unknown-model")], {
      expectedModelCalls: 1,
      mode: "live",
      prices: TEST_MODEL_PRICES,
    });
    expect(result.costComplete).toBe(false);
    expect(result.estimatedCostUsd).toBeNull();
    expect(result.unavailableReasons).toContain("MODEL_NOT_CONFIGURED:unknown-model");
  });
  it("не приписує generic model ID тариф canonical alias", () => {
    const result = calculateObservationCost([observation("deepseek/deepseek-v4-flash-0731")], {
      expectedModelCalls: 1,
      mode: "live",
      prices: TEST_MODEL_PRICES,
    });
    expect(result.estimatedCostUsd).toBeNull();
    expect(result.unavailableReasons).toContain(
      "MODEL_NOT_CONFIGURED:deepseek/deepseek-v4-flash-0731",
    );
  });
  it("зберігає відомі tokens, але не вигадує відсутній cache-write usage", () => {
    const incomplete = {
      ...observation(),
      usage: {
        input_tokens: 1_000,
        output_tokens: 100,
        total_tokens: 1_100,
        input_tokens_details: { cached_tokens: 200 },
      },
    };
    const metrics = summarizeModelObservations([incomplete], 1);
    const cost = calculateObservationCost([incomplete], {
      expectedModelCalls: 1,
      mode: "live",
      prices: TEST_MODEL_PRICES,
    });
    expect(metrics).toMatchObject({
      usageComplete: true,
      cacheReadUsageComplete: true,
      cacheWriteUsageComplete: false,
      usage: {
        inputTokens: 1_000,
        outputTokens: 100,
        totalTokens: 1_100,
        cachedTokens: 200,
        cacheWriteTokens: null,
      },
    });
    expect(cost.estimatedCostUsd).toBeNull();
    expect(cost.unavailableReasons).toContain(
      "USAGE_INCOMPLETE:~deepseek/deepseek-v4-flash-latest",
    );
  });
  it("відхиляє cache read + write, якщо сума перевищує input", () => {
    const invalid = {
      ...observation(),
      usage: {
        input_tokens: 1_000,
        output_tokens: 100,
        total_tokens: 1_100,
        input_tokens_details: { cached_tokens: 700, cache_write_tokens: 400 },
      },
    };

    const metrics = summarizeModelObservations([invalid], 1);

    expect(metrics.usageComplete).toBe(true);
    expect(metrics.cacheReadUsageComplete).toBe(false);
    expect(metrics.cacheWriteUsageComplete).toBe(false);
    expect(metrics.usage.cachedTokens).toBeNull();
    expect(metrics.usage.cacheWriteTokens).toBeNull();
    expect(metrics.cacheHitRate).toBeNull();
    expect(metrics.cacheWriteRate).toBeNull();
  });
  it("позначає offline usage і cost як unavailable", () => {
    const result = calculateObservationCost([], { expectedModelCalls: 1, mode: "offline-fixture" });
    expect(result.estimatedCostUsd).toBeNull();
    expect(result.unavailableReasons).toContain("OFFLINE_FIXTURE_HAS_NO_PROVIDER_USAGE");
  });
  it("друкує відомі tokens окремо від unavailable cache-write metadata", () => {
    const modelObservation = {
      ...observation(),
      serviceTier: "auto",
      providerReportedCostUsd: 0.00042,
      usage: {
        input_tokens: 1_000,
        output_tokens: 100,
        total_tokens: null,
        input_tokens_details: { cached_tokens: 200 },
      },
    } satisfies ModelCallObservation;
    const result: EvalCaseResult = {
      id: "observability",
      status: "passed",
      failures: [],
      agentLatencyMs: 10,
      judgeLatencyMs: 0,
      totalLatencyMs: 10,
      expectedAgentModelCalls: 1,
      expectedJudgeModelCalls: 0,
      expectedModelCalls: 1,
      modelObservations: [modelObservation],
    };
    const table = vi.spyOn(console, "table").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    try {
      printComparisonReport([
        {
          configuration: { id: "fast", model: CANONICAL_MODEL },
          mode: "live",
          datasetFingerprint: "fingerprint",
          results: [result],
          summary: createRunSummary([result], "live", 0.5),
        },
      ]);

      expect(table).toHaveBeenCalledWith([
        expect.objectContaining({
          agentInputTokens: 1_000,
          agentOutputTokens: 100,
          agentCachedTokens: 200,
          agentCacheWriteTokens: "unavailable",
          agentCostUsd: "0.000420",
        }),
      ]);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("cache-write=unavailable"));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("tokens=partial"));
    } finally {
      table.mockRestore();
      log.mockRestore();
    }
  });

  it("reports stable cache-key fingerprints without exposing configured keys", () => {
    const result: EvalCaseResult = {
      id: "cache-key-report",
      status: "passed",
      failures: [],
      agentLatencyMs: 10,
      judgeLatencyMs: 0,
      totalLatencyMs: 10,
      expectedAgentModelCalls: 1,
      expectedJudgeModelCalls: 0,
      expectedModelCalls: 1,
      modelObservations: [],
    };
    const reports = [
      { id: "fast", promptCacheKey: "lesson-11-fast-v1" },
      { id: "main", promptCacheKey: "lesson-11-main-v1" },
      { id: "repeat", promptCacheKey: "lesson-11-fast-v1" },
      { id: "missing", promptCacheKey: undefined },
      { id: "empty", promptCacheKey: "" },
    ].map(({ id, promptCacheKey }) => ({
      configuration: {
        id,
        model: CANONICAL_MODEL,
        ...(promptCacheKey === undefined ? {} : { promptCacheKey }),
      },
      mode: "live" as const,
      datasetFingerprint: "fingerprint",
      results: [result],
      summary: createRunSummary([result], "live", 0.5),
    }));
    const table = vi.spyOn(console, "table").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const digest = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

    try {
      printComparisonReport(reports);

      const rows = table.mock.calls[0]?.[0] as Array<Record<string, unknown>>;
      expect(rows.map((row) => row.promptCacheKeyFingerprint)).toEqual([
        digest("lesson-11-fast-v1"),
        digest("lesson-11-main-v1"),
        digest("lesson-11-fast-v1"),
        "unavailable",
        "unavailable",
      ]);
      const output = log.mock.calls.map(([line]) => String(line)).join("\n");
      expect(output).toContain("prompt_cache_key=present");
      expect(output).toContain("prompt_cache_key=absent");
      expect(output).toContain(`prompt_cache_key_fingerprint=${digest("lesson-11-fast-v1")}`);
      expect(output).not.toContain("lesson-11-fast-v1");
      expect(output).not.toContain("lesson-11-main-v1");
      const serializedTable = JSON.stringify(table.mock.calls[0]?.[0]);
      expect(serializedTable).not.toContain("lesson-11-fast-v1");
      expect(serializedTable).not.toContain("lesson-11-main-v1");
    } finally {
      table.mockRestore();
      log.mockRestore();
    }
  });

  it("зберігає відомі метрики без total_tokens і пропускає тарифну оцінку", () => {
    const partial: ModelCallObservation = {
      ...observation(),
      usage: {
        input_tokens: 120,
        output_tokens: 20,
        input_tokens_details: { cached_tokens: 20, cache_write_tokens: 30 },
      },
    };
    const summary = summarizeModelObservations([partial], 1);
    expect(summary.usage).toEqual({
      inputTokens: 120,
      outputTokens: 20,
      totalTokens: null,
      cachedTokens: 20,
      cacheWriteTokens: 30,
    });
    expect(summary.usageComplete).toBe(false);
    expect(summary.cacheHitRate).toBe(0.1667);
    expect(summary.cacheWriteRate).toBe(0.25);
    const cost = calculateObservationCost([partial], {
      expectedModelCalls: 1,
      mode: "live",
      prices: TEST_MODEL_PRICES,
    });
    expect(cost.estimatedCostUsd).toBeNull();
    expect(cost.unavailableReasons).toContain(`USAGE_INCOMPLETE:${partial.requestedModel}`);
  });

  it("вимагає кожне поле в кожному спостереженні та зберігає незалежні суми", () => {
    const first: ModelCallObservation = {
      ...observation(),
      usage: {
        input_tokens: 120,
        output_tokens: 20,
        total_tokens: 140,
        input_tokens_details: { cached_tokens: 20, cache_write_tokens: 30 },
      },
    };
    const second: ModelCallObservation = {
      ...observation(),
      usage: {
        input_tokens: 80,
        output_tokens: null,
        total_tokens: null,
        input_tokens_details: { cached_tokens: null, cache_write_tokens: 10 },
      },
    };
    const summary = summarizeModelObservations([first, second], 2);
    expect(summary.usage).toEqual({
      inputTokens: 200,
      outputTokens: null,
      totalTokens: null,
      cachedTokens: null,
      cacheWriteTokens: 40,
    });
    expect(summary.cacheHitRate).toBeNull();
    expect(summary.cacheWriteRate).toBe(0.2);
    expect(summarizeModelObservations([first, second], 3).usage).toEqual({
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      cachedTokens: null,
      cacheWriteTokens: null,
    });
  });

  it("зберігає вихідні токени без вхідних за input_tokens_details: null", () => {
    const partial: ModelCallObservation = {
      ...observation(),
      usage: {
        input_tokens: null,
        output_tokens: 20,
        total_tokens: null,
        input_tokens_details: null,
      },
    };
    const summary = summarizeModelObservations([partial], 1);
    expect(summary.usage).toEqual({
      inputTokens: null,
      outputTokens: 20,
      totalTokens: null,
      cachedTokens: null,
      cacheWriteTokens: null,
    });
    expect(summary.cacheHitRate).toBeNull();
    expect(summary.cacheWriteRate).toBeNull();
  });

  it("зберігає нулі й пропускає розрахунок часток без кількості вхідних токенів", () => {
    const partial: ModelCallObservation = {
      ...observation(),
      usage: {
        output_tokens: 20,
        input_tokens_details: { cached_tokens: 5, cache_write_tokens: 0 },
      },
    };
    const summary = summarizeModelObservations([partial], 1);
    expect(summary.usage.cachedTokens).toBe(5);
    expect(summary.usage.cacheWriteTokens).toBe(0);
    expect(summary.cacheHitRate).toBeNull();
    expect(summary.cacheWriteRate).toBeNull();
    expect(summarizeModelObservations([], 0).usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cachedTokens: 0,
      cacheWriteTokens: 0,
    });
  });
});
