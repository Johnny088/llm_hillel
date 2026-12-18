import type OpenAI from "openai";
import type { ModelCallKind, ModelCallObservation } from "./model-observation.js";

export interface OpenRouterRoutingConfig {
  providerSort: "price" | "throughput";
  promptCacheKey: string;
}

export interface OpenRouterRequestShape {
  model: string;
  maxOutputTokens: number | "unavailable";
  store: boolean | "unavailable";
  providerRequireParameters: boolean | "unavailable";
  // provider.sort — параметр маршрутизації OpenRouter: "price" (ціна) або "throughput" (пропускна здатність)
  providerSort: string | "unavailable";
  // hasPromptCacheKey — лише факт наявності prompt_cache_key, значення ключа не розкривається
  hasPromptCacheKey: boolean;
  reasoning: string | "unavailable";
  hasTextFormat: boolean;
  hasTools: boolean;
}

export function redactOpenRouterRequest(request: unknown): OpenRouterRequestShape {
  const source =
    typeof request === "object" && request !== null ? (request as Record<string, unknown>) : {};
  const reasoning =
    typeof source.reasoning === "object" &&
    source.reasoning !== null &&
    typeof (source.reasoning as Record<string, unknown>).effort === "string"
      ? String((source.reasoning as Record<string, unknown>).effort)
      : "unavailable";
  const providerObject =
    typeof source.provider === "object" && source.provider !== null
      ? (source.provider as Record<string, unknown>)
      : null;
  const providerRequireParameters =
    providerObject !== null && typeof providerObject.require_parameters === "boolean"
      ? Boolean(providerObject.require_parameters)
      : "unavailable";
  const providerSort =
    providerObject !== null && typeof providerObject.sort === "string"
      ? String(providerObject.sort)
      : "unavailable";
  const hasPromptCacheKey =
    typeof source.prompt_cache_key === "string" && source.prompt_cache_key.length > 0;
  return {
    model: typeof source.model === "string" ? source.model : "unavailable",
    maxOutputTokens:
      typeof source.max_output_tokens === "number" ? source.max_output_tokens : "unavailable",
    store: typeof source.store === "boolean" ? source.store : "unavailable",
    providerRequireParameters,
    providerSort,
    hasPromptCacheKey,
    reasoning,
    hasTextFormat:
      typeof source.text === "object" &&
      source.text !== null &&
      typeof (source.text as Record<string, unknown>).format === "object",
    hasTools: Array.isArray(source.tools),
  };
}

export function createObservedOpenRouterClient(
  client: OpenAI,
  kind: ModelCallKind,
  onObservation: (observation: ModelCallObservation) => void,
  onRequest?: (shape: OpenRouterRequestShape) => void,
  routing?: OpenRouterRoutingConfig,
): OpenAI {
  const originalCreate = client.responses.create.bind(client.responses);
  const wrappedResponses = Object.create(client.responses) as OpenAI["responses"];
  wrappedResponses.create = (async (...args: Parameters<typeof originalCreate>) => {
    const startedAt = performance.now();
    const request = args[0] as Record<string, unknown> & { model?: string };
    if (routing !== undefined) {
      const existingProvider =
        typeof request.provider === "object" && request.provider !== null
          ? (request.provider as Record<string, unknown>)
          : {};
      request.provider = {
        ...existingProvider,
        require_parameters: true,
        sort: routing.providerSort,
      };
      request.prompt_cache_key = routing.promptCacheKey;
    }
    onRequest?.(redactOpenRouterRequest(request));
    const response = (await originalCreate(...args)) as unknown as {
      model?: string;
      service_tier?: string | null;
      usage?: Record<string, unknown> & {
        input_tokens?: number;
        output_tokens?: number;
        total_tokens?: number;
        input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
        cost?: number;
      };
    };
    const rawUsage = response.usage as
      | (Record<string, unknown> & {
          input_tokens?: number;
          output_tokens?: number;
          total_tokens?: number;
          input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
          cost?: number;
        })
      | null
      | undefined;
    const providerCost =
      typeof rawUsage?.cost === "number" && Number.isFinite(rawUsage.cost) && rawUsage.cost >= 0
        ? rawUsage.cost
        : null;
    onObservation({
      kind,
      requestedModel: request.model ?? "unknown",
      responseModel: response.model ?? request.model ?? "unknown",
      serviceTier: response.service_tier ?? null,
      usage:
        rawUsage === undefined || rawUsage === null
          ? null
          : {
              input_tokens: rawUsage.input_tokens ?? null,
              output_tokens: rawUsage.output_tokens ?? null,
              total_tokens: rawUsage.total_tokens ?? null,
              input_tokens_details:
                rawUsage.input_tokens_details === undefined
                  ? null
                  : {
                      cached_tokens: rawUsage.input_tokens_details.cached_tokens ?? null,
                      cache_write_tokens: rawUsage.input_tokens_details.cache_write_tokens ?? null,
                    },
              ...(providerCost === null ? {} : { provider_cost_usd: providerCost }),
            },
      latencyMs: performance.now() - startedAt,
      providerReportedCostUsd: providerCost,
    });
    return response;
  }) as typeof wrappedResponses.create;
  const observedClient = Object.create(client) as OpenAI;
  observedClient.responses = wrappedResponses;
  return observedClient;
}
