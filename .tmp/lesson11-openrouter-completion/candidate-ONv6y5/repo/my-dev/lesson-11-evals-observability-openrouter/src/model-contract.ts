import type { Environment } from "./config/env.js";
import { resolveModel } from "./config/models.js";
import { DEFAULT_OPENROUTER_MODEL } from "./config/openrouter.js";

export const REPORT_MODEL_SOURCE = "INHERITED_FROM_PREVIOUS_OPENROUTER" as const;
export const CANONICAL_MODEL = DEFAULT_OPENROUTER_MODEL;

/**
 * provider.sort selects an OpenRouter provider by price or throughput.
 * prompt_cache_key isolates sticky routing between evaluation configurations.
 */
export type ProviderSort = "price" | "throughput";
export const FAST_PROVIDER_SORT: ProviderSort = "throughput";
export const MAIN_PROVIDER_SORT: ProviderSort = "price";
export const JUDGE_PROVIDER_SORT: ProviderSort = "price";
export const FAST_PROMPT_CACHE_KEY = "lesson-11-fast-v1";
export const MAIN_PROMPT_CACHE_KEY = "lesson-11-main-v1";
export const JUDGE_PROMPT_CACHE_KEY = "lesson-11-judge-v1";

export function isCanonicalResolvedModel(model: string): boolean {
  return /^~?deepseek\/deepseek-v4-flash(?:-|$)/u.test(model);
}

export interface ModelConfiguration {
  id: "fast" | "main";
  model: string;
  source: typeof REPORT_MODEL_SOURCE;
  providerSort: ProviderSort;
  promptCacheKey: string;
}

export function getModelRoutingSignature(
  configuration: Pick<ModelConfiguration, "model" | "providerSort" | "promptCacheKey">,
): string {
  return `${configuration.model}|${configuration.providerSort}|${configuration.promptCacheKey}`;
}

export function resolveEvaluationModels(
  environment: Environment,
): [ModelConfiguration, ModelConfiguration] {
  return [
    {
      id: "fast",
      model: resolveModel("fast", environment),
      source: REPORT_MODEL_SOURCE,
      providerSort: FAST_PROVIDER_SORT,
      promptCacheKey: FAST_PROMPT_CACHE_KEY,
    },
    {
      id: "main",
      model: resolveModel("main", environment),
      source: REPORT_MODEL_SOURCE,
      providerSort: MAIN_PROVIDER_SORT,
      promptCacheKey: MAIN_PROMPT_CACHE_KEY,
    },
  ];
}
