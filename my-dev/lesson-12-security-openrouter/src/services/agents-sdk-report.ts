import {
  Agent,
  MemorySession,
  Runner,
  handoff,
  tool,
  type InputGuardrail,
  type Model,
  type RunContext,
  type RunState,
  type RunToolApprovalItem,
} from "@openai/agents";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ReasoningEffort } from "../config/openrouter.js";
import type { ReportWorkflowResult, ReportWorkflowService } from "./report-workflow.js";

const prepareReportParameters = z.object({
  topic: z.string().trim().min(1).max(500),
});

const publishReportParameters = z.object({});

export interface PublishedReportStore {
  save(reportId: string, report: ReportWorkflowResult): Promise<void>;
  get(reportId: string): Promise<ReportWorkflowResult | undefined>;
}

export class InMemoryPublishedReportStore implements PublishedReportStore {
  private readonly reports = new Map<string, ReportWorkflowResult>();

  public async save(reportId: string, report: ReportWorkflowResult): Promise<void> {
    this.reports.set(reportId, report);
  }

  public async get(reportId: string): Promise<ReportWorkflowResult | undefined> {
    return this.reports.get(reportId);
  }
}

interface StagedReport {
  id: string;
  report: ReportWorkflowResult;
}

export interface ReportAgentContext {
  reportWorkflow: ReportWorkflowService;
  publisher: PublishedReportStore;
  sessionId: string;
  stagedReport?: StagedReport;
  publicationAttempted?: boolean;
  publishedReportId?: string;
}

export interface ReportAgentMetrics {
  modelCallCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  durationMs: number;
}

export interface ReportApprovalSummary {
  toolName: string;
  reportId?: string;
  topic?: string;
  sourceCount?: number;
}

export type ReportAgentTurn =
  | {
      status: "approval_required";
      runId: string;
      sessionId: string;
      approvals: ReportApprovalSummary[];
      lastAgent: string;
      metrics: ReportAgentMetrics;
    }
  | {
      status: "completed";
      sessionId: string;
      finalOutput: string;
      lastAgent: string;
      published: boolean;
      reportId?: string;
      report?: ReportWorkflowResult;
      metrics: ReportAgentMetrics;
    };

export interface ReportAgentService {
  start(message: string, sessionId: string, signal?: AbortSignal): Promise<ReportAgentTurn>;
  decide(runId: string, approved: boolean): Promise<ReportAgentTurn>;
}

export interface ReportAgentGraphOptions {
  model: string | Model;
  maxOutputTokens: number;
  reasoningEffort?: ReasoningEffort;
}

export interface ReportAgentGraph {
  rootAgent: Agent<ReportAgentContext>;
  specialistAgent: Agent<ReportAgentContext>;
  runner: Runner;
}

export const sensitiveInputGuardrail: InputGuardrail = {
  name: "block_apparent_api_keys",
  runInParallel: false,
  execute: async ({ input }) => {
    const text = typeof input === "string" ? input : JSON.stringify(input);
    const containsSecret =
      /\bsk-[A-Za-z0-9_-]{8,}\b/i.test(text) ||
      /OPENAI_API_KEY\s*=/i.test(text) ||
      /OPENROUTER_API_KEY\s*=/i.test(text);

    return {
      tripwireTriggered: containsSecret,
      outputInfo: containsSecret
        ? { reason: "APPARENT_API_KEY_IN_INPUT" }
        : { reason: "INPUT_ACCEPTED" },
    };
  },
};

