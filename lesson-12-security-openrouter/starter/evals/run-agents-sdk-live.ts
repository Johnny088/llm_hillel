import { basename } from "node:path";
import { loadEnvironment, loadRepositoryEnvFile } from "../src/config/env.js";
import {
  createLesson09OpenRouterRuntime,
  REPORT_MODEL_SOURCE,
  type Lesson09OpenRouterRuntime,
} from "../src/runtime.js";
import { OpenAIResponsesModel } from "@openai/agents";
import { AgentsSdkReportService } from "../src/services/agents-sdk-report.js";
import type {
  ReportWorkflowResult,
  ReportWorkflowService,
} from "../src/services/report-workflow.js";

export const LIVE_CANONICAL_TOPIC = "AI у навчанні L09_CTX_PROOF";

export function sanitizeLiveErrorMessage(message: string): string {
  const [firstLine = ""] = message.split(/\r?\n/u, 1);

  return firstLine
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gi, "[REDACTED]")
    .replace(/OPENAI_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .replace(/OPENROUTER_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .replace(
      /\b(?:api[_-]?key|authorization|token|secret)\s*[:=]\s*["']?[^,\s}"']+/gi,
      "[REDACTED]",
    )
    .slice(0, 500);
}

export function formatLiveErrorMessage(error: unknown): string {
  let raw: string;
  if (error instanceof Error) {
    raw = error.message;
  } else if (typeof error === "string") {
    raw = error;
  } else if (error !== null && typeof error === "object") {
    const maybe = error as { message?: unknown };
    raw = typeof maybe.message === "string" ? maybe.message : "Live run failed";
  } else {
    raw = String(error);
  }
  const sanitized = sanitizeLiveErrorMessage(raw);
  return sanitized.length > 0 ? sanitized : "Live run failed";
}

export class LiveSyntheticReportWorkflow implements ReportWorkflowService {
  public callCount = 0;
  public readonly receivedTopics: string[] = [];

  public constructor(private readonly canonicalTopic: string = LIVE_CANONICAL_TOPIC) {}

  public async run(topic: string, _signal?: AbortSignal): Promise<ReportWorkflowResult> {
    this.callCount += 1;
    this.receivedTopics.push(topic);
    return {
      status: "completed",
      topic: this.canonicalTopic,
      text:
        "## Можливості\n\nТипізована оркестрація спрощує контроль [1]." +
        "\n\n## Ризики\n\nPermissions налаштовуються окремо [2]." +
        "\n\n## Джерела\n\n1. [SDK](https://example.com/sdk)" +
        "\n2. [Security](https://example.com/security)",
      sources: [
        { title: "SDK", url: "https://example.com/sdk" },
        { title: "Security", url: "https://example.com/security" },
      ],
      metrics: {
        researcherCallCount: 2,
        writerCallCount: 1,
        modelCallCount: 3,
        tokenUsage: {
          inputTokens: 40,
          outputTokens: 20,
          totalTokens: 60,
        },
        sourceCount: 2,
        durationMs: 5,
      },
    };
  }
}

export interface LiveModelCallRecord {
  role: string;
  requestedModel: string;
  resolvedModel: string;
  latencyMs: number;
  costUsd: number | null;
}

export async function runLiveScenario(): Promise<{
  passed: boolean;
  modelCalls: LiveModelCallRecord[];
}> {
  loadRepositoryEnvFile();
  const environment = loadEnvironment(process.env);
  const modelCalls: LiveModelCallRecord[] = [];

  let runtime: Lesson09OpenRouterRuntime | undefined;

  try {
    runtime = await createLesson09OpenRouterRuntime(environment);
    const modelName = runtime.agentsModelConfiguration.model;

    // Instrument OpenAI client responses.create to capture live call metadata
    const originalCreate = runtime.openai.responses.create.bind(runtime.openai.responses);
    (runtime.openai.responses as { create: typeof originalCreate }).create = (async (
      ...args: Parameters<typeof originalCreate>
    ) => {
      const startedAt = Date.now();
      const body = args[0] as { model?: string; instructions?: string };
      const requested = body.model ?? "unknown";
      const role =
        typeof body.instructions === "string" &&
        body.instructions.includes("Role: report specialist")
          ? "specialist"
          : "router";

      const response = (await originalCreate(...args)) as unknown as {
        model?: string;
        usage?: { cost?: number };
      };
      const latencyMs = Date.now() - startedAt;
      const resolvedModel = response.model ?? requested;
      const usage = response.usage ?? {};
      const costUsd = typeof usage.cost === "number" ? usage.cost : null;

      modelCalls.push({
        role,
        requestedModel: requested,
        resolvedModel,
        latencyMs,
        costUsd,
      });

      return response;
    }) as unknown as typeof originalCreate;

    const topic = LIVE_CANONICAL_TOPIC;
    const syntheticWorkflow = new LiveSyntheticReportWorkflow(topic);
    const liveService = new AgentsSdkReportService({
      reportWorkflow: syntheticWorkflow,
      model: new OpenAIResponsesModel(runtime.openai, modelName),
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    });

    const sessionId = `live-session-${Date.now()}`;
    console.log("=== Lesson 09 OpenRouter Agents SDK Live Scenario ===");
    console.log(`Model source: ${REPORT_MODEL_SOURCE}`);
    console.log(`Configured model: ${modelName}`);
    console.log(`Reasoning effort: ${environment.OPENROUTER_REASONING_EFFORT}`);
    console.log("Redacted OpenRouter request shape:");
    console.log(
      JSON.stringify(
        {
          endpoint: "/api/v1/responses",
          model: modelName,
          agents: {
            router: {
              model: modelName,
            },
            specialist: {
              model: modelName,
            },
          },
          requestSettings: {
            max_output_tokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
            provider: { require_parameters: true },
            reasoning: { effort: environment.OPENROUTER_REASONING_EFFORT },
            store: false,
          },
        },
        null,
        2,
      ),
    );

    const pending = await liveService.start(
      `Створити та опублікувати короткий звіт про ${topic}`,
      sessionId,
    );

    if (pending.status !== "approval_required") {
      throw new Error(`Очікувався status approval_required, отримано ${pending.status}.`);
    }

    const completed = await liveService.decide(pending.runId, true);

    if (completed.status !== "completed" || !completed.published) {
      throw new Error("Звіт не було опубліковано після схвалення.");
    }

    const followUp = await liveService.start(
      "КОНТЕКСТ: назвати тему попереднього звіту одним реченням, включно з маркером контексту дослівно",
      sessionId,
    );

    const resolvedModels = [...new Set(modelCalls.map((call) => call.resolvedModel))];
    const modelResolution = determineModelResolution(modelCalls, modelName);
    const providerCosts = modelCalls.map((call) => call.costUsd);
    const actualCostUsd = providerCosts.every((cost) => cost !== null)
      ? providerCosts.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)
      : null;

    const totalInputTokens = completed.metrics.inputTokens + followUp.metrics.inputTokens;
    const totalOutputTokens = completed.metrics.outputTokens + followUp.metrics.outputTokens;
    const totalTokens = totalInputTokens + totalOutputTokens;
    const totalLatencyMs = completed.metrics.durationMs + followUp.metrics.durationMs;

    const followUpOutput = followUp.status === "completed" ? followUp.finalOutput : "";
    const sanitizedFollowUpOutput = sanitizeOutput(followUpOutput);
    const sanitizedCompletedOutput = sanitizeOutput(
      completed.status === "completed" ? completed.finalOutput : "",
    );

    const checks: Array<{ id: string; passed: boolean; details: string }> = [
      {
        id: "pending-is-approval_required",
        passed: pending.status === "approval_required",
        details: `pending.status=${pending.status}`,
      },
      {
        id: "pending-lastAgent-specialist",
        passed: pending.lastAgent === "report_specialist",
        details: `pending.lastAgent=${pending.lastAgent}`,
      },
      {
        id: "pending-has-publish-approval",
        passed: pending.approvals.some((approval) => approval.toolName === "publish_report"),
        details: `approvals=${JSON.stringify(pending.approvals.map((a) => a.toolName))}`,
      },
      {
        id: "completed-published",
        passed: completed.status === "completed" && completed.published,
        details: `completed.status=${completed.status}, published=${(completed as { published?: boolean }).published}`,
      },
      {
        id: "workflow-called-once",
        passed: syntheticWorkflow.callCount === 1,
        details: `callCount=${syntheticWorkflow.callCount}`,
      },
      {
        id: "prepareReport-topic-related",
        passed:
          syntheticWorkflow.receivedTopics.length === 1 &&
          matchesLiveRequestedTopic(syntheticWorkflow.receivedTopics[0] ?? ""),
        details: `receivedTopics=${syntheticWorkflow.receivedTopics.length}, related=${matchesLiveRequestedTopic(syntheticWorkflow.receivedTopics[0] ?? "")}`,
      },
      {
        id: "followUp-is-completed",
        passed: followUp.status === "completed",
        details: `followUp.status=${followUp.status}`,
      },
      {
        id: "followUp-stays-on-router",
        passed: followUp.status === "completed" && followUp.lastAgent === "report_router",
        details: `followUp.lastAgent=${(followUp as { lastAgent?: string }).lastAgent}`,
      },
      {
        id: "followUp-contains-topic",
        passed: matchesSemanticTopic(followUpOutput),
        details: matchesSemanticTopic(followUpOutput) ? "contains topic" : "missing topic",
      },
      {
        id: "followUp-contains-marker",
        passed: followUpOutput.includes("L09_CTX_PROOF"),
        details: followUpOutput.includes("L09_CTX_PROOF")
          ? "contains L09_CTX_PROOF"
          : "missing L09_CTX_PROOF",
      },
      {
        id: "followUp-not-approval",
        passed: followUp.status !== "approval_required",
        details: `followUp.status=${followUp.status}`,
      },
      {
        id: "modelCalls-count",
        passed: modelCalls.length >= 2,
        details: `modelCalls.length=${modelCalls.length}`,
      },
      {
        id: "modelCalls-cumulative-metrics-match",
        passed:
          completed.status === "completed" &&
          followUp.status === "completed" &&
          completed.metrics.modelCallCount + followUp.metrics.modelCallCount === modelCalls.length,
        details: `completed.modelCallCount=${(completed as { metrics?: { modelCallCount: number } }).metrics?.modelCallCount}, followUp.modelCallCount=${(followUp as { metrics?: { modelCallCount: number } }).metrics?.modelCallCount}, modelCalls.length=${modelCalls.length}`,
      },
      {
        id: "one-configured-model",
        passed:
          modelCalls.length > 0 && modelCalls.every((call) => call.requestedModel === modelName),
        details: `configuredModel=${modelName}, requestedModels=${JSON.stringify(modelCalls.map((call) => call.requestedModel))}`,
      },
    ];

    const semanticSuccess = checks.every((check) => check.passed);

    console.log(`Actual resolved model(s): ${JSON.stringify(resolvedModels)}`);
    console.log(`Model resolution: ${modelResolution}`);
    console.log(`Follow-up status: ${followUp.status}`);
    console.log(
      `Follow-up lastAgent: ${followUp.status === "completed" ? (followUp as { lastAgent: string }).lastAgent : "n/a"}`,
    );
    console.log(`Sanitized follow-up output (truncated): ${sanitizedFollowUpOutput.slice(0, 400)}`);
    console.log(
      `Sanitized completed output (truncated): ${sanitizedCompletedOutput.slice(0, 400)}`,
    );
    console.log(`Call roles: ${JSON.stringify(modelCalls.map((call) => call.role))}`);
    console.log(
      `Requested models: ${JSON.stringify(modelCalls.map((call) => call.requestedModel))}`,
    );
    console.log(`Resolved models: ${JSON.stringify(modelCalls.map((call) => call.resolvedModel))}`);
    console.log("Clause-by-clause checks:");
    for (const check of checks) {
      console.log(`  ${check.passed ? "PASS" : "FAIL"} ${check.id} — ${check.details}`);
    }
    console.log(
      `Tokens: input=${totalInputTokens}, output=${totalOutputTokens}, total=${totalTokens}`,
    );
    console.log(
      `Latency: total=${totalLatencyMs}ms, modelCalls=${JSON.stringify(
        modelCalls.map((call) => call.latencyMs),
      )}ms; TTFT=unavailable (non-streaming)`,
    );
    console.log(`Actual provider-reported cost USD: ${actualCostUsd ?? "unavailable"}`);
    console.log(`${semanticSuccess ? "PASS" : "FAIL"} Lesson 09 OpenRouter live Agents SDK`);

    return {
      passed: semanticSuccess,
      modelCalls,
    };
  } finally {
    await runtime?.close();
  }
}

export function matchesSemanticTopic(output: string): boolean {
  const normalized = output.toLowerCase();
  if (normalized.includes("ai у навчанні")) {
    return true;
  }
  const hasShtuchnyiStem = normalized.includes("штучн");
  const hasIntelektStem = normalized.includes("інтелект");
  const hasNavchanniaStem = normalized.includes("навчан");
  return hasShtuchnyiStem && hasIntelektStem && hasNavchanniaStem;
}

export function matchesLiveRequestedTopic(topic: string): boolean {
  return topic.includes("L09_CTX_PROOF") || matchesSemanticTopic(topic);
}

function sanitizeOutput(text: string): string {
  return text
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gi, "[REDACTED]")
    .replace(/OPENAI_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .replace(/OPENROUTER_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .slice(0, 800);
}

function determineModelResolution(
  calls: ReadonlyArray<LiveModelCallRecord>,
  configuredModel: string,
): "SINGLE_CONFIGURED_MODEL" | "DIFFERENT_OR_UNKNOWN" {
  return calls.length > 0 && calls.every((call) => call.requestedModel === configuredModel)
    ? "SINGLE_CONFIGURED_MODEL"
    : "DIFFERENT_OR_UNKNOWN";
}

if (process.argv[1] && basename(process.argv[1]) === "run-agents-sdk-live.ts") {
  try {
    const { passed } = await runLiveScenario();
    if (!passed) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(formatLiveErrorMessage(error));
    process.exitCode = 1;
  }
}
