import type { ResponseUsageLike } from "./lib/metrics.js";

export type ModelCallKind = "agent" | "judge";
export interface ModelCallObservation {
  kind: ModelCallKind;
  requestedModel: string;
  responseModel: string;
  serviceTier: string | null;
  usage: ResponseUsageLike | null;
  latencyMs: number;
  providerReportedCostUsd: number | null;
}
export interface ObservedUsageSummary {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  cachedTokens: number | null;
  cacheWriteTokens: number | null;
}
export interface ModelObservationSummary {
  expectedModelCalls: number;
  observedModelCalls: number;
  usageComplete: boolean;
  cacheReadUsageComplete: boolean;
  cacheWriteUsageComplete: boolean;
  usage: ObservedUsageSummary;
  cacheHitRate: number | null;
  cacheWriteRate: number | null;
  responseModels: string[];
  serviceTiers: string[];
  totalLatencyMs: number;
}
export function isCompleteResponseUsage(
  usage: ResponseUsageLike | null,
): usage is ResponseUsageLike & {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  input_tokens_details: { cached_tokens: number; cache_write_tokens: number };
} {
  if (
    usage === null ||
    !isNonNegativeInteger(usage.input_tokens) ||
    !isNonNegativeInteger(usage.output_tokens) ||
    !isNonNegativeInteger(usage.total_tokens) ||
    !isNonNegativeInteger(usage.input_tokens_details?.cached_tokens) ||
    !isNonNegativeInteger(usage.input_tokens_details?.cache_write_tokens)
  )
    return false;
  return (
    usage.total_tokens === usage.input_tokens + usage.output_tokens &&
    usage.input_tokens_details.cached_tokens + usage.input_tokens_details.cache_write_tokens <=
      usage.input_tokens
  );
}
export function summarizeModelObservations(
  observations: ReadonlyArray<ModelCallObservation>,
  expectedModelCalls: number,
): ModelObservationSummary {
  if (!Number.isInteger(expectedModelCalls) || expectedModelCalls < 0)
    throw new RangeError("expectedModelCalls має бути нев'ємним цілим числом.");
  const observationCountComplete = observations.length === expectedModelCalls;
  const usageComplete =
    observationCountComplete &&
    observations.every((observation) => isCompleteCoreUsage(observation.usage));
  const cacheReadUsageComplete =
    usageComplete && observations.every((observation) => hasCompleteCacheRead(observation.usage));
  const cacheWriteUsageComplete =
    usageComplete && observations.every((observation) => hasCompleteCacheWrite(observation.usage));
  const inputTokens = usageComplete
    ? sumUsageField(observations, (usage) => usage.input_tokens)
    : null;
  const outputTokens = usageComplete
    ? sumUsageField(observations, (usage) => usage.output_tokens)
    : null;
  const totalTokens = usageComplete
    ? sumUsageField(observations, (usage) => usage.total_tokens)
    : null;
  const cachedTokens = cacheReadUsageComplete
    ? sumUsageField(observations, (usage) => usage.input_tokens_details?.cached_tokens)
    : null;
  const cacheWriteTokens = cacheWriteUsageComplete
    ? sumUsageField(observations, (usage) => usage.input_tokens_details?.cache_write_tokens)
    : null;
  return {
    expectedModelCalls,
    observedModelCalls: observations.length,
    usageComplete,
    cacheReadUsageComplete,
    cacheWriteUsageComplete,
    usage: { inputTokens, outputTokens, totalTokens, cachedTokens, cacheWriteTokens },
    cacheHitRate: calculateOptionalRate(inputTokens, cachedTokens),
    cacheWriteRate: calculateOptionalRate(inputTokens, cacheWriteTokens),
    responseModels: [...new Set(observations.map((observation) => observation.responseModel))],
    serviceTiers: [
      ...new Set(
        observations
          .map((observation) => observation.serviceTier)
          .filter((tier): tier is string => tier !== null),
      ),
    ],
    totalLatencyMs: observations.reduce((total, observation) => total + observation.latencyMs, 0),
  };
}

function isCompleteCoreUsage(usage: ResponseUsageLike | null): boolean {
  return (
    usage !== null &&
    isNonNegativeInteger(usage.input_tokens) &&
    isNonNegativeInteger(usage.output_tokens) &&
    isNonNegativeInteger(usage.total_tokens) &&
    usage.total_tokens === usage.input_tokens + usage.output_tokens
  );
}

function hasCompleteCacheRead(usage: ResponseUsageLike | null): boolean {
  return (
    isCompleteCoreUsage(usage) &&
    usage !== null &&
    isNonNegativeInteger(usage.input_tokens) &&
    isNonNegativeInteger(usage.input_tokens_details?.cached_tokens) &&
    usage.input_tokens_details.cached_tokens <= usage.input_tokens &&
    isValidCacheBreakdown(usage)
  );
}

function hasCompleteCacheWrite(usage: ResponseUsageLike | null): boolean {
  return (
    isCompleteCoreUsage(usage) &&
    usage !== null &&
    isNonNegativeInteger(usage.input_tokens) &&
    isNonNegativeInteger(usage.input_tokens_details?.cache_write_tokens) &&
    usage.input_tokens_details.cache_write_tokens <= usage.input_tokens &&
    isValidCacheBreakdown(usage)
  );
}

function isValidCacheBreakdown(usage: ResponseUsageLike): boolean {
  if (!isNonNegativeInteger(usage.input_tokens)) return false;

  const cachedTokens = usage.input_tokens_details?.cached_tokens;
  const cacheWriteTokens = usage.input_tokens_details?.cache_write_tokens;
  return (
    (cachedTokens == null || isNonNegativeInteger(cachedTokens)) &&
    (cacheWriteTokens == null || isNonNegativeInteger(cacheWriteTokens)) &&
    (cachedTokens == null ||
      cacheWriteTokens == null ||
      cachedTokens + cacheWriteTokens <= usage.input_tokens)
  );
}

function sumUsageField(
  observations: ReadonlyArray<ModelCallObservation>,
  read: (usage: ResponseUsageLike) => number | null | undefined,
): number {
  return observations.reduce(
    (total, observation) =>
      total + (observation.usage === null ? 0 : (read(observation.usage) ?? 0)),
    0,
  );
}

function calculateOptionalRate(total: number | null, part: number | null): number | null {
  if (total === null || part === null) return null;
  if (total <= 0) return 0;
  return Number((Math.min(total, part) / total).toFixed(4));
}

function isNonNegativeInteger(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
