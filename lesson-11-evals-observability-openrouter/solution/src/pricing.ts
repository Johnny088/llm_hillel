import { calculateCost, type ModelPricing } from "./config/pricing.js";
import { extractUsageMetrics } from "./lib/metrics.js";
import { isCompleteResponseUsage, type ModelCallObservation } from "./model-observation.js";

export interface ObservationCostSummary {
  costComplete: boolean;
  estimatedCostUsd: number | null;
  knownCostUsd: number;
  unavailableReasons: string[];
}
export function calculateObservationCost(
  observations: ReadonlyArray<ModelCallObservation>,
  options: {
    expectedModelCalls: number;
    mode: "live" | "offline-fixture";
    prices?: Readonly<Record<string, ModelPricing>>;
  },
): ObservationCostSummary {
  if (options.mode === "offline-fixture")
    return {
      costComplete: false,
      estimatedCostUsd: null,
      knownCostUsd: 0,
      unavailableReasons: ["OFFLINE_FIXTURE_HAS_NO_PROVIDER_USAGE"],
    };
  const reasons = new Set<string>();
  let knownCostUsd = 0;
  if (observations.length !== options.expectedModelCalls)
    reasons.add("MODEL_CALL_OBSERVATION_MISSING");
  for (const observation of observations) {
    const providerCost = observation.providerReportedCostUsd;
    if (providerCost !== null) {
      knownCostUsd += providerCost;
      continue;
    }
    if (options.prices === undefined) {
      reasons.add(`PROVIDER_COST_UNAVAILABLE:${observation.requestedModel}`);
      continue;
    }
    if (observation.usage === null) {
      reasons.add(`USAGE_MISSING:${observation.requestedModel}`);
      continue;
    }
    if (!isCompleteResponseUsage(observation.usage)) {
      reasons.add(`USAGE_INCOMPLETE:${observation.requestedModel}`);
      continue;
    }
    if (observation.serviceTier === null) {
      reasons.add(`SERVICE_TIER_MISSING:${observation.requestedModel}`);
      continue;
    }
    if (observation.serviceTier !== "default") {
      reasons.add(`NON_STANDARD_SERVICE_TIER:${observation.serviceTier}`);
      continue;
    }
    const result = calculateCost(
      observation.requestedModel,
      extractUsageMetrics(observation.usage),
      options.prices,
    );
    if (!result.pricingAvailable) {
      reasons.add(`${result.pricingUnavailableReason}:${observation.requestedModel}`);
      continue;
    }
    knownCostUsd += result.estimatedCostUsd;
  }
  const unavailableReasons = [...reasons];
  return {
    costComplete: unavailableReasons.length === 0,
    estimatedCostUsd: unavailableReasons.length === 0 ? knownCostUsd : null,
    knownCostUsd,
    unavailableReasons,
  };
}
