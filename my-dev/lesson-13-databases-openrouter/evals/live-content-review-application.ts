import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Express } from "express";
import type OpenAI from "openai";
import type { Environment } from "../src/config/env.js";
import { DEFAULT_OPENROUTER_MODEL } from "../src/config/openrouter.js";
import { createApp as defaultCreateApp } from "../src/app.js";
import type { Lesson10OpenRouterRuntime } from "../src/runtime.js";
import {
  containsRequiredDiscount,
  type ContentReviewStateValue,
} from "../src/services/content-review-graph.js";

export const LIVE_CANONICAL_TOPIC =
  "L10_CTX_PROOF: нова колекція одягу зі знижкою для короткого рекламного тексту";
export const LIVE_SAFE_CONTEXT_MARKER = "L10_CTX_PROOF";
export const LIVE_MAX_ATTEMPTS = 2;
export const LIVE_HTTP_TIMEOUT_MS = 30_000;

export interface LiveModelUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export interface LiveModelCallRecord {
  requestedModel: string;
  resolvedModel: string | null;
  usage: LiveModelUsage | null;
  latencyMs: number;
  costUsd: number | null;
  error: string | null;
}

export interface LiveCheck {
  id: string;
  passed: boolean;
  details: string;
}

export interface LiveEvaluationResult {
  passed: boolean;
  provider: "OpenRouter";
  outputOrigin: "live-provider-response" | "none";
  output: string;
  model: {
    requested: string | null;
    resolved: string[];
    reasoningEffort: string;
  };
  summary: {
    initialHttpStatus: number | null;
    finalHttpStatus: number | null;
    workflowStatus: string | null;
    outcome: string | null;
    attempts: number | null;
    hasDiscount: boolean | null;
    topicRelated: boolean;
    modelCallCount: number;
    usage: LiveModelUsage | null;
    latencyMs: number;
    costUsd: number | null;
  };
  modelCalls: LiveModelCallRecord[];
  checks: LiveCheck[];
  error: string | null;
}

export interface LiveHttpResponse {
  status: number;
  json(): Promise<unknown>;
}

export type LiveHttpRequest = (url: string, init?: RequestInit) => Promise<LiveHttpResponse>;

export interface OwnedLiveServer {
  baseUrl: string;
  close(): Promise<void>;
}

export type LiveRuntime = Pick<Lesson10OpenRouterRuntime, "openai" | "dependencies" | "close">;

export interface LiveApplicationEvalOptions {
  environment: Environment;
  runtime: LiveRuntime;
  appFactory?: (dependencies: LiveRuntime["dependencies"]) => Express;
  serverFactory?: (app: Express) => Promise<OwnedLiveServer>;
  request?: LiveHttpRequest;
  now?: () => number;
  topic?: string;
  approvalDecision?: boolean;
}

export interface LiveScenarioOverrides extends Omit<
  LiveApplicationEvalOptions,
  "environment" | "runtime"
> {
  environment?: Environment;
  createRuntime?: (environment: Environment) => Promise<LiveRuntime>;
}

interface WorkflowPayload {
  status: string | null;
  threadId: string | null;
  state: Partial<ContentReviewStateValue> | null;
}

interface InstrumentationHandle {
  restore(): void;
}