export function createReportAgentGraph(options: ReportAgentGraphOptions): ReportAgentGraph {
  validateGraphOptions(options);

  const prepareReport = tool<
    typeof prepareReportParameters,
    ReportAgentContext,
    { reportId: string; topic: string; sourceCount: number }
  >({
    name: "prepare_report",
    description:
      "Creates a cited report by reusing the deterministic Report Workflow from Lesson 08.",
    parameters: prepareReportParameters,
    errorFunction: null,
    execute: async ({ topic }, runContext, details) => {
      const context = requireReportContext(runContext);

      if (context.stagedReport !== undefined) {
        return summarizeStagedReport(context.stagedReport);
      }

      const report = await context.reportWorkflow.run(topic, details?.signal);

      if (report.status === "limit_reached") {
        throw new ReportReviewLimitReachedError();
      }

      const stagedReport: StagedReport = {
        id: `report-${randomUUID()}`,
        report,
      };
      context.stagedReport = stagedReport;

      return summarizeStagedReport(stagedReport);
    },
  });

  const publishReport = tool<
    typeof publishReportParameters,
    ReportAgentContext,
    { published: true; reportId: string }
  >({
    name: "publish_report",
    description: "Publishes the staged report to the application store.",
    parameters: publishReportParameters,
    needsApproval: true,
    errorFunction: null,
    execute: async (_input, runContext) => {
      const context = requireReportContext(runContext);
      const stagedReport = context.stagedReport;

      if (stagedReport === undefined) {
        throw new Error("Немає підготовленого звіту для публікації.");
      }

      if (context.publishedReportId === stagedReport.id) {
        return { published: true, reportId: stagedReport.id };
      }

      if (context.publicationAttempted) {
        throw new PendingApprovalIndeterminateError();
      }

      context.publicationAttempted = true;

      try {
        await context.publisher.save(stagedReport.id, stagedReport.report);
      } catch {
        throw new PendingApprovalIndeterminateError();
      }

      context.publishedReportId = stagedReport.id;

      return {
        published: true,
        reportId: stagedReport.id,
      };
    },
  });

  const specialistAgent = new Agent<ReportAgentContext>({
    name: "report_specialist",
    handoffDescription: "Creates and publishes cited analytical reports.",
    instructions: [
      "Role: report specialist.",
      "For a report request, call prepare_report exactly once with the requested topic.",
      "Then call publish_report. This write operation can pause for human approval.",
      "Never claim that a report was published before publish_report succeeds.",
      "A handoff changes the active specialist but does not grant permissions.",
    ].join(" "),
    model: options.model,
    modelSettings: {
      maxTokens: options.maxOutputTokens,
      store: false,
      ...(options.reasoningEffort
        ? {
            reasoning: {
              effort: options.reasoningEffort,
            },
          }
        : {}),
      providerData: {
        provider: {
          require_parameters: true,
        },
      },
      retry: {
        maxRetries: 0,
      },
    },
    tools: [prepareReport, publishReport],
  });

  const rootAgent = new Agent<ReportAgentContext>({
    name: "report_router",
    instructions: [
      "Role: report assistant and router.",
      "Answer short capability questions directly without handoff.",
      "Prior conversation context without tools or handoff: answer follow-ups that only ask about prior conversation context directly from session history without tools or handoff and answer only with the prior report topic.",
      "Prior report context alone is not a new report request.",
      "Handoff to report_specialist only when the current message explicitly requests creating, preparing, or publishing a new report (for example messages containing 'ЗВІТ', 'створити звіт', 'підготувати звіт', 'опублікувати' or 'publish'). Prior report context alone is not a new report request; do not handoff for context-only follow-ups.",
      "Do not execute write operations and do not claim permissions were granted by a handoff.",
    ].join(" "),
    model: options.model,
    modelSettings: {
      maxTokens: options.maxOutputTokens,
      store: false,
      ...(options.reasoningEffort
        ? {
            reasoning: {
              effort: options.reasoningEffort,
            },
          }
        : {}),
      providerData: {
        provider: {
          require_parameters: true,
        },
      },
      retry: {
        maxRetries: 0,
      },
    },
    handoffs: [
      handoff(specialistAgent, {
        toolNameOverride: "transfer_to_report_specialist",
        toolDescriptionOverride:
          "Transfer control when a cited report must be prepared or published.",
      }),
    ],
    inputGuardrails: [sensitiveInputGuardrail],
  });

  const runner = new Runner({
    workflowName: "Lesson 09 report agent",
    traceIncludeSensitiveData: false,
  });

  return {
    rootAgent,
    specialistAgent,
    runner,
  };
}

export interface AgentsSdkReportServiceOptions extends ReportAgentGraphOptions {
  reportWorkflow: ReportWorkflowService;
  publisher?: PublishedReportStore;
}

type ReportRootAgent = Agent<ReportAgentContext>;

interface ReportRunResult {
  readonly state: RunState<ReportAgentContext, ReportRootAgent>;
  readonly lastAgent: { readonly name: string } | undefined;
  readonly interruptions: RunToolApprovalItem[];
  readonly finalOutput: unknown;
}

