import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";
import {
  createObservedOpenRouterClient,
  redactOpenRouterRequest,
} from "../src/observed-openrouter-client.js";

describe("observed OpenRouter client", () => {
  it("збирає redacted request shape і resolved response model", async () => {
    const create = vi.fn().mockResolvedValue({
      model: "deepseek/deepseek-v4-flash-0731",
      service_tier: "default",
      usage: {
        input_tokens: 10,
        output_tokens: 2,
        total_tokens: 12,
        input_tokens_details: { cached_tokens: 3, cache_write_tokens: 0 },
        cost: 0.000001,
      },
    });
    const observed: unknown[] = [];
    const requests: unknown[] = [];
    const client = createObservedOpenRouterClient(
      { responses: { create } } as unknown as OpenAI,
      "agent",
      (value) => observed.push(value),
      (value) => requests.push(value),
    );

    await client.responses.create({
      model: "~deepseek/deepseek-v4-flash-latest",
      input: "secret user content",
      max_output_tokens: 20,
      store: false,
      provider: { require_parameters: true },
      reasoning: { effort: "low", exclude: true },
    } as never);

    expect(requests[0]).toMatchObject({
      model: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 20,
      store: false,
      providerRequireParameters: true,
      reasoning: "low",
    });
    expect(requests[0]).not.toHaveProperty("input");
    expect(observed[0]).toMatchObject({
      responseModel: "deepseek/deepseek-v4-flash-0731",
      providerReportedCostUsd: 0.000001,
    });
  });

  it("розкриває provider.sort і лише факт наявності prompt_cache_key без значення ключа", async () => {
    const shape = redactOpenRouterRequest({
      model: "~deepseek/deepseek-v4-flash-latest",
      provider: { require_parameters: true, sort: "throughput" },
      prompt_cache_key: "lesson-11-fast-v1",
      max_output_tokens: 10,
      store: false,
    });

    expect(shape).toMatchObject({
      providerSort: "throughput",
      hasPromptCacheKey: true,
    });
    expect(JSON.stringify(shape)).not.toContain("lesson-11-fast-v1");
    const withoutKey = redactOpenRouterRequest({
      model: "~deepseek/deepseek-v4-flash-latest",
      provider: { require_parameters: true, sort: "price" },
      store: false,
    });
    expect(withoutKey).toMatchObject({ providerSort: "price", hasPromptCacheKey: false });
  });

  it("інжектує provider.sort і prompt_cache_key для ізольованої sticky-маршрутизації", async () => {
    const create = vi.fn().mockResolvedValue({
      model: "deepseek/deepseek-v4-flash-0731",
      service_tier: "default",
      usage: null,
    });
    const requests: unknown[] = [];
    const client = createObservedOpenRouterClient(
      { responses: { create } } as unknown as OpenAI,
      "agent",
      () => undefined,
      (shape) => requests.push(shape),
      { providerSort: "throughput", promptCacheKey: "lesson-11-fast-v1" },
    );

    await client.responses.create({
      model: "~deepseek/deepseek-v4-flash-latest",
      input: "topic",
      max_output_tokens: 20,
      store: false,
      provider: { require_parameters: true, sort: "price" },
      prompt_cache_key: "old-key",
    } as never);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: expect.objectContaining({ sort: "throughput", require_parameters: true }),
        prompt_cache_key: "lesson-11-fast-v1",
      }),
    );
    expect(requests[0]).toMatchObject({ providerSort: "throughput", hasPromptCacheKey: true });
    expect(JSON.stringify(requests[0])).not.toContain("lesson-11-fast-v1");
  });

  it("ізолює конфігурації: fast і main отримують різні ключі та різні provider.sort", async () => {
    const createFast = vi
      .fn()
      .mockResolvedValue({ model: "m", service_tier: "default", usage: null });
    const createMain = vi
      .fn()
      .mockResolvedValue({ model: "m", service_tier: "default", usage: null });
    const fastRequests: unknown[] = [];
    const mainRequests: unknown[] = [];
    const fastClient = createObservedOpenRouterClient(
      { responses: { create: createFast } } as unknown as OpenAI,
      "agent",
      () => undefined,
      (s) => fastRequests.push(s),
      { providerSort: "throughput", promptCacheKey: "lesson-11-fast-v1" },
    );
    const mainClient = createObservedOpenRouterClient(
      { responses: { create: createMain } } as unknown as OpenAI,
      "agent",
      () => undefined,
      (s) => mainRequests.push(s),
      { providerSort: "price", promptCacheKey: "lesson-11-main-v1" },
    );

    await fastClient.responses.create({
      model: "~deepseek/deepseek-v4-flash-latest",
      input: "a",
    } as never);
    await mainClient.responses.create({
      model: "~deepseek/deepseek-v4-flash-latest",
      input: "a",
    } as never);

    expect(createFast.mock.calls[0]?.[0]).toMatchObject({
      prompt_cache_key: "lesson-11-fast-v1",
      provider: expect.objectContaining({ sort: "throughput" }),
    });
    expect(createMain.mock.calls[0]?.[0]).toMatchObject({
      prompt_cache_key: "lesson-11-main-v1",
      provider: expect.objectContaining({ sort: "price" }),
    });
    expect(fastRequests[0]).not.toEqual(mainRequests[0]);
  });
});
