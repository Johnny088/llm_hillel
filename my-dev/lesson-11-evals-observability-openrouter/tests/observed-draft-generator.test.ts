import type OpenAI from "openai";
import { contentReviewEvalDataset } from "../evals/observability-cases.js";
import { ContentReviewEvalAdapter } from "../src/agent-adapter.js";
import { evaluateCase } from "../src/evaluator.js";
import { describe, expect, it, vi } from "vitest";
import { isCompleteResponseUsage, summarizeModelObservations } from "../src/model-observation.js";
import { OpenRouterDraftGenerator } from "../src/services/openrouter-draft-generator.js";
import { createObservedOpenRouterClient } from "../src/observed-openrouter-client.js";
function completed() {
  return {
    status: "completed",
    model: "~deepseek/deepseek-v4-flash-latest",
    service_tier: "default",
    output_text: "SoundWave — навушники, на які діє знижка.",
    output: [
      {
        type: "message",
        content: [
          {
            type: "output_text",
            text: "SoundWave — навушники, на які діє знижка.",
            annotations: [],
          },
        ],
      },
    ],
    usage: {
      input_tokens: 120,
      output_tokens: 20,
      total_tokens: 140,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
    },
  };
}
describe("inherited OpenRouterDraftGenerator", () => {
  it("оцінює чернетку й зберігає usage за null в input_tokens_details", async () => {
    const evalCase = contentReviewEvalDataset.find(
      (item) => item.id === "explicit-ukrainian-discount",
    );
    if (evalCase === undefined) throw new Error("EvalCase fixture не знайдено.");
    const create = vi.fn().mockResolvedValue({
      ...completed(),
      usage: {
        input_tokens: 120,
        output_tokens: 20,
        total_tokens: 140,
        input_tokens_details: null,
        cost: 0.00003,
      },
    });
    const adapter = new ContentReviewEvalAdapter(
      ({ configuration, onObservation }) =>
        new OpenRouterDraftGenerator(
          createObservedOpenRouterClient(
            { responses: { create } } as unknown as OpenAI,
            "agent",
            onObservation,
          ),
          { modelName: configuration.model, maxOutputTokens: 200 },
        ),
    );
    const result = await evaluateCase({
      adapter,
      configuration: { id: "test", model: "test-model" },
      evalCase,
    });
    expect(result).toMatchObject({
      status: "passed",
      failures: [],
      agentResult: { state: { outcome: "approved", attempts: 1, hasDiscount: true } },
      modelObservations: [
        {
          providerReportedCostUsd: 0.00003,
          usage: {
            input_tokens: 120,
            output_tokens: 20,
            total_tokens: 140,
            input_tokens_details: null,
            provider_cost_usd: 0.00003,
          },
        },
      ],
    });
    expect(create).toHaveBeenCalledOnce();
  });

  it("надсилає Responses API запит із require_parameters і reasoning exclusion", async () => {
    const create = vi.fn().mockResolvedValue(completed());
    const generator = new OpenRouterDraftGenerator({ responses: { create } } as unknown as OpenAI, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 200,
    });
    await expect(
      generator.generate({ topic: "SoundWave", feedback: "", attempt: 1 }),
    ).resolves.toContain("знижка");
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: { require_parameters: true },
        reasoning: { effort: "low", exclude: true },
        store: false,
      }),
      expect.anything(),
    );
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty("models");
  });
  it.each([
    ["cache_write_tokens", "cached_tokens", 20, undefined, 20, null],
    ["cache_write_tokens", "cached_tokens", 20, null, 20, null],
    ["cached_tokens", "cache_write_tokens", 30, undefined, null, 30],
    ["cached_tokens", "cache_write_tokens", 30, null, null, 30],
  ] as const)(
    "зберігає наявні cache-метрики, коли поле %s відсутнє",
    async (
      missingField,
      presentField,
      presentValue,
      missingValue,
      cachedTokens,
      cacheWriteTokens,
    ) => {
      expect(missingField).not.toBe(presentField);
      const input_tokens_details =
        presentField === "cached_tokens"
          ? { cached_tokens: presentValue, cache_write_tokens: missingValue }
          : { cached_tokens: missingValue, cache_write_tokens: presentValue };
      const create = vi.fn().mockResolvedValue({
        ...completed(),
        usage: {
          input_tokens: 120,
          output_tokens: 20,
          total_tokens: 140,
          input_tokens_details,
          cost: 0.00003,
        },
      });
      const onObservation = vi.fn();
      const observedClient = createObservedOpenRouterClient(
        { responses: { create } } as unknown as OpenAI,
        "agent",
        onObservation,
      );
      const generator = new OpenRouterDraftGenerator(observedClient, {
        modelName: "~deepseek/deepseek-v4-flash-latest",
        maxOutputTokens: 200,
      });

      await generator.generate({ topic: "SoundWave", feedback: "", attempt: 1 });

      const observation = onObservation.mock.calls[0]?.[0];
      expect(observation).toMatchObject({
        providerReportedCostUsd: 0.00003,
        usage: {
          input_tokens: 120,
          output_tokens: 20,
          total_tokens: 140,
          input_tokens_details: {
            cached_tokens: cachedTokens,
            cache_write_tokens: cacheWriteTokens,
          },
          provider_cost_usd: 0.00003,
        },
      });
      expect(isCompleteResponseUsage(observation?.usage ?? null)).toBe(false);
      expect(summarizeModelObservations([observation], 1)).toMatchObject({
        usageComplete: true,
        cacheReadUsageComplete: cachedTokens !== null,
        cacheWriteUsageComplete: cacheWriteTokens !== null,
        usage: { inputTokens: 120, cachedTokens, cacheWriteTokens },
        cacheHitRate: cachedTokens === null ? null : 0.1667,
        cacheWriteRate: cacheWriteTokens === null ? null : 0.25,
      });
    },
  );

  it("зберігає явні нулі, але відхиляє неможливу суму cache-метрик", () => {
    const completeUsage = completed().usage;
    const zeroSummary = summarizeModelObservations(
      [
        {
          kind: "agent",
          requestedModel: "model",
          responseModel: "model",
          serviceTier: null,
          usage: completeUsage,
          latencyMs: 0,
          providerReportedCostUsd: null,
        },
      ],
      1,
    );
    expect(zeroSummary).toMatchObject({
      cacheReadUsageComplete: true,
      cacheWriteUsageComplete: true,
      usage: { cachedTokens: 0, cacheWriteTokens: 0 },
    });

    const impossibleUsage = {
      ...completeUsage,
      input_tokens_details: { cached_tokens: 80, cache_write_tokens: 50 },
    };
    expect(isCompleteResponseUsage(impossibleUsage)).toBe(false);
    expect(
      summarizeModelObservations(
        [
          {
            kind: "agent",
            requestedModel: "model",
            responseModel: "model",
            serviceTier: null,
            usage: impossibleUsage,
            latencyMs: 0,
            providerReportedCostUsd: null,
          },
        ],
        1,
      ),
    ).toMatchObject({
      usageComplete: true,
      cacheReadUsageComplete: false,
      cacheWriteUsageComplete: false,
      usage: { cachedTokens: null, cacheWriteTokens: null },
    });
  });
  it("перетворює incomplete та refusal на технічну помилку", async () => {
    const incomplete = {
      ...completed(),
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      output_text: "",
    };
    const generator = new OpenRouterDraftGenerator(
      { responses: { create: vi.fn().mockResolvedValue(incomplete) } } as unknown as OpenAI,
      { modelName: "model", maxOutputTokens: 1 },
    );
    await expect(
      generator.generate({ topic: "SoundWave", feedback: "", attempt: 1 }),
    ).rejects.toThrow("незавершену чернетку");
  });
});