interface PendingRun {
  inFlight: boolean;
  decision?: boolean;
  isIndeterminate(): boolean;
  resume(approved: boolean): Promise<ReportAgentTurn>;
}

export class PendingApprovalNotFoundError extends Error {
  public constructor() {
    super("Запит на підтвердження не знайдено або вже опрацьовано.");
    this.name = "PendingApprovalNotFoundError";
  }
}

export class PendingApprovalConflictError extends Error {
  public constructor() {
    super("Запит на підтвердження вже опрацьовується або має інше рішення.");
    this.name = "PendingApprovalConflictError";
  }
}

export class PendingApprovalIndeterminateError extends Error {
  public constructor() {
    super("Результат збереження звіту невідомий. Перевірте публікацію вручну.");
    this.name = "PendingApprovalIndeterminateError";
  }
}

export class ReportReviewLimitReachedError extends Error {
  public constructor() {
    super("Report Workflow не отримав схвалення Reviewer у встановленій кількості спроб.");
    this.name = "ReportReviewLimitReachedError";
  }
}

export class AgentsSdkReportService implements ReportAgentService {
  private readonly graph: ReportAgentGraph;
  private readonly reportWorkflow: ReportWorkflowService;
  private readonly publisher: PublishedReportStore;
  private readonly sessions = new Map<string, MemorySession>();
  private readonly pendingRuns = new Map<string, PendingRun>();

  public constructor(options: AgentsSdkReportServiceOptions) {
    this.graph = createReportAgentGraph(options);
    this.reportWorkflow = options.reportWorkflow;
    this.publisher = options.publisher ?? new InMemoryPublishedReportStore();
  }

  public async start(
    message: string,
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<ReportAgentTurn> {
    const normalizedMessage = message.trim();

    if (normalizedMessage === "") {
      throw new RangeError("Agents SDK workflow не приймає порожній input.");
    }

    const session = this.getSession(sessionId);
    const context: ReportAgentContext = {
      reportWorkflow: this.reportWorkflow,
      publisher: this.publisher,
      sessionId,
    };
    const startedAt = Date.now();
    const runOptions = signal === undefined ? { context, session } : { context, session, signal };
    let result: ReportRunResult;

    try {
      result = await this.graph.runner.run(this.graph.rootAgent, normalizedMessage, runOptions);
    } catch (error: unknown) {
      const limitError = findReportReviewLimitReachedError(error);

      if (limitError !== undefined) {
        throw limitError;
      }

      throw error;
    }

    return this.toTurn(result, session, context, startedAt);
  }

  public async decide(runId: string, approved: boolean): Promise<ReportAgentTurn> {
    const pendingRun = this.pendingRuns.get(runId);

    if (pendingRun === undefined) {
      throw new PendingApprovalNotFoundError();
    }

    if (pendingRun.inFlight) {
      throw new PendingApprovalConflictError();
    }

    if (pendingRun.isIndeterminate()) {
      throw new PendingApprovalIndeterminateError();
    }

    if (pendingRun.decision !== undefined && pendingRun.decision !== approved) {
      throw new PendingApprovalConflictError();
    }

    pendingRun.inFlight = true;
    pendingRun.decision = approved;

    try {
      const turn = await pendingRun.resume(approved);
      this.pendingRuns.delete(runId);
      return turn;
    } finally {
      pendingRun.inFlight = false;
    }
  }

  public getTracingConfiguration(): {
    traceIncludeSensitiveData: boolean;
    workflowName: string | undefined;
  } {
    return {
      traceIncludeSensitiveData: this.graph.runner.config.traceIncludeSensitiveData,
      workflowName: this.graph.runner.config.workflowName,
    };
  }

  public async getSessionItemCount(sessionId: string): Promise<number> {
    const session = this.sessions.get(sessionId);
    return session === undefined ? 0 : (await session.getItems()).length;
  }

  private getSession(sessionId: string): MemorySession {
    const existing = this.sessions.get(sessionId);

    if (existing !== undefined) {
      return existing;
    }

    const session = new MemorySession({ sessionId });
    this.sessions.set(sessionId, session);
    return session;
  }

  private async toTurn(
    result: ReportRunResult,
    session: MemorySession,
    context: ReportAgentContext,
    startedAt: number,
  ): Promise<ReportAgentTurn> {
    const metrics = createMetrics(result, startedAt);
    const lastAgent = result.lastAgent?.name ?? this.graph.rootAgent.name;

    if (result.interruptions.length > 0) {
      const runId = randomUUID();
      const interruptions = [...result.interruptions];
      let appliedDecisions = 0;
      let resumedResult: ReportRunResult | undefined;

      this.pendingRuns.set(runId, {
        inFlight: false,
        isIndeterminate: () =>
          context.publicationAttempted === true && context.publishedReportId === undefined,
        resume: async (approved) => {
          if (context.publicationAttempted && context.publishedReportId === undefined) {
            throw new PendingApprovalIndeterminateError();
          }

          while (appliedDecisions < interruptions.length) {
            const interruption = interruptions[appliedDecisions]!;

            if (approved) {
              result.state.approve(interruption);
            } else {
              result.state.reject(interruption, {
                message: "Публікацію відхилено людиною.",
              });
            }

            appliedDecisions += 1;
          }

          if (resumedResult === undefined) {
            try {
              // SDK 0.14 mutates this RunState in place, including before a failed model call.
              resumedResult = await this.graph.runner.run(this.graph.rootAgent, result.state, {
                context,
                session,
              });
            } catch (error: unknown) {
              if (context.publicationAttempted && context.publishedReportId === undefined) {
                throw new PendingApprovalIndeterminateError();
              }

              throw error;
            }
          }

          return this.toTurn(resumedResult, session, context, startedAt);
        },
      });

      return {
        status: "approval_required",
        runId,
        sessionId: context.sessionId,
        approvals: interruptions.map((interruption) =>
          createApprovalSummary(interruption, context.stagedReport),
        ),
        lastAgent,
        metrics,
      };
    }

    if (typeof result.finalOutput !== "string" || result.finalOutput.trim() === "") {
      throw new Error("Agents SDK workflow завершився без текстової відповіді.");
    }

    const reportId = context.publishedReportId;
    const report = reportId === undefined ? undefined : await context.publisher.get(reportId);
    const completed = {
      status: "completed" as const,
      sessionId: context.sessionId,
      finalOutput: result.finalOutput,
      lastAgent,
      published: report !== undefined,
      metrics,
    };

    return reportId === undefined || report === undefined
      ? completed
      : {
          ...completed,
          reportId,
          report,
        };
  }
}

function findReportReviewLimitReachedError(
  error: unknown,
): ReportReviewLimitReachedError | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;

