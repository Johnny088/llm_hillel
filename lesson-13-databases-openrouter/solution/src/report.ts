import { createHash } from "node:crypto";
import { sanitizeErrorMessage, type EvalRunReport } from "./evaluator.js";
import type { ModelObservationSummary } from "./model-observation.js";

export function printComparisonReport(reports: ReadonlyArray<EvalRunReport>): void {
  if (reports.length === 0) {
    throw new Error("Порівняльний звіт потребує хоча б один eval run.");
  }

  const fingerprints = new Set(reports.map((report) => report.datasetFingerprint));

  if (fingerprints.size !== 1) {
    throw new Error("Конфігурації запущено на різних версіях eval dataset.");
  }

  console.log(`Dataset fingerprint: ${reports[0]?.datasetFingerprint ?? "unknown"}`);
  console.log(
    "Pricing: динамічний каталог OpenRouter (https://openrouter.ai/api/v1/models); " +
      "live-вартість береться лише з provider usage.cost, а відсутня вартість позначається як unavailable.",
  );
  console.log(
    "Маршрутизація OpenRouter: provider.sort керує вибором провайдера (price — найдешевше, throughput — найвища пропускна здатність); " +
      "prompt_cache_key — стабільний несекретний ключ для sticky-маршрутизації та ізоляції між конфігураціями, влучання в кеш не гарантоване.",
  );
  console.table(
    reports.map((report) => ({
      configuration: report.configuration.id,
      model: report.configuration.model,
      providerSort: report.configuration.providerSort ?? "unavailable",
      hasPromptCacheKey: Boolean(report.configuration.promptCacheKey),
      promptCacheKeyFingerprint: formatPromptCacheKey(report.configuration.promptCacheKey),
      mode: report.mode,
      total: report.summary.totalCases,
      passed: report.summary.passed,
      failed: report.summary.failed,
      errored: report.summary.errored,
      successRate: formatPercent(report.summary.successRate),
      errorRate: formatPercent(report.summary.errorRate),
      avgAgentLatencyMs: Math.round(report.summary.averageAgentLatencyMs),
      avgJudgeLatencyMs: Math.round(report.summary.averageJudgeLatencyMs),
      avgTotalLatencyMs: Math.round(report.summary.averageLatencyMs),
      agentInputTokens: formatMetric(report.summary.agentObservations.usage.inputTokens),
      agentOutputTokens: formatMetric(report.summary.agentObservations.usage.outputTokens),
      judgeInputTokens: formatMetric(report.summary.judgeObservations.usage.inputTokens),
      judgeOutputTokens: formatMetric(report.summary.judgeObservations.usage.outputTokens),
      agentCachedTokens: formatMetric(report.summary.agentObservations.usage.cachedTokens),
      agentCacheWriteTokens: formatMetric(report.summary.agentObservations.usage.cacheWriteTokens),
      agentCacheHitRate:
        report.summary.agentObservations.cacheHitRate === null
          ? "unavailable"
          : formatPercent(report.summary.agentObservations.cacheHitRate),
      agentCostUsd:
        report.summary.agentCost.estimatedCostUsd === null
          ? "unavailable"
          : report.summary.agentCost.estimatedCostUsd.toFixed(6),
      judgeCostUsd:
        report.summary.judgeCost.estimatedCostUsd === null
          ? "unavailable"
          : report.summary.judgeCost.estimatedCostUsd.toFixed(6),
      totalEvalCostUsd:
        report.summary.cost.estimatedCostUsd === null
          ? "unavailable"
          : report.summary.cost.estimatedCostUsd.toFixed(6),
      budget:
        report.summary.budgetExceeded === null
          ? "unavailable"
          : report.summary.budgetExceeded
            ? "EXCEEDED"
            : "OK",
    })),
  );

  for (const report of reports) {
    const providerSort = report.configuration.providerSort ?? "unavailable";
    const hasPromptCacheKey = Boolean(report.configuration.promptCacheKey);
    const promptCacheKey = formatPromptCacheKey(report.configuration.promptCacheKey);
    console.log(
      `${report.configuration.id} routing: provider.sort=${providerSort}; ` +
        `prompt_cache_key=${hasPromptCacheKey ? "present" : "absent"}; ` +
        `prompt_cache_key_fingerprint=${promptCacheKey}; ` +
        `sticky routing ізолює конфігурації, але не гарантує влучання в кеш.`,
    );
    console.log(
      `${report.configuration.id} observations: ` +
        `agent models=${formatList(report.summary.agentObservations.responseModels)}; ` +
        `judge models=${formatList(report.summary.judgeObservations.responseModels)}; ` +
        `service tiers=${formatList(report.summary.observations.serviceTiers)}; ` +
        `tokens=${formatTokenStatus(report.summary.observations)}; ` +
        `cache-read=${report.summary.observations.cacheReadUsageComplete ? "complete" : "unavailable"}; ` +
        `cache-write=${report.summary.observations.cacheWriteUsageComplete ? "complete" : "unavailable"}; ` +
        `cacheHitRate=${report.summary.agentObservations.cacheHitRate === null ? "unavailable" : formatPercent(report.summary.agentObservations.cacheHitRate)} ` +
        `(спостереження, не гарантія кешу).`,
    );

    for (const result of report.results) {
      if (result.status === "passed") {
        continue;
      }

      console.log(`${report.configuration.id} ${result.status.toUpperCase()} ${result.id}`);

      for (const failure of result.failures) {
        console.log(`  ${failure}`);
      }

      if (result.error !== undefined) {
        console.log(`  ${result.error.name}: ${sanitizeErrorMessage(result.error.message)}`);
      }
    }

    if (!report.summary.cost.costComplete) {
      console.log(
        `${report.configuration.id} cost unavailable: ` +
          report.summary.cost.unavailableReasons.join(", "),
      );
    }
  }
}

function formatTokenStatus({ usageComplete, usage }: ModelObservationSummary): string {
  if (usageComplete) return "complete";
  const { inputTokens, outputTokens, totalTokens } = usage;
  return inputTokens !== null || outputTokens !== null || totalTokens !== null
    ? "partial"
    : "unavailable";
}

function formatPromptCacheKey(value: string | undefined): string {
  if (!value) {
    return "unavailable";
  }

  return createHash("sha256").update(value, "utf8").digest("hex");
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function formatMetric(value: number | null): number | "unavailable" {
  return value ?? "unavailable";
}

function formatList(values: ReadonlyArray<string>): string {
  return values.length === 0 ? "unavailable" : values.join(", ");
}