export async function runLiveApplicationEval(
  options: LiveApplicationEvalOptions,
): Promise<LiveEvaluationResult> {
  const now = options.now ?? (() => Date.now());
  const request = options.request ?? defaultRequest;
  const appFactory = options.appFactory ?? defaultCreateApp;
  const serverFactory = options.serverFactory ?? listenOnEphemeralPort;
  const topic = options.topic ?? LIVE_CANONICAL_TOPIC;
  const approvalDecision = options.approvalDecision ?? true;
  const modelCalls: LiveModelCallRecord[] = [];
  const checks: LiveCheck[] = [];
  const startedAt = now();

  let server: OwnedLiveServer | undefined;
  let instrumentation: InstrumentationHandle | undefined;
  let initialHttpStatus: number | null = null;
  let finalHttpStatus: number | null = null;
  let initialBody: WorkflowPayload = emptyWorkflowPayload();
  let finalBody: WorkflowPayload = emptyWorkflowPayload();
  let workflowRequestError: string | null = null;
  let cleanupError: string | null = null;
  let serverClosed = false;

  try {
    instrumentation = instrumentResponsesCreate(options.runtime.openai, modelCalls, now);
    const app = appFactory(options.runtime.dependencies);
    server = await serverFactory(app);

    const healthResponse = await request(`${server.baseUrl}/health`);
    const healthBody = await readJson(healthResponse);
    checks.push({
      id: "health-http-200",
      passed: healthResponse.status === 200,
      details: `HTTP ${healthResponse.status}`,
    });
    checks.push({
      id: "health-status-ok",
      passed: isRecord(healthBody) && healthBody.status === "ok",
      details: `status=${isRecord(healthBody) ? String(healthBody.status ?? "відсутній") : "невалідний JSON"}`,
    });
    checks.push({
      id: "health-no-model-call",
      passed: modelCalls.length === 0,
      details: `callsAfterHealth=${modelCalls.length}`,
    });

    const callsBeforeInvalidInput = modelCalls.length;
    const invalidResponse = await request(`${server.baseUrl}/api/workflows/content-review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: "", maxAttempts: 0 }),
    });
    await readJson(invalidResponse);
    checks.push({
      id: "invalid-input-http-400",
      passed: invalidResponse.status === 400,
      details: `HTTP ${invalidResponse.status}`,
    });
    checks.push({
      id: "invalid-input-no-model-call",
      passed: modelCalls.length === callsBeforeInvalidInput,
      details: `callsBefore=${callsBeforeInvalidInput}, callsAfter=${modelCalls.length}`,
    });

    const threadId = `lesson10-live-${Date.now()}`;
    const startResponse = await request(`${server.baseUrl}/api/workflows/content-review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic, maxAttempts: LIVE_MAX_ATTEMPTS, threadId }),
    });
    initialHttpStatus = startResponse.status;
    initialBody = parseWorkflowPayload(await readJson(startResponse));
    finalHttpStatus = initialHttpStatus;
    finalBody = initialBody;

    if (initialBody.status === "approval_required") {
      const resumeThreadId = initialBody.threadId ?? threadId;
      const decisionResponse = await request(
        `${server.baseUrl}/api/workflows/content-review/${encodeURIComponent(resumeThreadId)}/decision`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ shouldRetry: approvalDecision }),
        },
      );
      finalHttpStatus = decisionResponse.status;
      finalBody = parseWorkflowPayload(await readJson(decisionResponse));
    }
  } catch (error: unknown) {
    workflowRequestError = formatLiveErrorMessage(error);
  } finally {
    instrumentation?.restore();
    if (server !== undefined) {
      try {
        await server.close();
        serverClosed = true;
      } catch (error: unknown) {
        cleanupError = formatLiveErrorMessage(error);
      }
    }
  }

  const state = finalBody.state;
  const draft = typeof state?.draft === "string" ? state.draft : "";
  const output = sanitizeLiveOutput(draft);
  const topicRelated = matchesTopic(draft);
  const usage = sumUsage(modelCalls);
  const actualCostUsd = sumCost(modelCalls);
  const totalLatencyMs = Math.max(0, now() - startedAt);
  const requestedModel = options.environment.OPENROUTER_MODEL ?? DEFAULT_OPENROUTER_MODEL;
  const resolvedModels = [
    ...new Set(
      modelCalls.flatMap((call) => (call.resolvedModel === null ? [] : [call.resolvedModel])),
    ),
  ];

  checks.push({
    id: "workflow-start-http-200-or-202",
    passed: initialHttpStatus === 200 || initialHttpStatus === 202,
    details: `HTTP ${initialHttpStatus ?? "недоступний"}`,
  });
  checks.push({
    id: "workflow-final-http-200",
    passed: finalHttpStatus === 200,
    details: `HTTP ${finalHttpStatus ?? "недоступний"}`,
  });
  checks.push({
    id: "workflow-status-completed",
    passed: finalBody.status === "completed",
    details: `status=${finalBody.status ?? "недоступний"}`,
  });
  checks.push({
    id: "workflow-outcome-approved",
    passed: state?.outcome === "approved",
    details: `outcome=${String(state?.outcome ?? "недоступний")}`,
  });
  checks.push({
    id: "workflow-has-discount",
    passed: state?.hasDiscount === true && containsRequiredDiscount(draft),
    details: `hasDiscount=${String(state?.hasDiscount ?? "недоступний")}, draftContainsDiscount=${containsRequiredDiscount(draft)}`,
  });
  checks.push({
    id: "workflow-topic-related-or-safe-marker",
    passed: topicRelated,
    details: topicRelated
      ? "provider output містить тему або безпечний context marker"
      : "сигнал теми відсутній",
  });
  checks.push({
    id: "paid-model-call-observed",
    passed:
      modelCalls.length > 0 &&
      modelCalls.every(
        (call) =>
          call.resolvedModel !== null && !isFreeModel(call.resolvedModel) && call.error === null,
      ),
    details: `modelCalls=${modelCalls.length}, resolved=${JSON.stringify(resolvedModels)}`,
  });
  checks.push({
    id: "model-call-bound-two-attempts",
    passed: modelCalls.length >= 1 && modelCalls.length <= LIVE_MAX_ATTEMPTS,
    details: `modelCalls=${modelCalls.length}, maxAttempts=${LIVE_MAX_ATTEMPTS}`,
  });
  checks.push({
    id: "workflow-attempts-match-model-calls",
    passed: state?.attempts === modelCalls.length,
    details: `attempts=${String(state?.attempts ?? "недоступні")}, modelCalls=${modelCalls.length}`,
  });
  checks.push({
    id: "requested-model-matches-runtime",
    passed:
      modelCalls.length > 0 && modelCalls.every((call) => call.requestedModel === requestedModel),
    details: `configured=${requestedModel}, requested=${JSON.stringify(modelCalls.map((call) => call.requestedModel))}`,
  });
  checks.push({
    id: "provider-metrics-positive-when-present",
    passed: modelCalls.every(hasPositiveProvidedMetrics),
    details: modelCalls.every(hasPositiveProvidedMetrics)
      ? "затримка та надані token metrics позитивні"
      : "надана provider metric не є позитивною",
  });
  checks.push({
    id: "safe-output-origin",
    passed: output.length > 0 && !containsSensitiveToken(output),
    details:
      draft === ""
        ? "provider output недоступний"
        : "санітизований provider output безпечний для друку",
  });
  checks.push({
    id: "owned-resources-closed",
    passed: server !== undefined && serverClosed && cleanupError === null,
    details:
      server === undefined
        ? "server не було запущено"
        : serverClosed
          ? "server закрито"
          : "server не закрито",
  });

  if (workflowRequestError !== null) {
    checks.push({
      id: "live-http-execution",
      passed: false,
      details: workflowRequestError,
    });
  }
  if (cleanupError !== null) {
    checks.push({
      id: "cleanup-error",
      passed: false,
      details: cleanupError,
    });
  }

  const passed = checks.every((check) => check.passed);

  return {
    passed,
    provider: "OpenRouter",
    outputOrigin: output === "" ? "none" : "live-provider-response",
    output,
    model: {
      requested: requestedModel,
      resolved: resolvedModels,
      reasoningEffort: options.environment.OPENROUTER_REASONING_EFFORT,
    },
    summary: {
      initialHttpStatus,
      finalHttpStatus,
      workflowStatus: finalBody.status,
      outcome: typeof state?.outcome === "string" ? state.outcome : null,
      attempts: typeof state?.attempts === "number" ? state.attempts : null,
      hasDiscount: typeof state?.hasDiscount === "boolean" ? state.hasDiscount : null,
      topicRelated,
      modelCallCount: modelCalls.length,
      usage,
      latencyMs: totalLatencyMs,
      costUsd: actualCostUsd,
    },
    modelCalls,
    checks,
    error: workflowRequestError ?? cleanupError,
  };
}