  while (current instanceof Error && !seen.has(current)) {
    seen.add(current);

    if (current instanceof ReportReviewLimitReachedError) {
      return current;
    }

    if ("error" in current && current.error instanceof Error) {
      current = current.error;
    } else {
      current = current.cause;
    }
  }

  return undefined;
}

function requireReportContext(
  runContext: RunContext<ReportAgentContext> | undefined,
): ReportAgentContext {
  if (runContext === undefined) {
    throw new Error("Report Agent потребує локальний RunContext.");
  }

  return runContext.context;
}

function summarizeStagedReport(stagedReport: StagedReport): {
  reportId: string;
  topic: string;
  sourceCount: number;
} {
  return {
    reportId: stagedReport.id,
    topic: stagedReport.report.topic,
    sourceCount: stagedReport.report.sources.length,
  };
}

function createApprovalSummary(
  interruption: RunToolApprovalItem,
  stagedReport: StagedReport | undefined,
): ReportApprovalSummary {
  const toolName = interruption.name ?? "unknown_tool";

  return stagedReport === undefined
    ? { toolName }
    : {
        toolName,
        reportId: stagedReport.id,
        topic: stagedReport.report.topic,
        sourceCount: stagedReport.report.sources.length,
      };
}

function validateGraphOptions(options: ReportAgentGraphOptions): void {
  if (typeof options.model === "string" && options.model.trim() === "") {
    throw new Error("model не може бути порожнім.");
  }

  if (!Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens < 1) {
    throw new RangeError("maxOutputTokens має бути додатним цілим числом.");
  }
}

function createMetrics(result: ReportRunResult, startedAt: number): ReportAgentMetrics {
  const usage = result.state.usage;

  return {
    modelCallCount: usage.requests,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
    durationMs: Date.now() - startedAt,
  };
}