export async function listenOnEphemeralPort(app: Express): Promise<OwnedLiveServer> {
  const server = app.listen(0, "127.0.0.1");
  let listening = false;

  try {
    await waitForServerListening(server);
    listening = true;
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Ephemeral HTTP server не повернув TCP-адресу.");
    }

    const info = address as AddressInfo;
    return {
      baseUrl: `http://127.0.0.1:${info.port}`,
      close: () => closeHttpServer(server),
    };
  } catch (error: unknown) {
    await closeHttpServer(server, listening);
    throw error;
  }
}

async function waitForServerListening(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onListening = (): void => {
      cleanup();
      resolve();
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const cleanup = (): void => {
      server.off("listening", onListening);
      server.off("error", onError);
    };

    server.once("listening", onListening);
    server.once("error", onError);
  });
}

export function sanitizeLiveOutput(text: string): string {
  return text
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gi, "[REDACTED]")
    .replace(/OPENAI_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .replace(/OPENROUTER_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .slice(0, 1_200);
}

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
  } else if (isRecord(error) && typeof error.message === "string") {
    raw = error.message;
  } else {
    raw = String(error);
  }

  const sanitized = sanitizeLiveErrorMessage(raw);
  return sanitized.length > 0 ? sanitized : "Live запуск не вдався";
}

function instrumentResponsesCreate(
  openai: OpenAI,
  modelCalls: LiveModelCallRecord[],
  now: () => number,
): InstrumentationHandle {
  const responses = openai.responses as OpenAI["responses"] & {
    create: OpenAI["responses"]["create"];
  };
  const originalCreate = responses.create.bind(responses);
  let restored = false;

  responses.create = (async (...args: Parameters<typeof originalCreate>) => {
    const startedAt = now();
    const requestBody = args[0] as { model?: unknown };
    const requestedModel =
      typeof requestBody.model === "string" && requestBody.model.trim() !== ""
        ? requestBody.model
        : "unknown";

    try {
      const response = await originalCreate(...args);
      modelCalls.push({
        requestedModel,
        resolvedModel: readString((response as { model?: unknown }).model),
        usage: readUsage((response as { usage?: unknown }).usage),
        latencyMs: Math.max(0, now() - startedAt),
        costUsd: readCost(response),
        error: null,
      });
      return response;
    } catch (error: unknown) {
      modelCalls.push({
        requestedModel,
        resolvedModel: null,
        usage: null,
        latencyMs: Math.max(0, now() - startedAt),
        costUsd: null,
        error: formatLiveErrorMessage(error),
      });
      throw error;
    }
  }) as OpenAI["responses"]["create"];

  return {
    restore: () => {
      if (!restored) {
        responses.create = originalCreate;
        restored = true;
      }
    },
  };
}

function parseWorkflowPayload(value: unknown): WorkflowPayload {
  if (!isRecord(value)) {
    return emptyWorkflowPayload();
  }

  const rawState = isRecord(value.state) ? value.state : null;
  return {
    status: readString(value.status),
    threadId: readString(value.threadId),
    state: rawState as Partial<ContentReviewStateValue> | null,
  };
}

function emptyWorkflowPayload(): WorkflowPayload {
  return { status: null, threadId: null, state: null };
}

function matchesTopic(output: string): boolean {
  const normalized = output.toLocaleLowerCase("uk-UA");
  return (
    normalized.includes(LIVE_SAFE_CONTEXT_MARKER.toLocaleLowerCase("uk-UA")) ||
    (normalized.includes("колекц") && normalized.includes("одяг"))
  );
}

function isFreeModel(model: string): boolean {
  return /(?:^|[/:])free(?:$|[-:])/iu.test(model) || /openrouter\/free/iu.test(model);
}

function hasPositiveProvidedMetrics(call: LiveModelCallRecord): boolean {
  if (call.latencyMs < 0) {
    return false;
  }

  if (call.usage === null) {
    return true;
  }

  const provided = [call.usage.inputTokens, call.usage.outputTokens, call.usage.totalTokens].filter(
    (value): value is number => value !== null,
  );
  if (provided.some((value) => value < 0)) {
    return false;
  }

  return (
    provided.length === 0 ||
    (call.usage.outputTokens !== null && call.usage.outputTokens > 0) ||
    (call.usage.totalTokens !== null && call.usage.totalTokens > 0)
  );
}

function sumUsage(calls: ReadonlyArray<LiveModelCallRecord>): LiveModelUsage | null {
  if (calls.length === 0 || calls.some((call) => call.usage === null)) {
    return null;
  }

  const usages = calls.map((call) => call.usage as LiveModelUsage);

  return {
    inputTokens: sumNullable(usages.map((usage) => usage.inputTokens)),
    outputTokens: sumNullable(usages.map((usage) => usage.outputTokens)),
    totalTokens: sumNullable(usages.map((usage) => usage.totalTokens)),
  };
}

function sumNullable(values: ReadonlyArray<number | null>): number | null {
  return values.every((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
}

function sumCost(calls: ReadonlyArray<LiveModelCallRecord>): number | null {
  const costs = calls.map((call) => call.costUsd);
  return costs.length > 0 && costs.every((cost) => cost !== null)
    ? costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)
    : null;
}

function readUsage(value: unknown): LiveModelUsage | null {
  if (!isRecord(value)) {
    return null;
  }

  const inputTokens = readNumber(value.input_tokens) ?? readNumber(value.prompt_tokens);
  const outputTokens = readNumber(value.output_tokens) ?? readNumber(value.completion_tokens);
  const totalTokens = readNumber(value.total_tokens);
  return inputTokens === null && outputTokens === null && totalTokens === null
    ? null
    : { inputTokens, outputTokens, totalTokens };
}

function readCost(value: unknown): number | null {
  if (!isRecord(value)) {
    return null;
  }

  const usage = isRecord(value.usage) ? value.usage : null;
  return (
    readNumber(usage?.cost) ??
    readNumber(usage?.cost_usd) ??
    readNumber(usage?.provider_cost_usd) ??
    readNumber(value.cost) ??
    readNumber(value.cost_usd) ??
    readNumber(value.provider_cost_usd)
  );
}

function readJson(response: LiveHttpResponse): Promise<unknown> {
  return response.json().catch(() => undefined);
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function defaultRequest(url: string, init?: RequestInit): Promise<LiveHttpResponse> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), LIVE_HTTP_TIMEOUT_MS);
  const callerSignal = init?.signal;
  const abortFromCaller = (): void => controller.abort();
  callerSignal?.addEventListener("abort", abortFromCaller, { once: true });

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
    callerSignal?.removeEventListener("abort", abortFromCaller);
  }
}

function containsSensitiveToken(text: string): boolean {
  return (
    /\bsk-[A-Za-z0-9_-]{8,}\b/iu.test(text) ||
    /(?:OPENAI|OPENROUTER)_API_KEY\s*=/iu.test(text) ||
    /\b(?:api[_-]?key|authorization|token|secret)\s*[:=]/iu.test(text)
  );
}

async function closeHttpServer(server: Server, listening = server.listening): Promise<void> {
  server.closeAllConnections();
  if (!listening && !server.listening) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error && (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}
