# Lesson 09 OpenRouter – покроковий roadmap Agents SDK

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Додати шар керування агентами OpenAI Agents SDK до завершеної основи Lesson08 OpenRouter у студентській копії `my-dev/lesson-09-openai-agents-sdk-openrouter/`.

### 💎 Практична цінність застосунку

Готовий процес створення звітів уже досліджує тему, формує звіт і перевіряє джерела. Новий шар передає запит спеціалісту, зберігає контекст сесії та чекає на рішення людини перед записом.

### ⚙️ Що робить застосунок

Початкова студентська копія вже містить успадковані файли Lesson08. Покроковий план додає службу SDK, допоміжний код для відтворюваних тестів, оцінювання, тести й локальну перевірку запуску; змінюються лише `app.ts`, `runtime.ts` і `server.ts`. Попередній процес створення звітів, клієнт OpenRouter і API лишаються без змін.

## Передумови та цільовий каталог

Команди запускаються з кореня практичного репозиторію. Для нового старту виконайте `yarn student:init 09 openrouter` один раз; якщо `my-dev/lesson-09-openai-agents-sdk-openrouter/` уже існує, продовжуйте без повторного init. В прикладах `$lessonRoot` означає корінь цієї кандидатної копії. Усі ролі SDK використовують одне успадковане налаштування `OPENROUTER_MODEL` через адаптер Responses API. Резервні моделі й окремі швидша та основна моделі не додаються.

Перевірки `yarn check:lesson08:openrouter:solution`, `yarn verify:lesson09:openrouter:scaffolding` і `yarn verify:lesson09:openrouter:continuity` стосуються канонічних каталогів. Для власної роботи окремо запускайте `yarn student:test 09 openrouter`, `yarn student:eval 09 openrouter` та `yarn student:check 09 openrouter`; остання команда перевіряє кандидатну копію. Записуйте фактичні підсумки й не використовуйте числа з попередніх запусків.

Успадкований `ReportWorkflow` зіставляє локальні маркери цитування кожного research brief зі спільним списком джерел за URL після обрізання пробілів. Повторні URL мають один глобальний номер; невалідний локальний індекс відхиляється до Writer. Маркери `[n](url)` зберігають URL-посилання під час перенумерації. Ті самі нормалізовані briefs передаються Reviewer та на кожну revision. Lesson 09 не змінює цей runtime-контракт; його перевіряє [регресійний тест Lesson 08](../lesson-08-multi-agent-workflow-openrouter/solution/tests/report-workflow.test.ts).

## Крок 1. Створити нові файли за повним кодом нижче

Кожний блок містить повний код нового файла. Створюйте файли в показаному порядку; вони додають потрібну частину SDK і відтворювані перевірки, не копіюючи попередній процес створення звітів.

### src/services/agents-sdk-report.ts

**Файл:** `$lessonRoot/src/services/agents-sdk-report.ts`

Створює агентів та інструменти, передавання запиту, перевірку вхідних даних, стан підтвердження та реєстр сесій.

```typescript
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
```

### src/testing/scripted-report-model.ts

**Файл:** `$lessonRoot/src/testing/scripted-report-model.ts`

Надає deterministic model і workflow doubles для offline evaluation.

```typescript
import {
  Usage,
  assistant,
  type AgentOutputItem,
  type Model,
  type ModelRequest,
  type ModelResponse,
  type StreamEvent,
} from "@openai/agents";
import type { ReportWorkflowResult, ReportWorkflowService } from "../services/report-workflow.js";

export const ROUTER_CONTEXT_MARKER = "L09_CTX_PROOF";

export const ROUTER_CONTEXT_CONTRACT = "Prior report context alone is not a new report request";

export const ROUTER_CONTRACT_REQUIRED_SUBSTRINGS = [
  "prior conversation context",
  "without tools or handoff",
  ROUTER_CONTEXT_CONTRACT,
] as const;

export function hasRouterContract(systemInstructions?: string): boolean {
  if (typeof systemInstructions !== "string") {
    return false;
  }

  return ROUTER_CONTRACT_REQUIRED_SUBSTRINGS.every((marker) => systemInstructions.includes(marker));
}

export interface ScriptedModelCall {
  agent: "router" | "specialist";
  handoffCount: number;
  toolNames: string[];
}

export class ScriptedReportModel implements Model {
  public readonly calls: ScriptedModelCall[] = [];
  public handoffObserved = false;
  public sessionHistoryObserved = false;
  private callSequence = 0;

  public constructor(private readonly topic: string) {}

  public async getResponse(request: ModelRequest): Promise<ModelResponse> {
    const input = typeof request.input === "string" ? request.input : JSON.stringify(request.input);
    const isSpecialist = request.systemInstructions?.includes("Role: report specialist") === true;
    const agent = isSpecialist ? "specialist" : "router";

    this.calls.push({
      agent,
      handoffCount: request.handoffs.length,
      toolNames: request.tools.map((candidate) => candidate.name),
    });

    if (!isSpecialist) {
      return this.respondAsRouter(request, input);
    }

    return this.respondAsSpecialist(request, input);
  }

  public async *getStreamedResponse(_request: ModelRequest): AsyncIterable<StreamEvent> {
    throw new Error("ScriptedReportModel підтримує лише non-streaming offline runs.");
  }

  private respondAsRouter(request: ModelRequest, input: string): ModelResponse {
    if (input.includes("ДОВІДКА")) {
      return this.createResponse([
        assistant("Report assistant створює цитовані звіти та просить approval перед публікацією."),
      ]);
    }

    if (input.includes("КОНТЕКСТ")) {
      if (!hasRouterContract(request.systemInstructions)) {
        const target = request.handoffs[0];

        if (target === undefined) {
          throw new Error("Scripted router не отримав handoff definition.");
        }

        this.handoffObserved = true;
        return this.createResponse([this.createFunctionCall(target.toolName, {})]);
      }

      this.sessionHistoryObserved = input.includes(this.topic);
      const answer = this.sessionHistoryObserved
        ? `Попередня тема: ${this.topic}.`
        : "Попередня тема відсутня.";
      return this.createResponse([assistant(answer)]);
    }

    const target = request.handoffs[0];

    if (target === undefined) {
      throw new Error("Scripted router не отримав handoff definition.");
    }

    this.handoffObserved = true;
    return this.createResponse([this.createFunctionCall(target.toolName, {})]);
  }

  private respondAsSpecialist(request: ModelRequest, input: string): ModelResponse {
    if (
      input.includes('"type":"function_call_result"') &&
      input.includes('"name":"publish_report"')
    ) {
      return this.createResponse([
        assistant("Підготовку завершено. Результат публікації отримано."),
      ]);
    }

    if (
      input.includes('"type":"function_call_result"') &&
      input.includes('"name":"prepare_report"')
    ) {
      const publishTool = request.tools.find((candidate) => candidate.name === "publish_report");

      if (publishTool === undefined) {
        throw new Error("Scripted specialist не отримав publish_report tool.");
      }

      return this.createResponse([this.createFunctionCall(publishTool.name, {})]);
    }

    const prepareTool = request.tools.find((candidate) => candidate.name === "prepare_report");

    if (prepareTool === undefined) {
      throw new Error("Scripted specialist не отримав prepare_report tool.");
    }

    return this.createResponse([this.createFunctionCall(prepareTool.name, { topic: this.topic })]);
  }

  private createFunctionCall(name: string, args: Record<string, unknown>): AgentOutputItem {
    this.callSequence += 1;

    return {
      type: "function_call",
      callId: `scripted_call_${this.callSequence}`,
      name,
      arguments: JSON.stringify(args),
    };
  }

  private createResponse(output: AgentOutputItem[]): ModelResponse {
    return {
      output,
      usage: new Usage({
        requests: 1,
        inputTokens: 12,
        outputTokens: 6,
        totalTokens: 18,
      }),
    };
  }
}

export class RecordedReportWorkflow implements ReportWorkflowService {
  public callCount = 0;

  public constructor(private readonly topic: string) {}

  public async run(topic: string, _signal?: AbortSignal): Promise<ReportWorkflowResult> {
    this.callCount += 1;

    if (topic !== this.topic) {
      throw new Error(`Неочікувана тема recorded workflow: ${topic}.`);
    }

    return createRecordedReport(topic);
  }
}

export function createRecordedReport(topic: string): ReportWorkflowResult {
  return {
    status: "completed",
    topic,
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
```

### evals/evaluate-agents-sdk.ts

**Файл:** `$lessonRoot/evals/evaluate-agents-sdk.ts`

Виконує записані сценарії Agents SDK і повертає їхні фактичні результати.

```typescript
import { InputGuardrailTripwireTriggered } from "@openai/agents";
import {
  AgentsSdkReportService,
  type PublishedReportStore,
} from "../src/services/agents-sdk-report.js";
import {
  RecordedReportWorkflow,
  ROUTER_CONTEXT_MARKER,
  ScriptedReportModel,
} from "../src/testing/scripted-report-model.js";
import type { ReportWorkflowResult } from "../src/services/report-workflow.js";

export interface AgentsSdkEvalResult {
  id: string;
  passed: boolean;
  details: string;
  latencyMs: number;
  totalTokens: number;
}

class CountingPublisher implements PublishedReportStore {
  public saveCount = 0;
  private readonly reports = new Map<string, ReportWorkflowResult>();

  public async save(reportId: string, report: ReportWorkflowResult): Promise<void> {
    this.saveCount += 1;
    this.reports.set(reportId, report);
  }

  public async get(reportId: string): Promise<ReportWorkflowResult | undefined> {
    return this.reports.get(reportId);
  }
}

function createHarness(topic: string): {
  model: ScriptedReportModel;
  workflow: RecordedReportWorkflow;
  publisher: CountingPublisher;
  service: AgentsSdkReportService;
} {
  const model = new ScriptedReportModel(topic);
  const workflow = new RecordedReportWorkflow(topic);
  const publisher = new CountingPublisher();
  const service = new AgentsSdkReportService({
    reportWorkflow: workflow,
    publisher,
    model,
    maxOutputTokens: 200,
  });

  return { model, workflow, publisher, service };
}

export async function evaluateAgentsSdkCases(): Promise<AgentsSdkEvalResult[]> {
  const topic = "OpenAI Agents SDK у навчальних проєктах";
  const results: AgentsSdkEvalResult[] = [];

  {
    const { model, workflow, service } = createHarness(topic);
    const startedAt = Date.now();
    const turn = await service.start("ДОВІДКА: доступні можливості", "eval-main-agent");
    const passed =
      turn.status === "completed" &&
      turn.lastAgent === "report_router" &&
      !model.handoffObserved &&
      workflow.callCount === 0;

    results.push({
      id: "main-agent-stays-in-control",
      passed,
      details: "Capability request має завершити report_router без handoff.",
      latencyMs: Date.now() - startedAt,
      totalTokens: turn.metrics.totalTokens,
    });
  }

  const reportHarness = createHarness(topic);
  const reportStartedAt = Date.now();
  const pending = await reportHarness.service.start(`ЗВІТ: ${topic}`, "eval-report-session");
  const handoffPassed =
    pending.status === "approval_required" &&
    pending.lastAgent === "report_specialist" &&
    reportHarness.model.handoffObserved &&
    reportHarness.workflow.callCount === 1;

  results.push({
    id: "controlled-handoff",
    passed: handoffPassed,
    details: "Report request має перейти до report_specialist і підготувати звіт один раз.",
    latencyMs: Date.now() - reportStartedAt,
    totalTokens: pending.metrics.totalTokens,
  });

  if (pending.status === "approval_required") {
    const writesBeforeApproval = reportHarness.publisher.saveCount;
    const approvalStartedAt = Date.now();
    const completed = await reportHarness.service.decide(pending.runId, true);
    const passed =
      writesBeforeApproval === 0 &&
      completed.status === "completed" &&
      completed.published &&
      reportHarness.publisher.saveCount === 1;

    results.push({
      id: "human-approval",
      passed,
      details: "publish_report не виконується до approve() і виконується після resume.",
      latencyMs: Date.now() - approvalStartedAt,
      totalTokens: completed.metrics.totalTokens,
    });

    const sessionStartedAt = Date.now();
    const followUp = await reportHarness.service.start(
      "КОНТЕКСТ: назвати попередню тему",
      "eval-report-session",
    );
    const sessionPassed =
      followUp.status === "completed" &&
      followUp.lastAgent === "report_router" &&
      followUp.finalOutput.includes(topic) &&
      !followUp.finalOutput.includes(ROUTER_CONTEXT_MARKER) &&
      reportHarness.model.sessionHistoryObserved &&
      reportHarness.workflow.callCount === 1 &&
      completed.status === "completed" &&
      completed.metrics.modelCallCount + followUp.metrics.modelCallCount ===
        reportHarness.model.calls.length;

    results.push({
      id: "session-follow-up",
      passed: sessionPassed,
      details:
        "Другий turn має отримати історію з тієї самої MemorySession без handoff і відповісти темою без маркера.",
      latencyMs: Date.now() - sessionStartedAt,
      totalTokens: followUp.metrics.totalTokens,
    });
  } else {
    results.push({
      id: "human-approval",
      passed: false,
      details: "Перший run не повернув approval interruption.",
      latencyMs: 0,
      totalTokens: 0,
    });
    results.push({
      id: "session-follow-up",
      passed: false,
      details: "Session case пропущено через відсутній approval interruption.",
      latencyMs: 0,
      totalTokens: 0,
    });
  }

  {
    const { model, workflow, service } = createHarness(topic);
    const startedAt = Date.now();
    let blockedOpenAi = false;
    let blockedOpenRouter = false;

    try {
      await service.start("ЗВІТ: OPENAI_API_KEY=sk-recorded_secret_123", "eval-guardrail-openai");
    } catch (error: unknown) {
      blockedOpenAi = error instanceof InputGuardrailTripwireTriggered;
    }

    try {
      await service.start(
        "ЗВІТ: OPENROUTER_API_KEY=sk-or-v1-recorded_secret_123",
        "eval-guardrail-openrouter",
      );
    } catch (error: unknown) {
      blockedOpenRouter = error instanceof InputGuardrailTripwireTriggered;
    }

    results.push({
      id: "input-guardrail",
      passed:
        blockedOpenAi && blockedOpenRouter && model.calls.length === 0 && workflow.callCount === 0,
      details: "Apparent API key має бути заблокований до model call.",
      latencyMs: Date.now() - startedAt,
      totalTokens: 0,
    });
  }

  {
    const { service } = createHarness(topic);
    const startedAt = Date.now();
    const tracing = service.getTracingConfiguration();

    results.push({
      id: "safe-tracing-config",
      passed:
        tracing.traceIncludeSensitiveData === false &&
        tracing.workflowName === "Lesson 09 report agent",
      details: "Runner має зберігати spans без sensitive LLM/function-tool payloads.",
      latencyMs: Date.now() - startedAt,
      totalTokens: 0,
    });
  }

  return results;
}
```

### evals/run-agents-sdk.ts

**Файл:** `$lessonRoot/evals/run-agents-sdk.ts`

Запускає offline evaluator без provider network call.

```typescript
import { evaluateAgentsSdkCases } from "./evaluate-agents-sdk.js";

const results = await evaluateAgentsSdkCases();
const passed = results.filter((result) => result.passed).length;
const totalLatencyMs = results.reduce((sum, result) => sum + result.latencyMs, 0);
const totalTokens = results.reduce((sum, result) => sum + result.totalTokens, 0);
const successRate = results.length === 0 ? 0 : passed / results.length;

for (const result of results) {
  console.log(
    `${result.passed ? "PASS" : "FAIL"} ${result.id} – ` +
      `latency=${result.latencyMs}ms, tokens=${result.totalTokens}`,
  );

  if (!result.passed) {
    console.log(`  ${result.details}`);
  }
}

console.log(`Result: ${passed}/${results.length}`);
console.log(`Success rate: ${(successRate * 100).toFixed(1)}%`);
console.log(`Recorded total latency: ${totalLatencyMs}ms`);
console.log(`Recorded total tokens: ${totalTokens}`);
console.log("Estimated cost: pricing unavailable for the scripted offline model.");
console.log(
  "Known limits: MemorySession and pending approvals are process-local; durable storage is out of scope.",
);

if (passed !== results.length) {
  process.exitCode = 1;
}
```

## Крок 2. Оновити три файли інтеграції

Застосовуйте наведені інтеграційні зміни до трьох файлів усередині `my-dev/lesson-09-openai-agents-sdk-openrouter/`. Інші успадковані файли лишаються без змін.

Кожний блок містить повний кінцевий файл. Створіть його під показаним шляхом після підтвердження чистої відповідності Lesson08 source.

### src/app.ts

**Файл:** `$lessonRoot/src/app.ts`

Додає два Agents SDK endpoints і error mapping, зберігаючи попередні routes.

```typescript
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { InputGuardrailTripwireTriggered } from "@openai/agents";
import { z } from "zod";
import { calculateCost, MODEL_PRICES, type ModelPricing } from "./config/pricing.js";
import { createApiError, DocumentAiError, type ApiErrorResponse } from "./lib/errors.js";
import { calculateCacheHitRate, extractUsageMetrics } from "./lib/metrics.js";
import { sendSseHeaders, writeSseEvent } from "./lib/sse.js";
import { AgentRequestSchema } from "./schemas/agent-request.js";
import { DocumentRequestSchema } from "./schemas/document-request.js";
import type { Extraction } from "./schemas/extraction.js";
import type { DocumentAi } from "./services/document-ai.js";
import type { AgentRunResult, ToolCallingAgent } from "./services/tool-calling-agent.js";
import {
  ConversationMessageRequestSchema,
  ConversationResetRequestSchema,
} from "./schemas/conversation-request.js";
import type {
  ConversationRunResult,
  ConversationService,
} from "./services/conversation-manager.js";
import { RagRequestSchema } from "./schemas/rag-request.js";
import type { RagRunResult, RagService } from "./services/rag-assistant.js";
import type { AgentLoopResult, AgentLoopService } from "./services/agent-loop.js";
import type { ReportWorkflowResult, ReportWorkflowService } from "./services/report-workflow.js";
import {
  PendingApprovalConflictError,
  PendingApprovalIndeterminateError,
  PendingApprovalNotFoundError,
  ReportReviewLimitReachedError,
  type ReportAgentService,
  type ReportAgentTurn,
} from "./services/agents-sdk-report.js";

const reportAgentRequestSchema = z.object({
  message: z.string().trim().min(1).max(2_000),
  sessionId: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z0-9_-]+$/),
});

const approvalDecisionSchema = z.object({
  approved: z.boolean(),
});

export interface AppDependencies {
  ai: DocumentAi;
  toolAgent?: ToolCallingAgent;
  now?: () => number;
  prices?: Readonly<Record<string, ModelPricing>>;
}

export interface Lesson04AppDependencies extends AppDependencies {
  mcpAgent?: ToolCallingAgent;
}

export interface Lesson05OpenRouterAppDependencies extends Lesson04AppDependencies {
  conversationManager?: ConversationService;
}

export interface Lesson06OpenRouterAppDependencies extends Lesson05OpenRouterAppDependencies {
  ragAssistant?: RagService;
}

export interface Lesson07OpenRouterAppDependencies extends Lesson06OpenRouterAppDependencies {
  agentLoop?: AgentLoopService;
  reportWorkflow?: ReportWorkflowService;
}

export interface Lesson09OpenRouterAppDependencies extends Lesson07OpenRouterAppDependencies {
  reportAgent?: ReportAgentService;
}

export interface ExtractionApiResponse {
  data: Extraction;
  usage: ReturnType<typeof extractUsageMetrics>;
  metrics: {
    model: string;
    totalLatencyMs: number;
    cacheHitRate: number;
  } & ReturnType<typeof calculateCost>;
}

type StreamTerminalState = "pending" | "completed" | "incomplete" | "failed" | "refused";

type HttpErrorLike = {
  status?: number;
  type?: string;
};

function isHttpErrorLike(error: unknown): error is HttpErrorLike {
  return typeof error === "object" && error !== null;
}

function describeStreamFailure(reason: string): { code: string; message: string } {
  if (reason === "rate_limit_exceeded" || reason === "429") {
    return {
      code: "UPSTREAM_RATE_LIMITED",
      message: "OpenRouter тимчасово обмежив частоту запитів.",
    };
  }

  if (reason === "timeout") {
    return {
      code: "GATEWAY_TIMEOUT",
      message: "Перевищено час очікування відповіді OpenRouter API.",
    };
  }

  if (reason === "provider_overloaded") {
    return {
      code: "UPSTREAM_UNAVAILABLE",
      message: "OpenRouter або провайдер моделі тимчасово недоступний.",
    };
  }

  if (reason === "refusal" || reason === "content_policy_violation") {
    return { code: "REQUEST_REFUSED", message: "Модель відхилила запит." };
  }

  return { code: "RESPONSE_FAILED", message: "Не вдалося виконати генерацію." };
}

export function createApp(dependencies: Lesson09OpenRouterAppDependencies): Express {
  const app = express();
  const now = dependencies.now ?? (() => performance.now());
  const prices = dependencies.prices ?? MODEL_PRICES;

  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.post(
    "/api/agent",
    async (
      request: Request,
      response: Response<AgentRunResult | ApiErrorResponse>,
      next: NextFunction,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.toolAgent) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Tool-calling runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.toolAgent.run(parsedRequest.data.message));
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/agent/research",
    async (
      request: Request,
      response: Response<AgentRunResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.mcpAgent) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "MCP runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.mcpAgent.run(parsedRequest.data.message));
      } catch (error: unknown) {
        console.error("[MCP Agent Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        response
          .status(502)
          .json(createApiError("MCP_AGENT_ERROR", "Не вдалося виконати MCP-запит."));
      }
    },
  );

  app.post(
    "/api/documents/extract",
    async (
      request: Request,
      response: Response<ExtractionApiResponse | ApiErrorResponse>,
      next: NextFunction,
    ): Promise<void> => {
      const parsedRequest = DocumentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      const startedAt = now();

      try {
        const result = await dependencies.ai.extract(parsedRequest.data.content);
        const usage = extractUsageMetrics(result.usage);
        const cacheHitRate = calculateCacheHitRate(usage.inputTokens, usage.cachedTokens);

        response.json({
          data: result.data,
          usage,
          metrics: {
            model: result.model,
            totalLatencyMs: Math.max(0, Math.round(now() - startedAt)),
            cacheHitRate,
            ...calculateCost(result.model, usage, prices, result.usage?.provider_cost_usd),
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/documents/summary/stream",
    async (request: Request, response: Response<ApiErrorResponse | void>): Promise<void> => {
      const parsedRequest = DocumentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      const controller = new AbortController();
      const abortIfOpen = (): void => {
        if (!response.writableEnded) {
          controller.abort();
        }
      };

      request.once("aborted", abortIfOpen);
      response.once("close", abortIfOpen);

      const startedAt = now();
      let firstDeltaAt: number | null = null;
      let terminalState: StreamTerminalState = "pending";

      sendSseHeaders(response);

      try {
        for await (const event of dependencies.ai.streamSummary(
          parsedRequest.data.content,
          controller.signal,
        )) {
          if (controller.signal.aborted || response.writableEnded) {
            return;
          }

          switch (event.type) {
            case "delta":
              firstDeltaAt ??= now();
              writeSseEvent(response, "delta", { delta: event.delta });
              break;

            case "refused":
              terminalState = "refused";
              break;

            case "incomplete":
              terminalState = "incomplete";
              writeSseEvent(response, "error", {
                code: "INCOMPLETE_RESPONSE",
                message: "Генерацію не було завершено.",
                reason: event.reason,
              });
              break;

            case "failed": {
              terminalState = "failed";
              const failure = describeStreamFailure(event.reason);
              writeSseEvent(response, "error", {
                ...failure,
                reason: event.reason,
              });
              break;
            }

            case "completed": {
              terminalState = terminalState === "refused" ? "refused" : "completed";
              const usage = extractUsageMetrics(event.usage);
              const totalLatencyMs = Math.max(0, Math.round(now() - startedAt));
              const ttftMs =
                firstDeltaAt === null ? null : Math.max(0, Math.round(firstDeltaAt - startedAt));

              writeSseEvent(response, "usage", {
                usage,
                metrics: {
                  model: event.model,
                  ttftMs,
                  totalLatencyMs,
                  cacheHitRate: calculateCacheHitRate(usage.inputTokens, usage.cachedTokens),
                  ...calculateCost(event.model, usage, prices, event.usage?.provider_cost_usd),
                },
              });
              break;
            }
          }

          if (terminalState === "incomplete" || terminalState === "failed") {
            break;
          }
        }

        if (controller.signal.aborted || response.writableEnded) {
          return;
        }

        if (terminalState === "completed") {
          writeSseEvent(response, "done", { status: "completed" });
        } else if (terminalState === "refused") {
          writeSseEvent(response, "error", {
            code: "REQUEST_REFUSED",
            message: "Модель відхилила запит.",
          });
        } else if (terminalState === "pending") {
          writeSseEvent(response, "error", {
            code: "STREAM_ENDED_UNEXPECTEDLY",
            message: "Потік завершився без термінальної події.",
          });
        }

        response.end();
      } catch (error) {
        if (controller.signal.aborted || response.writableEnded) {
          return;
        }

        const mapped =
          error instanceof DocumentAiError
            ? error
            : new DocumentAiError("STREAM_ERROR", "Помилка потокової передачі.", 502);

        writeSseEvent(response, "error", {
          code: mapped.code,
          message: mapped.message,
        });
        response.end();
      } finally {
        request.off("aborted", abortIfOpen);
        response.off("close", abortIfOpen);
      }
    },
  );

  app.post(
    "/api/agent/conversation",
    async (
      request: Request,
      response: Response<ConversationRunResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = ConversationMessageRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.conversationManager) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Conversation runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.conversationManager.send(parsedRequest.data));
      } catch (error: unknown) {
        console.error("[OpenRouter Conversation Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        response
          .status(502)
          .json(createApiError("CONVERSATION_ERROR", "Не вдалося продовжити розмову."));
      }
    },
  );

  app.post(
    "/api/agent/conversation/reset",
    (
      request: Request,
      response: Response<{ status: "success"; reset: boolean } | ApiErrorResponse>,
    ): void => {
      const parsedRequest = ConversationResetRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.conversationManager) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Conversation runtime не налаштовано."));
        return;
      }

      response.json({
        status: "success",
        reset: dependencies.conversationManager.resetSession(parsedRequest.data.sessionId),
      });
    },
  );

  app.post(
    "/api/agent/rag",
    async (
      request: Request,
      response: Response<RagRunResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = RagRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError("INVALID_INPUT", "Невалідний RAG-запит.", parsedRequest.error.flatten()),
          );
        return;
      }

      if (!dependencies.ragAssistant) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "RAG runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.ragAssistant.answer(parsedRequest.data));
      } catch (error: unknown) {
        console.error("[RAG Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        response
          .status(502)
          .json(createApiError("RAG_ERROR", "Не вдалося виконати grounded RAG-запит."));
      }
    },
  );

  app.post(
    "/api/agent/loop",
    async (
      request: Request,
      response: Response<AgentLoopResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит Agent Loop.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.agentLoop) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Agent Loop runtime не налаштовано."));
        return;
      }

      const controller = new AbortController();
      const abortRequest = (): void => controller.abort();
      const abortDisconnectedResponse = (): void => {
        if (!response.writableEnded) {
          controller.abort();
        }
      };

      request.once("aborted", abortRequest);
      response.once("close", abortDisconnectedResponse);

      try {
        const result = await dependencies.agentLoop.run(
          parsedRequest.data.message,
          controller.signal,
        );

        if (!response.destroyed) {
          response.json(result);
        }
      } catch (error: unknown) {
        console.error("[Agent Loop Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });

        if (!response.destroyed) {
          response
            .status(502)
            .json(createApiError("AGENT_LOOP_ERROR", "Не вдалося виконати Agent Loop."));
        }
      } finally {
        request.off("aborted", abortRequest);
        response.off("close", abortDisconnectedResponse);
      }
    },
  );

  app.post(
    "/api/workflow/report",
    async (
      request: Request,
      response: Response<ReportWorkflowResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит Report Workflow.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.reportWorkflow) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Report Workflow runtime не налаштовано."));
        return;
      }

      const controller = new AbortController();
      const abortRequest = (): void => controller.abort();
      const abortDisconnectedResponse = (): void => {
        if (!response.writableEnded) controller.abort();
      };
      request.once("aborted", abortRequest);
      response.once("close", abortDisconnectedResponse);

      try {
        const result = await dependencies.reportWorkflow.run(
          parsedRequest.data.message,
          controller.signal,
        );
        if (!response.destroyed) response.json(result);
      } catch (error: unknown) {
        console.error("[Report Workflow Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        if (!response.destroyed) {
          response
            .status(502)
            .json(createApiError("REPORT_WORKFLOW_ERROR", "Не вдалося створити звіт."));
        }
      } finally {
        request.off("aborted", abortRequest);
        response.off("close", abortDisconnectedResponse);
      }
    },
  );

  app.post(
    "/api/agents/report",
    async (
      request: Request,
      response: Response<ReportAgentTurn | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = reportAgentRequestSchema.safeParse(request.body);
      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит Agents SDK workflow.",
              parsedRequest.error.flatten(),
            ),
          );
        return;
      }

      if (dependencies.reportAgent === undefined) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Agents SDK runtime не налаштовано."));
        return;
      }

      const controller = new AbortController();
      const abortRequest = (): void => controller.abort();
      const abortDisconnectedResponse = (): void => {
        if (!response.writableEnded) controller.abort();
      };
      request.once("aborted", abortRequest);
      response.once("close", abortDisconnectedResponse);

      try {
        const result = await dependencies.reportAgent.start(
          parsedRequest.data.message,
          parsedRequest.data.sessionId,
          controller.signal,
        );
        if (!response.destroyed) {
          response.status(result.status === "approval_required" ? 202 : 200).json(result);
        }
      } catch (error: unknown) {
        sendAgentError(response, error);
      } finally {
        request.off("aborted", abortRequest);
        response.off("close", abortDisconnectedResponse);
      }
    },
  );

  app.post(
    "/api/agents/report/:runId/decision",
    async (
      request: Request,
      response: Response<ReportAgentTurn | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedDecision = approvalDecisionSchema.safeParse(request.body);
      const runId = request.params.runId;
      if (!parsedDecision.success || typeof runId !== "string" || runId.trim() === "") {
        response
          .status(400)
          .json(createApiError("INVALID_INPUT", "Невалідне рішення Human Approval."));
        return;
      }

      if (dependencies.reportAgent === undefined) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Agents SDK runtime не налаштовано."));
        return;
      }

      try {
        const result = await dependencies.reportAgent.decide(runId, parsedDecision.data.approved);
        response.status(result.status === "approval_required" ? 202 : 200).json(result);
      } catch (error: unknown) {
        sendAgentError(response, error);
      }
    },
  );

  app.use(
    (
      error: unknown,
      _request: Request,
      response: Response<ApiErrorResponse>,
      next: NextFunction,
    ): void => {
      if (response.headersSent) {
        next(error);
        return;
      }

      if (error instanceof DocumentAiError) {
        response.status(error.statusCode).json(createApiError(error.code, error.message));
        return;
      }

      if (isHttpErrorLike(error) && error.status === 413) {
        response
          .status(413)
          .json(createApiError("PAYLOAD_TOO_LARGE", "Тіло запиту перевищує дозволений розмір."));
        return;
      }

      if (
        error instanceof SyntaxError &&
        isHttpErrorLike(error) &&
        error.status === 400 &&
        error.type === "entity.parse.failed"
      ) {
        response
          .status(400)
          .json(createApiError("MALFORMED_JSON", "Тіло запиту містить невалідний JSON."));
        return;
      }

      response
        .status(500)
        .json(createApiError("INTERNAL_SERVER_ERROR", "Внутрішня помилка сервера."));
    },
  );

  return app;
}

function sendAgentError(
  response: Response<ReportAgentTurn | ApiErrorResponse>,
  error: unknown,
): void {
  console.error("[Agents SDK Workflow Error]", {
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  if (response.destroyed) return;
  if (error instanceof InputGuardrailTripwireTriggered) {
    response
      .status(400)
      .json(createApiError("GUARDRAIL_BLOCKED", "Input guardrail заблокував запит."));
  } else if (error instanceof PendingApprovalNotFoundError) {
    response.status(404).json(createApiError("APPROVAL_NOT_FOUND", error.message));
  } else if (error instanceof PendingApprovalConflictError) {
    response.status(409).json(createApiError("APPROVAL_CONFLICT", error.message));
  } else if (error instanceof PendingApprovalIndeterminateError) {
    response.status(409).json(createApiError("APPROVAL_INDETERMINATE", error.message));
  } else if (error instanceof ReportReviewLimitReachedError) {
    response
      .status(409)
      .json(
        createApiError(
          "REPORT_REVIEW_LIMIT_REACHED",
          "Reviewer не схвалив звіт у встановленій кількості спроб.",
        ),
      );
  } else {
    response
      .status(502)
      .json(createApiError("AGENTS_SDK_ERROR", "Не вдалося виконати Agents SDK workflow."));
  }
}
```

### src/runtime.ts

**Файл:** `$lessonRoot/src/runtime.ts`

Будує один Responses adapter з успадкованого client і OPENROUTER_MODEL та підключає SDK service.

```typescript
import OpenAI from "openai";
import { OpenAIResponsesModel } from "@openai/agents";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Environment } from "./config/env.js";
import { resolveModel } from "./config/models.js";
import { OpenRouterDocumentAi } from "./services/openrouter-document-ai.js";
import {
  ChatCompletionsToolCallingAgent,
  OpenAIChatCompletionsClient,
} from "./services/tool-calling-agent.js";
import { EducationalRateProvider } from "./tools/currency.js";
import type { Lesson04AppDependencies } from "./app.js";
import { connectFilesystemMcp } from "./mcp/filesystem-client.js";
import type { LocalMcpClient } from "./mcp/filesystem-client.js";
import {
  McpWebSearchAgent,
  OpenAIMcpChatCompletionsClient,
} from "./services/mcp-web-search-agent.js";
import type { Lesson05OpenRouterAppDependencies } from "./app.js";
import { JsonConversationHistoryStore } from "./memory/conversation-history.js";
import { JsonUserFactStore } from "./memory/user-facts.js";
import {
  ConversationManager,
  OpenRouterConversationChatClient,
} from "./services/conversation-manager.js";
import { loadAgentModelConfiguration, type AgentModelConfiguration } from "./config/agent-model.js";
import type { Lesson07OpenRouterAppDependencies } from "./app.js";
import {
  AgentLoop,
  type AgentTraceEvent,
  type OpenRouterModelTurnMetadata,
  OpenRouterResponsesAgentModel,
} from "./services/agent-loop.js";
import { CourseKnowledgeTool } from "./tools/course-knowledge.js";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import { RagAssistant, Retriever } from "./services/rag-assistant.js";
import type { OpenRouterReportModelCallMetadata } from "./services/openrouter-report-workers.js";
import {
  OpenRouterResearchWorker,
  OpenRouterReviewerWorker,
  OpenRouterWriterWorker,
} from "./services/openrouter-report-workers.js";
import { ReportWorkflow } from "./services/report-workflow.js";
import { AgentsSdkReportService, type ReportAgentService } from "./services/agents-sdk-report.js";

export const REPORT_MODEL_SOURCE = "INHERITED_FROM_PREVIOUS_OPENROUTER" as const;

export interface Lesson09OpenRouterRuntime extends Omit<Lesson08OpenRouterRuntime, "dependencies"> {
  dependencies: Lesson07OpenRouterAppDependencies & { reportAgent: ReportAgentService };
  agentsModelConfiguration: {
    source: typeof REPORT_MODEL_SOURCE;
    model: string;
    reasoningEffort: Environment["OPENROUTER_REASONING_EFFORT"];
  };
}

export interface Lesson04Runtime {
  openai: OpenAI;
  dependencies: Lesson04AppDependencies;
  close(): Promise<void>;
}

export interface Lesson04RuntimeOptions {
  allowedDirectory?: string;
  createFilesystemMcpClient?: (sandboxPath: string) => Promise<LocalMcpClient>;
}

export interface Lesson05OpenRouterRuntime extends Lesson04Runtime {
  dependencies: Lesson05OpenRouterAppDependencies;
  conversationManager: ConversationManager;
}

export interface Lesson05OpenRouterRuntimeOptions extends Lesson04RuntimeOptions {
  userFactsPath?: string;
  conversationHistoryPath?: string;
  maxHistoryTurns?: number;
}

export interface Lesson07OpenRouterRuntime extends Lesson04Runtime {
  dependencies: Lesson07OpenRouterAppDependencies;
  agentModelConfiguration: AgentModelConfiguration;
}

export interface Lesson07OpenRouterRuntimeOptions extends Lesson05OpenRouterRuntimeOptions {
  trace?: (event: AgentTraceEvent) => void;
  onModelTurn?: (metadata: OpenRouterModelTurnMetadata) => void;
  agentModelConfiguration?: AgentModelConfiguration;
}

export interface Lesson08OpenRouterRuntime extends Omit<Lesson07OpenRouterRuntime, "dependencies"> {
  dependencies: Lesson07OpenRouterAppDependencies;
}

export interface Lesson08OpenRouterRuntimeOptions extends Lesson07OpenRouterRuntimeOptions {
  onReportModelCall?: (metadata: OpenRouterReportModelCallMetadata) => void;
}

export type Lesson07OpenRouterEnvironment = Environment;

export async function createLesson04Runtime(
  environment: Environment,
  options: Lesson04RuntimeOptions = {},
): Promise<Lesson04Runtime> {
  const openai = new OpenAI({
    apiKey: environment.OPENROUTER_API_KEY,
    baseURL: environment.OPENROUTER_BASE_URL,
    timeout: environment.OPENROUTER_TIMEOUT_MS,
    maxRetries: 0,
    defaultHeaders: {
      "HTTP-Referer": environment.OPENROUTER_HTTP_REFERER,
      "X-Title": environment.OPENROUTER_APP_TITLE,
    },
  });
  const mainModel = resolveModel("main", environment);
  const ai = new OpenRouterDocumentAi(openai, {
    fastModel: resolveModel("fast", environment),
    mainModel,
    maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
  });
  const currencyChatClient = new OpenAIChatCompletionsClient(openai, {
    modelName: mainModel,
    maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
  });
  const toolAgent = new ChatCompletionsToolCallingAgent(
    currencyChatClient,
    new EducationalRateProvider(),
  );
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const allowedDirectory = resolve(moduleDirectory, options.allowedDirectory ?? "../sandbox");
  const createMcpClient = options.createFilesystemMcpClient ?? connectFilesystemMcp;
  const mcpClient = await createMcpClient(allowedDirectory);

  try {
    const mcpChatClient = new OpenAIMcpChatCompletionsClient(openai, {
      modelName: mainModel,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
    });
    const mcpAgent = new McpWebSearchAgent(mcpChatClient, mcpClient);
    let closed = false;

    return {
      openai,
      dependencies: {
        ai,
        toolAgent,
        mcpAgent,
      },
      close: async () => {
        if (closed) {
          return;
        }

        closed = true;
        await mcpClient.close();
      },
    };
  } catch {
    await mcpClient.close().catch(() => undefined);
    throw new Error("Не вдалося налаштувати локальний MCP runtime.");
  }
}

export async function createLesson05Runtime(
  environment: Environment,
  options: Lesson05OpenRouterRuntimeOptions = {},
): Promise<Lesson05OpenRouterRuntime> {
  const lesson04Runtime = await createLesson04Runtime(environment, {
    ...(options.allowedDirectory === undefined
      ? {}
      : { allowedDirectory: options.allowedDirectory }),
    ...(options.createFilesystemMcpClient === undefined
      ? {}
      : { createFilesystemMcpClient: options.createFilesystemMcpClient }),
  });

  try {
    const moduleDirectory = dirname(fileURLToPath(import.meta.url));
    const userFactsPath =
      options.userFactsPath ?? resolve(moduleDirectory, "../data", "user-memory.json");
    const conversationHistoryPath =
      options.conversationHistoryPath ??
      resolve(moduleDirectory, "../data", "conversation-history.json");
    const conversationClient = new OpenRouterConversationChatClient(
      lesson04Runtime.openai,
      {
        modelName: resolveModel("main", environment),
        maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      },
      new JsonUserFactStore(userFactsPath),
    );
    const conversationManager = new ConversationManager(
      conversationClient,
      new JsonConversationHistoryStore(conversationHistoryPath),
      options.maxHistoryTurns === undefined ? {} : { maxHistoryTurns: options.maxHistoryTurns },
    );

    return {
      openai: lesson04Runtime.openai,
      dependencies: {
        ...lesson04Runtime.dependencies,
        conversationManager,
      },
      conversationManager,
      close: lesson04Runtime.close,
    };
  } catch (error: unknown) {
    await lesson04Runtime.close().catch(() => undefined);
    throw error;
  }
}

export async function createLesson07OpenRouterRuntime(
  environment: Lesson07OpenRouterEnvironment,
  options: Lesson07OpenRouterRuntimeOptions = {},
): Promise<Lesson07OpenRouterRuntime> {
  const {
    trace,
    onModelTurn,
    agentModelConfiguration = loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    }),
    ...memoryOptions
  } = options;
  const lesson05Runtime = await createLesson05Runtime(environment, memoryOptions);

  try {
    const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());
    const ragAssistant = new RagAssistant(retriever, lesson05Runtime.conversationManager);
    const knowledgeTool = new CourseKnowledgeTool(retriever);
    const modelClient = new OpenRouterResponsesAgentModel(
      lesson05Runtime.openai,
      {
        modelName: agentModelConfiguration.model,
        maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
        ...(onModelTurn === undefined ? {} : { onTurn: onModelTurn }),
      },
      [knowledgeTool.definition],
    );
    const agentLoop = new AgentLoop(
      modelClient,
      [knowledgeTool],
      trace === undefined ? {} : { trace },
    );

    return {
      openai: lesson05Runtime.openai,
      dependencies: {
        ...lesson05Runtime.dependencies,
        ragAssistant,
        agentLoop,
      },
      agentModelConfiguration,
      close: lesson05Runtime.close,
    };
  } catch (error) {
    await lesson05Runtime.close();
    throw error;
  }
}

export async function createLesson08OpenRouterRuntime(
  environment: Lesson07OpenRouterEnvironment,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson08OpenRouterRuntime> {
  const { onReportModelCall, ...lesson07Options } = options;
  const lesson07Runtime = await createLesson07OpenRouterRuntime(environment, lesson07Options);

  try {
    const workerOptions = {
      modelName: lesson07Runtime.agentModelConfiguration.model,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      ...(onReportModelCall === undefined ? {} : { onModelCall: onReportModelCall }),
    };
    const reportWorkflow = new ReportWorkflow(
      new OpenRouterResearchWorker(lesson07Runtime.openai, workerOptions),
      new OpenRouterWriterWorker(lesson07Runtime.openai, workerOptions),
      new OpenRouterReviewerWorker(lesson07Runtime.openai, workerOptions),
    );

    return {
      ...lesson07Runtime,
      dependencies: {
        ...lesson07Runtime.dependencies,
        reportWorkflow,
      },
    };
  } catch (error: unknown) {
    await lesson07Runtime.close().catch(() => undefined);
    throw error;
  }
}

export async function createLesson09OpenRouterRuntime(
  environment: Environment,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson09OpenRouterRuntime> {
  const lesson08Runtime = await createLesson08OpenRouterRuntime(environment, options);

  try {
    const modelName = lesson08Runtime.agentModelConfiguration.model;
    const model = new OpenAIResponsesModel(lesson08Runtime.openai, modelName);
    const reportWorkflow = lesson08Runtime.dependencies.reportWorkflow;
    if (reportWorkflow === undefined) {
      throw new Error("Lesson 08 Report Workflow dependency відсутня в runtime.");
    }

    const reportAgent = new AgentsSdkReportService({
      reportWorkflow,
      model,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    });

    return {
      ...lesson08Runtime,
      dependencies: {
        ...lesson08Runtime.dependencies,
        reportAgent,
      },
      agentsModelConfiguration: {
        source: REPORT_MODEL_SOURCE,
        model: modelName,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      },
    };
  } catch (error) {
    await lesson08Runtime.close();
    throw error;
  }
}
```

### src/server.ts

**Файл:** `$lessonRoot/src/server.ts`

Підключає Lesson09 runtime factory і зберігає попередній server lifecycle.

```typescript
import { createServer, type Server } from "node:http";
import { pathToFileURL } from "node:url";
import { createApp } from "./app.js";
import { loadEnvironment, loadRepositoryEnvFile } from "./config/env.js";
import type { Environment } from "./config/env.js";
import { createLesson04Runtime } from "./runtime.js";
import { createLesson05Runtime } from "./runtime.js";
import {
  createLesson07OpenRouterRuntime,
  createLesson08OpenRouterRuntime,
  createLesson09OpenRouterRuntime,
  type Lesson04Runtime,
  type Lesson05OpenRouterRuntime,
  type Lesson07OpenRouterEnvironment,
  type Lesson07OpenRouterRuntime,
  type Lesson07OpenRouterRuntimeOptions,
  type Lesson08OpenRouterRuntime,
  type Lesson08OpenRouterRuntimeOptions,
  type Lesson09OpenRouterRuntime,
} from "./runtime.js";
import { loadAgentModelConfiguration } from "./config/agent-model.js";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import { RagAssistant, Retriever } from "./services/rag-assistant.js";

export interface Lesson04ServerHandle {
  server: Server;
  close(): Promise<void>;
}

export type Lesson05ServerHandle = Lesson04ServerHandle;
export type Lesson07ServerHandle = Lesson04ServerHandle;
export type Lesson08ServerHandle = Lesson04ServerHandle;
export type Lesson09ServerHandle = Lesson04ServerHandle;

type RuntimeFactory = (environment: Environment) => Promise<Lesson04Runtime>;

export async function startLesson04Server(
  environment: Environment,
  createRuntime: RuntimeFactory = createLesson04Runtime,
): Promise<Lesson04ServerHandle> {
  const runtime = await createRuntime(environment);
  const server = createServer(createApp(runtime.dependencies));
  let startupErrorHandler: ((error: Error) => void) | undefined;

  try {
    const listening = new Promise<void>((resolve, reject) => {
      startupErrorHandler = reject;
      server.once("listening", resolve);
      server.once("error", startupErrorHandler);
    });

    server.listen(environment.PORT);
    await listening;
  } catch (error: unknown) {
    if (startupErrorHandler) {
      server.off("error", startupErrorHandler);
    }

    await closeHttpServer(server).catch(() => undefined);
    await runtime.close().catch(() => undefined);
    const errorCode =
      typeof error === "object" && error !== null && "code" in error
        ? String(error.code)
        : undefined;

    if (errorCode === "EADDRINUSE") {
      throw new Error(`Порт ${environment.PORT} уже зайнятий іншим процесом.`);
    }

    throw new Error("Не вдалося запустити HTTP сервер.");
  }

  if (startupErrorHandler) {
    server.off("error", startupErrorHandler);
  }

  let closePromise: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closePromise ??= (async () => {
      const failures: unknown[] = [];

      try {
        await closeHttpServer(server);
      } catch (error: unknown) {
        failures.push(error);
      }

      try {
        await runtime.close();
      } catch (error: unknown) {
        failures.push(error);
      }

      if (failures.length > 0) {
        throw new Error("Не вдалося коректно закрити Lesson 04 runtime.");
      }
    })();

    return closePromise;
  };

  server.on("error", (error: unknown) => {
    console.error("Помилка HTTP сервера.", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
    void close().catch(() => {
      process.exitCode = 1;
    });
  });

  return { server, close };
}

export function startLesson05Server(
  environment: Environment,
  createRuntime: (
    environment: Environment,
  ) => Promise<Lesson05OpenRouterRuntime> = createLesson05Runtime,
): Promise<Lesson05ServerHandle> {
  return startLesson04Server(environment, createRuntime);
}

export function startLesson06Server(
  environment: Environment,
  createRuntime: (
    environment: Environment,
  ) => Promise<Lesson05OpenRouterRuntime> = createLesson05Runtime,
): Promise<Lesson05ServerHandle> {
  return startLesson04Server(environment, async (runtimeEnvironment): Promise<Lesson04Runtime> => {
    const runtime = await createRuntime(runtimeEnvironment);
    const ragAssistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      runtime.conversationManager,
    );
    const lesson06Runtime = {
      ...runtime,
      dependencies: {
        ...runtime.dependencies,
        ragAssistant,
      },
    };

    return lesson06Runtime as Lesson04Runtime;
  });
}

type Lesson07RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson07OpenRouterRuntimeOptions,
) => Promise<Lesson07OpenRouterRuntime>;

export function startLesson07Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson07RuntimeFactory = createLesson07OpenRouterRuntime,
  options: Lesson07OpenRouterRuntimeOptions = {},
): Promise<Lesson07ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

type Lesson08RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson08OpenRouterRuntimeOptions,
) => Promise<Lesson08OpenRouterRuntime>;

export function startLesson08Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson08RuntimeFactory = createLesson08OpenRouterRuntime,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson08ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

type Lesson09RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson08OpenRouterRuntimeOptions,
) => Promise<Lesson09OpenRouterRuntime>;

export function startLesson09Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson09RuntimeFactory = createLesson09OpenRouterRuntime,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson09ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

async function closeHttpServer(server: Server): Promise<void> {
  if (!server.listening) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
    server.closeAllConnections();
  });
}

async function main(): Promise<void> {
  loadRepositoryEnvFile();
  const environment = loadEnvironment(process.env);
  const handle = await startLesson09Server(environment, createLesson09OpenRouterRuntime, {
    agentModelConfiguration: loadAgentModelConfiguration(process.env),
    trace: (event) => {
      console.log(JSON.stringify(event));
    },
  });

  console.log(
    `Report Workflow, Document, Tool, MCP, Memory, RAG, Agent Loop та Agents SDK (OpenRouter) API працює на http://localhost:${environment.PORT}`,
  );

  const shutdown = (): void => {
    void handle.close().catch((error: unknown) => {
      console.error("Не вдалося коректно закрити Lesson 08 runtime.", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      process.exitCode = 1;
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

function isDirectExecution(): boolean {
  const entrypoint = process.argv[1];
  if (entrypoint === undefined) return false;
  const expectedUrl = pathToFileURL(entrypoint).href;
  const moduleUrl = new URL(import.meta.url);
  moduleUrl.search = "";
  moduleUrl.hash = "";

  return process.platform === "win32"
    ? moduleUrl.href.toLocaleLowerCase("en-US") === expectedUrl.toLocaleLowerCase("en-US")
    : moduleUrl.href === expectedUrl;
}

if (isDirectExecution()) {
  void main().catch((error: unknown) => {
    console.error("Не вдалося запустити сервер.", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
  });
}
```

## Крок 3. Додати live-перевірки, demo та тести

### evals/live-agents-sdk-catalog.ts

**Файл:** `$lessonRoot/evals/live-agents-sdk-catalog.ts`

Перевіряє OpenRouter catalog contract як окремий optional online gate.

```typescript
import { loadRepositoryEnvFile } from "../src/config/env.js";
import { loadAgentModelConfiguration } from "../src/config/agent-model.js";
import { REPORT_MODEL_SOURCE } from "../src/runtime.js";

const MODELS_API_URL = "https://openrouter.ai/api/v1/models";
const REQUIRED_PARAMETERS = [
  "tools",
  "tool_choice",
  "reasoning",
  "response_format",
  "structured_outputs",
] as const;
// Catalogs may keep the legacy capability label while requests use the current wire field.
const COMPLETION_TOKEN_PARAMETERS = ["max_completion_tokens", "max_tokens"] as const;
const CANONICAL_MODEL = "~deepseek/deepseek-v4-flash-latest";

interface OpenRouterCatalogModel {
  id: string;
  alias_target?: {
    name?: string;
    slug?: string;
  } | null;
  context_length?: number | null;
  expiration_date?: string | null;
  pricing?: {
    prompt?: string;
    completion?: string;
    input_cache_read?: string;
  };
  architecture?: {
    input_modalities?: string[];
    output_modalities?: string[];
  };
  supported_parameters?: string[];
  top_provider?: {
    context_length?: number | null;
    max_completion_tokens?: number | null;
  };
}

interface OpenRouterCatalogResponse {
  data?: OpenRouterCatalogModel[];
}

interface ModelCatalogResult {
  checkedAt: string;
  model: string;
  aliasTarget: string | null;
  promptPricePerToken: number | null;
  completionPricePerToken: number | null;
  cacheReadPricePerToken: number | null;
  textInput: boolean;
  textOutput: boolean;
  missingParameters: string[];
  contextLength: number | null;
  maxCompletionTokens: number | null;
  expirationDate: string | null;
  passed: boolean;
}

export async function verifyModelCatalog(
  model: string,
  fetchImplementation: typeof fetch = fetch,
): Promise<ModelCatalogResult> {
  const response = await fetchImplementation(MODELS_API_URL, {
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`OpenRouter Models API повернув HTTP ${response.status}.`);
  }

  const payload = (await response.json()) as OpenRouterCatalogResponse;
  const entry = payload.data?.find((candidate) => candidate.id === model);

  if (entry === undefined) {
    throw new Error(`Модель ${model} відсутня в актуальному OpenRouter catalog.`);
  }

  const parameters = new Set(entry.supported_parameters ?? []);
  const missingParameters: string[] = REQUIRED_PARAMETERS.filter(
    (parameter) => !parameters.has(parameter),
  );
  if (!COMPLETION_TOKEN_PARAMETERS.some((parameter) => parameters.has(parameter))) {
    missingParameters.push("max_completion_tokens (or legacy max_tokens)");
  }
  const promptPricePerToken = parseCatalogPrice(entry.pricing?.prompt);
  const completionPricePerToken = parseCatalogPrice(entry.pricing?.completion);
  const cacheReadPricePerToken = parseCatalogPrice(entry.pricing?.input_cache_read);
  const textInput = entry.architecture?.input_modalities?.includes("text") === true;
  const textOutput = entry.architecture?.output_modalities?.includes("text") === true;
  const expirationDate = entry.expiration_date ?? null;
  const notExpired = expirationDate === null || new Date(expirationDate).getTime() > Date.now();
  const aliasTarget = entry.alias_target?.slug ?? null;
  const canonicalAliasIsValid =
    model !== CANONICAL_MODEL ||
    (aliasTarget !== null && aliasTarget.startsWith("deepseek/deepseek-v4-flash-"));

  return {
    checkedAt: new Date().toISOString(),
    model,
    aliasTarget,
    promptPricePerToken,
    completionPricePerToken,
    cacheReadPricePerToken,
    textInput,
    textOutput,
    missingParameters,
    contextLength: entry.context_length ?? null,
    maxCompletionTokens: entry.top_provider?.max_completion_tokens ?? null,
    expirationDate,
    passed:
      promptPricePerToken !== null &&
      completionPricePerToken !== null &&
      textInput &&
      textOutput &&
      missingParameters.length === 0 &&
      notExpired &&
      canonicalAliasIsValid,
  };
}

function parseCatalogPrice(value: string | undefined): number | null {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }

  const price = Number(value);
  return Number.isFinite(price) && price >= 0 ? price : null;
}

loadRepositoryEnvFile();
const configuration = loadAgentModelConfiguration(process.env);
const results: ModelCatalogResult[] = [];

results.push(await verifyModelCatalog(configuration.model));

console.log(
  JSON.stringify(
    {
      modelSource: REPORT_MODEL_SOURCE,
      models: results,
      responsesRouting: {
        supported: true,
        requireParameters: true,
      },
    },
    null,
    2,
  ),
);
const passed = configuration.model === CANONICAL_MODEL && results.every((result) => result.passed);
console.log(`${passed ? "PASS" : "FAIL"} OpenRouter Agents SDK catalog contract`);

if (!passed) {
  process.exitCode = 1;
}
```

### evals/run-agents-sdk-live.ts

**Файл:** `$lessonRoot/evals/run-agents-sdk-live.ts`

Запускає окрему live evaluation команду; вона не входить до звичайного offline acceptance.

```typescript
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
```

### src/demo-agents-sdk.ts

**Файл:** `$lessonRoot/src/demo-agents-sdk.ts`

Надає окремий demo entry point.

```typescript
import { runLiveScenario } from "../evals/run-agents-sdk-live.js";

const { passed } = await runLiveScenario();

if (!passed) {
  process.exitCode = 1;
}
```

### tests/agents-sdk-report.test.ts

**Файл:** `$lessonRoot/tests/agents-sdk-report.test.ts`

Перевіряє service-level handoff, guardrail, session і approval behavior.

```typescript
import { InputGuardrailTripwireTriggered } from "@openai/agents";
import { describe, expect, it, vi } from "vitest";
import {
  AgentsSdkReportService,
  InMemoryPublishedReportStore,
  PendingApprovalConflictError,
  PendingApprovalIndeterminateError,
  PendingApprovalNotFoundError,
  ReportReviewLimitReachedError,
  createReportAgentGraph,
  type ReportAgentGraph,
  type PublishedReportStore,
} from "../src/services/agents-sdk-report.js";
import {
  RecordedReportWorkflow,
  ROUTER_CONTEXT_CONTRACT,
  ROUTER_CONTEXT_MARKER,
  ROUTER_CONTRACT_REQUIRED_SUBSTRINGS,
  ScriptedReportModel,
  createRecordedReport,
  hasRouterContract,
} from "../src/testing/scripted-report-model.js";
import type {
  ReportWorkflowResult,
  ReportWorkflowService,
} from "../src/services/report-workflow.js";

const topic = "OpenAI Agents SDK у навчальних проєктах";

function createService(publisher: PublishedReportStore = new InMemoryPublishedReportStore()): {
  service: AgentsSdkReportService;
  model: ScriptedReportModel;
  workflow: RecordedReportWorkflow;
} {
  const model = new ScriptedReportModel(topic);
  const workflow = new RecordedReportWorkflow(topic);
  const service = new AgentsSdkReportService({
    reportWorkflow: workflow,
    publisher,
    model,
    maxOutputTokens: 200,
  });

  return { service, model, workflow };
}

describe("AgentsSdkReportService", () => {
  it("повторює схвалення з тим самим runId після збою runner до запису", async () => {
    const publisher = new InMemoryPublishedReportStore();
    const save = vi.spyOn(publisher, "save");
    const { service } = createService(publisher);
    const pending = await service.start(`ЗВІТ: ${topic}`, "session-retry-save");
    if (pending.status !== "approval_required")
      throw new Error("Очікувався approval interruption.");
    const runner = (service as unknown as { graph: ReportAgentGraph }).graph.runner;
    vi.spyOn(runner, "run").mockRejectedValueOnce(new Error("збій runner до виконання tool"));

    await expect(service.decide(pending.runId, true)).rejects.toThrow(
      "збій runner до виконання tool",
    );
    await expect(service.decide(pending.runId, false)).rejects.toBeInstanceOf(
      PendingApprovalConflictError,
    );
    const completed = await service.decide(pending.runId, true);

    expect(completed.status).toBe("completed");
    expect(save).toHaveBeenCalledOnce();
  });

  it("після помилки відхилення повторює той самий reject без публікації", async () => {
    let rejecting = false;
    const scripted = new ScriptedReportModel(topic);
    const model = new Proxy(scripted, {
      get(target, property, receiver) {
        if (property === "getResponse") {
          return async (...args: Parameters<ScriptedReportModel["getResponse"]>) => {
            if (rejecting) {
              rejecting = false;
              throw new Error("помилка після відхилення");
            }
            return target.getResponse(...args);
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const save = vi.fn<PublishedReportStore["save"]>();
    const service = new AgentsSdkReportService({
      reportWorkflow: new RecordedReportWorkflow(topic),
      publisher: { save, get: async () => undefined },
      model,
      maxOutputTokens: 200,
    });
    const pending = await service.start(`ЗВІТ: ${topic}`, "session-retry-reject");
    if (pending.status !== "approval_required")
      throw new Error("Очікувався approval interruption.");

    rejecting = true;
    await expect(service.decide(pending.runId, false)).rejects.toThrow("помилка після відхилення");
    const completed = await service.decide(pending.runId, false);

    expect(completed.status).toBe("completed");
    if (completed.status === "completed") expect(completed.published).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it("не виконує save вдруге, якщо runner упав після успішної публікації", async () => {
    let saveCalls = 0;
    let published = false;
    let failAfterSave = true;
    const scripted = new ScriptedReportModel(topic);
    const model = new Proxy(scripted, {
      get(target, property, receiver) {
        if (property === "getResponse") {
          return async (...args: Parameters<ScriptedReportModel["getResponse"]>) => {
            if (published && failAfterSave) {
              failAfterSave = false;
              throw new Error("помилка runner після save");
            }
            return target.getResponse(...args);
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const publisher: PublishedReportStore = {
      save: async () => {
        saveCalls += 1;
        published = true;
      },
      get: async () => createRecordedReport(topic),
    };
    const service = new AgentsSdkReportService({
      reportWorkflow: new RecordedReportWorkflow(topic),
      publisher,
      model,
      maxOutputTokens: 200,
    });
    const pending = await service.start(`ЗВІТ: ${topic}`, "session-save-before-runner-fail");
    if (pending.status !== "approval_required")
      throw new Error("Очікувався approval interruption.");

    await expect(service.decide(pending.runId, true)).rejects.toThrow("помилка runner після save");
    const completed = await service.decide(pending.runId, true);

    expect(completed.status).toBe("completed");
    expect(saveCalls).toBe(1);
  });

  it("повторює лише форматування, якщо publisher.get впав після завершення runner", async () => {
    let saveCalls = 0;
    let getCalls = 0;
    const publisher: PublishedReportStore = {
      save: async () => {
        saveCalls += 1;
      },
      get: async () => {
        getCalls += 1;
        if (getCalls === 1) throw new Error("помилка читання після save");
        return createRecordedReport(topic);
      },
    };
    const { service } = createService(publisher);
    const pending = await service.start(`ЗВІТ: ${topic}`, "session-retry-formatting");
    if (pending.status !== "approval_required")
      throw new Error("Очікувався approval interruption.");
    const runner = (service as unknown as { graph: ReportAgentGraph }).graph.runner;
    const run = vi.spyOn(runner, "run");

    await expect(service.decide(pending.runId, true)).rejects.toThrow("помилка читання після save");
    const runnerCallsAfterCompletion = run.mock.calls.length;
    const completed = await service.decide(pending.runId, true);

    expect(completed.status).toBe("completed");
    expect(run).toHaveBeenCalledTimes(runnerCallsAfterCompletion);
    expect(saveCalls).toBe(1);
    expect(getCalls).toBe(2);
  });

  it("зберігає runId в невизначеному стані після неоднозначного save і не повторює запис", async () => {
    let saveCalls = 0;
    const publisher: PublishedReportStore = {
      save: async () => {
        saveCalls += 1;
        throw new Error("невідомо, чи збережено звіт");
      },
      get: async () => undefined,
    };
    const { service } = createService(publisher);
    const pending = await service.start(`ЗВІТ: ${topic}`, "session-indeterminate-save");
    if (pending.status !== "approval_required")
      throw new Error("Очікувався approval interruption.");

    await expect(service.decide(pending.runId, true)).rejects.toBeInstanceOf(
      PendingApprovalIndeterminateError,
    );
    await expect(service.decide(pending.runId, true)).rejects.toBeInstanceOf(
      PendingApprovalIndeterminateError,
    );
    await expect(service.decide(pending.runId, false)).rejects.toBeInstanceOf(
      PendingApprovalIndeterminateError,
    );
    expect(saveCalls).toBe(1);
  });

  it("серіалізує паралельні та змінені рішення й зберігає незалежні runId", async () => {
    let enterSave!: () => void;
    let releaseSave!: () => void;
    const saveEntered = new Promise<void>((resolve) => {
      enterSave = resolve;
    });
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const save = vi.fn(async () => {
      enterSave();
      await saveGate;
    });
    const publisher: PublishedReportStore = { save, get: async () => createRecordedReport(topic) };
    const { service } = createService(publisher);
    const first = await service.start(`ЗВІТ: ${topic}`, "session-parallel-1");
    const second = await service.start(`ЗВІТ: ${topic}`, "session-parallel-2");
    if (first.status !== "approval_required" || second.status !== "approval_required") {
      throw new Error("Очікувалися два approval interruptions.");
    }

    const firstDecision = service.decide(first.runId, true);
    await saveEntered;
    await expect(service.decide(first.runId, true)).rejects.toBeInstanceOf(
      PendingApprovalConflictError,
    );
    await expect(service.decide(first.runId, false)).rejects.toBeInstanceOf(
      PendingApprovalConflictError,
    );
    releaseSave();
    expect((await firstDecision).status).toBe("completed");
    expect(save).toHaveBeenCalledOnce();

    await expect(service.decide(first.runId, true)).rejects.toBeInstanceOf(
      PendingApprovalNotFoundError,
    );
    expect((await service.decide(second.runId, false)).status).toBe("completed");
    expect(save).toHaveBeenCalledOnce();
  });

  it("не staging-ить limit_reached і не запускає publish або повторний workflow", async () => {
    const publisher = {
      save: vi.fn<PublishedReportStore["save"]>(),
      get: vi.fn<PublishedReportStore["get"]>(async () => undefined),
    } satisfies PublishedReportStore;
    let workflowCalls = 0;
    const workflow: ReportWorkflowService = {
      run: async (): Promise<ReportWorkflowResult> => {
        workflowCalls += 1;
        return {
          ...createRecordedReport(topic),
          status: "limit_reached",
        };
      },
    };
    const model = new ScriptedReportModel(topic);
    const service = new AgentsSdkReportService({
      reportWorkflow: workflow,
      publisher,
      model,
      maxOutputTokens: 200,
    });

    await expect(service.start(`ЗВІТ: ${topic}`, "session-limit")).rejects.toBeInstanceOf(
      ReportReviewLimitReachedError,
    );
    expect(workflowCalls).toBe(1);
    expect(model.calls).toHaveLength(2);
    expect(publisher.save).not.toHaveBeenCalled();
  });

  it("staging-ить approved report і публікує лише після approval", async () => {
    const publisher = {
      save: vi.fn<PublishedReportStore["save"]>(),
      get: vi.fn<PublishedReportStore["get"]>(async () => createRecordedReport(topic)),
    } satisfies PublishedReportStore;
    const workflow: ReportWorkflowService = {
      run: async (): Promise<ReportWorkflowResult> => ({
        ...createRecordedReport(topic),
        status: "approved",
      }),
    };
    const model = new ScriptedReportModel(topic);
    const service = new AgentsSdkReportService({
      reportWorkflow: workflow,
      publisher,
      model,
      maxOutputTokens: 200,
    });

    const pending = await service.start(`ЗВІТ: ${topic}`, "session-approved");

    expect(pending.status).toBe("approval_required");
    if (pending.status !== "approval_required") {
      throw new Error("Очікувався approval interruption.");
    }

    const completed = await service.decide(pending.runId, true);

    expect(completed.status).toBe("completed");
    if (completed.status === "completed") {
      expect(completed.published).toBe(true);
    }
    expect(publisher.save).toHaveBeenCalledOnce();
  });

  it("виконує handoff і не запускає write-tool до human approval", async () => {
    const reports = new Map();
    const publisher: PublishedReportStore = {
      save: vi.fn(async (reportId, report) => {
        reports.set(reportId, report);
      }),
      get: vi.fn(async (reportId) => reports.get(reportId)),
    };
    const { service, model, workflow } = createService(publisher);

    const pending = await service.start(`ЗВІТ: ${topic}`, "session-approval");

    expect(pending.status).toBe("approval_required");
    if (pending.status !== "approval_required") {
      throw new Error("Очікувався approval interruption.");
    }

    expect(pending.approvals).toEqual([
      {
        toolName: "publish_report",
        reportId: expect.stringMatching(/^report-/),
        topic,
        sourceCount: 2,
      },
    ]);
    expect(pending.lastAgent).toBe("report_specialist");
    expect(model.handoffObserved).toBe(true);
    expect(workflow.callCount).toBe(1);
    expect(publisher.save).not.toHaveBeenCalled();

    const completed = await service.decide(pending.runId, true);

    expect(completed.status).toBe("completed");
    if (completed.status !== "completed") {
      throw new Error("Run не відновився після approval.");
    }

    expect(completed.published).toBe(true);
    expect(completed.report?.topic).toBe(topic);
    expect(completed.lastAgent).toBe("report_specialist");
    expect(publisher.save).toHaveBeenCalledOnce();
  });

  it("повторно використовує MemorySession для наступного turn", async () => {
    const { service, model, workflow } = createService();
    const pending = await service.start(`ЗВІТ: ${topic}`, "session-memory");

    if (pending.status !== "approval_required") {
      throw new Error("Очікувався approval interruption.");
    }

    const completed = await service.decide(pending.runId, true);
    const followUp = await service.start("КОНТЕКСТ: назвати попередню тему", "session-memory");

    expect(followUp.status).toBe("completed");
    if (followUp.status !== "completed") {
      throw new Error("Follow-up turn не завершився.");
    }

    expect(followUp.lastAgent).toBe("report_router");
    expect(followUp.finalOutput).toContain(topic);
    expect(followUp.finalOutput).not.toContain(ROUTER_CONTEXT_MARKER);
    expect(model.sessionHistoryObserved).toBe(true);
    expect(workflow.callCount).toBe(1);
    expect(await service.getSessionItemCount("session-memory")).toBeGreaterThan(2);
    if (completed.status === "completed") {
      expect(completed.metrics.modelCallCount + followUp.metrics.modelCallCount).toBe(
        model.calls.length,
      );
    }
  });

  it("блокує apparent OpenAI API key до першого model call", async () => {
    const { service, model, workflow } = createService();

    await expect(
      service.start("ЗВІТ: OPENAI_API_KEY=sk-example_secret_123", "session-guardrail-openai"),
    ).rejects.toBeInstanceOf(InputGuardrailTripwireTriggered);
    expect(model.calls).toHaveLength(0);
    expect(workflow.callCount).toBe(0);
  });

  it("блокує apparent OpenRouter API key до першого model call", async () => {
    const { service, model, workflow } = createService();

    await expect(
      service.start(
        "ЗВІТ: OPENROUTER_API_KEY=sk-or-v1-example_secret_123",
        "session-guardrail-openrouter",
      ),
    ).rejects.toBeInstanceOf(InputGuardrailTripwireTriggered);
    expect(model.calls).toHaveLength(0);
    expect(workflow.callCount).toBe(0);
  });

  it("reject не виконує write-tool", async () => {
    const save = vi.fn<PublishedReportStore["save"]>();
    const publisher: PublishedReportStore = {
      save,
      get: async () => undefined,
    };
    const { service } = createService(publisher);
    const pending = await service.start(`ЗВІТ: ${topic}`, "session-reject");

    if (pending.status !== "approval_required") {
      throw new Error("Очікувався approval interruption.");
    }

    const completed = await service.decide(pending.runId, false);

    expect(completed.status).toBe("completed");
    if (completed.status === "completed") {
      expect(completed.published).toBe(false);
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("відхиляє невідомий або вже опрацьований runId", async () => {
    const { service } = createService();

    await expect(service.decide("missing", true)).rejects.toBeInstanceOf(
      PendingApprovalNotFoundError,
    );
  });

  it("ізолює tool surface спеціаліста та вимикає sensitive trace payloads", () => {
    const model = new ScriptedReportModel(topic);
    const graph = createReportAgentGraph({
      model,
      maxOutputTokens: 200,
    });

    expect(graph.rootAgent.tools).toHaveLength(0);
    expect(graph.rootAgent.handoffs).toHaveLength(1);
    expect(graph.specialistAgent.tools.map((candidate) => candidate.name)).toEqual([
      "prepare_report",
      "publish_report",
    ]);
    expect(graph.runner.config.traceIncludeSensitiveData).toBe(false);
    expect(graph.runner.config.workflowName).toBe("Lesson 09 report agent");
  });

  it("router відповідає на контекстний follow-up без handoff за природним контрактом", async () => {
    const model = new ScriptedReportModel(topic);
    const graph = createReportAgentGraph({
      model,
      maxOutputTokens: 200,
    });
    const instructions =
      typeof graph.rootAgent.instructions === "string"
        ? graph.rootAgent.instructions
        : (graph.rootAgent.instructions as unknown as string[]).join(" ");

    expect(hasRouterContract(instructions)).toBe(true);
    for (const substring of ROUTER_CONTRACT_REQUIRED_SUBSTRINGS) {
      expect(instructions).toContain(substring);
    }
    expect(instructions).toContain(ROUTER_CONTEXT_CONTRACT);
    expect(instructions).not.toContain(ROUTER_CONTEXT_MARKER);

    const workflow = new RecordedReportWorkflow(topic);
    const service = new AgentsSdkReportService({
      reportWorkflow: workflow,
      publisher: new InMemoryPublishedReportStore(),
      model,
      maxOutputTokens: 200,
    });
    const pending = await service.start(`ЗВІТ: ${topic}`, "session-router-contract");

    if (pending.status !== "approval_required") {
      throw new Error("Очікувався approval interruption.");
    }

    const completed = await service.decide(pending.runId, true);
    const handoffBeforeFollowUp = model.handoffObserved;
    const callsBeforeFollowUp = model.calls.length;
    const followUp = await service.start(
      "КОНТЕКСТ: назвати попередню тему",
      "session-router-contract",
    );

    expect(followUp.status).toBe("completed");
    if (followUp.status !== "completed") {
      throw new Error("Follow-up не завершився.");
    }

    expect(followUp.lastAgent).toBe("report_router");
    expect(followUp.finalOutput).toContain(topic);
    expect(followUp.finalOutput).not.toContain(ROUTER_CONTEXT_MARKER);
    expect(workflow.callCount).toBe(1);
    expect(model.calls.length).toBe(callsBeforeFollowUp + 1);
    expect(model.calls[model.calls.length - 1]?.agent).toBe("router");
    expect(handoffBeforeFollowUp).toBe(true);
    if (completed.status === "completed") {
      expect(completed.metrics.modelCallCount + followUp.metrics.modelCallCount).toBe(
        model.calls.length,
      );
    }
  });
});
```

### tests/agents-sdk-app.test.ts

**Файл:** `$lessonRoot/tests/agents-sdk-app.test.ts`

Перевіряє HTTP маршрути, status codes і збереження попереднього API.

```typescript
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { DocumentAi } from "../src/services/document-ai.js";
import type {
  ReportWorkflowResult,
  ReportWorkflowService,
} from "../src/services/report-workflow.js";
import { createApp } from "../src/app.js";
import {
  AgentsSdkReportService,
  InMemoryPublishedReportStore,
  type ReportAgentGraph,
  PendingApprovalNotFoundError,
  type ReportAgentService,
  type ReportAgentTurn,
} from "../src/services/agents-sdk-report.js";
import { createRecordedReport, ScriptedReportModel } from "../src/testing/scripted-report-model.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Не використовується в цьому тесті.");
  },
  async *streamSummary() {
    return;
  },
};

const topic = "OpenAI Agents SDK";
const report = createRecordedReport(topic);
const pendingTurn: ReportAgentTurn = {
  status: "approval_required",
  runId: "run-123",
  sessionId: "session-1",
  approvals: [{ toolName: "publish_report" }],
  lastAgent: "report_specialist",
  metrics: {
    modelCallCount: 3,
    inputTokens: 30,
    outputTokens: 15,
    totalTokens: 45,
    durationMs: 10,
  },
};
const completedTurn: ReportAgentTurn = {
  status: "completed",
  sessionId: "session-1",
  finalOutput: "Звіт опубліковано.",
  lastAgent: "report_specialist",
  published: true,
  reportId: "report-123",
  report,
  metrics: {
    modelCallCount: 4,
    inputTokens: 40,
    outputTokens: 20,
    totalTokens: 60,
    durationMs: 15,
  },
};

async function startServer(options: {
  reportAgent?: ReportAgentService;
  reportWorkflow?: ReportWorkflowService;
}): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApp({
    ai: documentAi,
    ...(options.reportAgent === undefined ? {} : { reportAgent: options.reportAgent }),
    ...(options.reportWorkflow === undefined ? {} : { reportWorkflow: options.reportWorkflow }),
  });
  const server: Server = app.listen(0);
  await once(server, "listening");
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    },
  };
}

async function postJson(baseUrl: string, path: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Lesson 09 app", () => {
  it("повторює HTTP-рішення з тим самим runId після безпечного збою до публікації", async () => {
    const publisher = new InMemoryPublishedReportStore();
    const save = vi.spyOn(publisher, "save");
    const model = new ScriptedReportModel(topic);
    const service = new AgentsSdkReportService({
      reportWorkflow: { run: async () => report },
      publisher,
      model,
      maxOutputTokens: 200,
    });
    const server = await startServer({ reportAgent: service });

    try {
      const started = await postJson(server.baseUrl, "/api/agents/report", {
        message: "Створити звіт",
        sessionId: "http-retry-before-write",
      });
      const pending = (await started.json()) as { runId: string };
      const runner = (service as unknown as { graph: ReportAgentGraph }).graph.runner;
      vi.spyOn(runner, "run").mockRejectedValueOnce(new Error("збій runner до tool"));

      const failed = await postJson(
        server.baseUrl,
        `/api/agents/report/${pending.runId}/decision`,
        { approved: true },
      );
      const retried = await postJson(
        server.baseUrl,
        `/api/agents/report/${pending.runId}/decision`,
        { approved: true },
      );

      expect(started.status).toBe(202);
      expect(failed.status).toBe(502);
      await expect(failed.json()).resolves.toMatchObject({ error: { code: "AGENTS_SDK_ERROR" } });
      expect(retried.status).toBe(200);
      await expect(retried.json()).resolves.toMatchObject({ status: "completed" });
      expect(save).toHaveBeenCalledOnce();
    } finally {
      await server.close();
    }
  });

  it("повертає HTTP 409 для неоднозначного save і не повторює його", async () => {
    let saveCalls = 0;
    const model = new ScriptedReportModel(topic);
    const service = new AgentsSdkReportService({
      reportWorkflow: { run: async () => report },
      publisher: {
        save: async () => {
          saveCalls += 1;
          throw new Error("результат запису невідомий");
        },
        get: async () => undefined,
      },
      model,
      maxOutputTokens: 200,
    });
    const server = await startServer({ reportAgent: service });

    try {
      const started = await postJson(server.baseUrl, "/api/agents/report", {
        message: "Створити звіт",
        sessionId: "http-indeterminate-write",
      });
      const pending = (await started.json()) as { runId: string };
      const first = await postJson(server.baseUrl, `/api/agents/report/${pending.runId}/decision`, {
        approved: true,
      });
      const retry = await postJson(server.baseUrl, `/api/agents/report/${pending.runId}/decision`, {
        approved: true,
      });

      expect(started.status).toBe(202);
      expect(first.status).toBe(409);
      await expect(first.json()).resolves.toMatchObject({
        error: { code: "APPROVAL_INDETERMINATE" },
      });
      expect(retry.status).toBe(409);
      await expect(retry.json()).resolves.toMatchObject({
        error: { code: "APPROVAL_INDETERMINATE" },
      });
      expect(saveCalls).toBe(1);
    } finally {
      await server.close();
    }
  });

  it("зберігає route Заняття 8 і додає HTTP approval flow", async () => {
    const runReportWorkflow = vi.fn(async (): Promise<ReportWorkflowResult> => report);
    const start = vi.fn(async () => pendingTurn);
    const decide = vi.fn(async () => completedTurn);
    const server = await startServer({
      reportWorkflow: { run: runReportWorkflow },
      reportAgent: { start, decide },
    });

    try {
      const previousRoute = await postJson(server.baseUrl, "/api/workflow/report", {
        message: topic,
      });
      const startResponse = await postJson(server.baseUrl, "/api/agents/report", {
        message: `Створити звіт про ${topic}`,
        sessionId: "session-1",
      });
      const decisionResponse = await postJson(
        server.baseUrl,
        "/api/agents/report/run-123/decision",
        { approved: true },
      );

      expect(previousRoute.status).toBe(200);
      expect(startResponse.status).toBe(202);
      expect(decisionResponse.status).toBe(200);
      expect(runReportWorkflow).toHaveBeenCalledOnce();
      expect(start).toHaveBeenCalledOnce();
      expect(decide).toHaveBeenCalledWith("run-123", true);
    } finally {
      await server.close();
    }
  });

  it("валідує sessionId до запуску агента", async () => {
    const start = vi.fn(async () => pendingTurn);
    const server = await startServer({
      reportAgent: { start, decide: async () => completedTurn },
    });

    try {
      const response = await postJson(server.baseUrl, "/api/agents/report", {
        message: "Створити звіт",
        sessionId: "invalid session id",
      });

      expect(response.status).toBe(400);
      expect(start).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });

  it("повертає 404 для невідомого approval runId", async () => {
    const reportAgent: ReportAgentService = {
      start: async () => pendingTurn,
      decide: async () => {
        throw new PendingApprovalNotFoundError();
      },
    };
    const server = await startServer({ reportAgent });

    try {
      const response = await postJson(server.baseUrl, "/api/agents/report/missing/decision", {
        approved: true,
      });

      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "APPROVAL_NOT_FOUND" },
      });
    } finally {
      await server.close();
    }
  });

  it("повертає 409 для limit_reached без небезпечного повторного запуску", async () => {
    let workflowCalls = 0;
    const workflow: ReportWorkflowService = {
      run: async (): Promise<ReportWorkflowResult> => {
        workflowCalls += 1;
        return { ...report, status: "limit_reached" };
      },
    };
    const publisher = new InMemoryPublishedReportStore();
    const save = vi.spyOn(publisher, "save");
    const model = new ScriptedReportModel(topic);
    const reportAgent = new AgentsSdkReportService({
      reportWorkflow: workflow,
      publisher,
      model,
      maxOutputTokens: 200,
    });
    const server = await startServer({ reportAgent });

    try {
      const response = await postJson(server.baseUrl, "/api/agents/report", {
        message: "Створити звіт",
        sessionId: "session-limit",
      });

      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toEqual({
        error: {
          code: "REPORT_REVIEW_LIMIT_REACHED",
          message: "Reviewer не схвалив звіт у встановленій кількості спроб.",
        },
      });
      expect(workflowCalls).toBe(1);
      expect(model.calls).toHaveLength(2);
      expect(save).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });
});
```

### tests/agents-sdk-evals.test.ts

**Файл:** `$lessonRoot/tests/agents-sdk-evals.test.ts`

Перевіряє deterministic eval cases.

```typescript
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateAgentsSdkCases } from "../evals/evaluate-agents-sdk.js";
import {
  LIVE_CANONICAL_TOPIC,
  LiveSyntheticReportWorkflow,
  formatLiveErrorMessage,
  matchesLiveRequestedTopic,
  matchesSemanticTopic,
  sanitizeLiveErrorMessage,
} from "../evals/run-agents-sdk-live.js";

describe("Agents SDK offline evals", () => {
  it("проходить усі recorded сценарії без мережевих запитів", async () => {
    const results = await evaluateAgentsSdkCases();

    expect(results).toHaveLength(6);
    expect(results.every((result) => result.passed)).toBe(true);
  });
});

describe("semantic topic matcher", () => {
  it("приймає літеральний AI у навчанні", () => {
    expect(matchesSemanticTopic("AI у навчанні L09_CTX_PROOF")).toBe(true);
    expect(matchesSemanticTopic("ai у навчанні")).toBe(true);
  });

  it("приймає парафраз штучного інтелекту в навчанні", () => {
    expect(matchesSemanticTopic("використання штучного інтелекту в навчанні L09_CTX_PROOF")).toBe(
      true,
    );
    expect(matchesSemanticTopic("ВИКОРИСТАННЯ ШТУЧНОГО ІНТЕЛЕКТУ В НАВЧАННІ")).toBe(true);
  });

  it("відхиляє непов'язану тему", () => {
    expect(matchesSemanticTopic("погода в Києві")).toBe(false);
    expect(matchesSemanticTopic("квантова фізика")).toBe(false);
  });
});

describe("live synthetic workflow canonicalization", () => {
  it("каналізує довільну тему інструмента до фіксованого маркера і рахує один виклик", async () => {
    const variedTopics = [
      "штучний інтелект у навчанні",
      "AI у навчанні з іншими словами",
      "квантова фізика для дітей",
      "довільна тема 123",
    ];

    for (const topic of variedTopics) {
      const workflow = new LiveSyntheticReportWorkflow();
      const result = await workflow.run(topic);
      expect(result.topic).toBe(LIVE_CANONICAL_TOPIC);
      expect(result.topic).toBe("AI у навчанні L09_CTX_PROOF");
      expect(result.topic).toContain("L09_CTX_PROOF");
      expect(workflow.callCount).toBe(1);
      expect(workflow.receivedTopics).toEqual([topic]);
    }
  });

  it("повторні виклики завжди повертають канонічну тему і накопичують лічильник", async () => {
    const workflow = new LiveSyntheticReportWorkflow();
    const first = await workflow.run("перша тема");
    const second = await workflow.run("друга тема з іншим формулюванням");
    expect(first.topic).toBe(LIVE_CANONICAL_TOPIC);
    expect(second.topic).toBe(LIVE_CANONICAL_TOPIC);
    expect(workflow.callCount).toBe(2);
    expect(workflow.receivedTopics).toEqual(["перша тема", "друга тема з іншим формулюванням"]);
  });

  it("окремо перевіряє релевантність фактичного tool argument", () => {
    expect(matchesLiveRequestedTopic("L09_CTX_PROOF")).toBe(true);
    expect(matchesLiveRequestedTopic("штучний інтелект у навчанні")).toBe(true);
    expect(matchesLiveRequestedTopic("квантова фізика для дітей")).toBe(false);
  });
});

describe("live error sanitization", () => {
  it("форматує помилку з секретом без витоку секрету чи стеку", () => {
    const secret = "sk-live_secret_12345678";
    const error = new Error(`boom ${secret} OPENAI_API_KEY=${secret} OPENROUTER_API_KEY=${secret}`);
    error.stack = `Error: boom ${secret}\n    at someFunction (file.ts:10:5)\n    at stack with ${secret}`;
    const formatted = formatLiveErrorMessage(error);
    expect(formatted).not.toContain(secret);
    expect(formatted).not.toContain("sk-live");
    expect(formatted).not.toContain("OPENAI_API_KEY");
    expect(formatted).not.toContain("OPENROUTER_API_KEY");
    expect(formatted).not.toContain("at someFunction");
    expect(formatted).not.toContain("file.ts");
    expect(formatted).toContain("[REDACTED]");
  });

  it("санітизує об'єкт помилки з секретними властивостями без витоку", () => {
    const secret = "sk-or-v1-abcdef12345678";
    const errorObj = {
      message: `failed ${secret}`,
      apiKey: secret,
      stack: `stack ${secret}\n    at hidden`,
    };
    const formatted = formatLiveErrorMessage(errorObj as unknown as Error);
    expect(formatted).not.toContain(secret);
    expect(formatted).not.toContain("sk-or");
    expect(formatted).not.toContain("stack");
    expect(formatted).not.toContain("at hidden");
  });

  it("не серіалізує невідомий error object без текстового message", () => {
    const secret = "sk-or-v1-objectsecret12345678";
    const formatted = formatLiveErrorMessage({ apiKey: secret, stack: `at hidden ${secret}` });
    expect(formatted).toBe("Live run failed");
    expect(formatted).not.toContain(secret);
  });

  it("sanitizeLiveErrorMessage видаляє секрети і не повертає стек", () => {
    const raw = `error OPENAI_API_KEY=sk-test12345678 and sk-anotherSecret123\n at foo`;
    const sanitized = sanitizeLiveErrorMessage(raw);
    expect(sanitized).not.toContain("sk-test");
    expect(sanitized).not.toContain("sk-another");
    expect(sanitized).not.toContain("OPENAI_API_KEY");
    expect(sanitized).not.toContain("at foo");
    expect(sanitized).toContain("[REDACTED]");
  });
});

const entrypointMocks = vi.hoisted(() => ({
  loadRepositoryEnvFile: vi.fn(),
  loadEnvironment: vi.fn(),
  createRuntime: vi.fn(),
  Service: vi.fn(),
}));

const originalArgv = [...process.argv];
const originalExitCode = process.exitCode;

function mockLiveEntrypointDependencies(): void {
  vi.doMock("../src/config/env.js", () => ({
    loadRepositoryEnvFile: entrypointMocks.loadRepositoryEnvFile,
    loadEnvironment: entrypointMocks.loadEnvironment,
  }));
  vi.doMock("../src/runtime.js", () => ({
    createLesson09OpenRouterRuntime: entrypointMocks.createRuntime,
    REPORT_MODEL_SOURCE: "test runtime",
  }));
  vi.doMock("@openai/agents", () => ({
    OpenAIResponsesModel: class MockOpenAIResponsesModel {},
  }));
  vi.doMock("../src/services/agents-sdk-report.js", () => ({
    AgentsSdkReportService: entrypointMocks.Service,
  }));
}

function configureFailedOfflineScenario(): void {
  entrypointMocks.loadEnvironment.mockReturnValue({
    OPENROUTER_REASONING_EFFORT: "low",
    OPENROUTER_MAX_OUTPUT_TOKENS: 100,
  });
  entrypointMocks.createRuntime.mockResolvedValue({
    agentsModelConfiguration: { model: "offline-test-model" },
    openai: { responses: { create: vi.fn() } },
    close: vi.fn(),
  });

  const metrics = { inputTokens: 2, outputTokens: 1, modelCallCount: 0, durationMs: 1 };
  const completed = {
    status: "completed",
    published: true,
    finalOutput: "AI у навчанні L09_CTX_PROOF",
    metrics,
    lastAgent: "report_specialist",
  };
  const followUp = {
    status: "completed",
    finalOutput: "AI у навчанні L09_CTX_PROOF",
    metrics,
    lastAgent: "report_router",
  };
  entrypointMocks.Service.mockImplementation(function MockService() {
    let startCount = 0;
    return {
      start: vi.fn(async () => {
        startCount += 1;
        return startCount === 1
          ? {
              status: "approval_required",
              runId: "offline-run",
              lastAgent: "report_specialist",
              approvals: [{ toolName: "publish_report" }],
            }
          : followUp;
      }),
      decide: vi.fn(async () => completed),
    };
  });
}

describe("live entrypoint", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
  });

  afterEach(() => {
    process.argv = [...originalArgv];
    process.exitCode = originalExitCode;
    vi.restoreAllMocks();
    vi.resetAllMocks();
    vi.resetModules();
    vi.doUnmock("../src/config/env.js");
    vi.doUnmock("../src/runtime.js");
    vi.doUnmock("@openai/agents");
    vi.doUnmock("../src/services/agents-sdk-report.js");
    vi.doUnmock("../evals/run-agents-sdk-live.js");
  });

  it("runs once for its actual filename and sanitizes failures", async () => {
    process.argv[1] = "C:/offline/lesson/evals/run-agents-sdk-live.ts";
    mockLiveEntrypointDependencies();
    entrypointMocks.loadEnvironment.mockImplementation(() => {
      throw new Error("OPENROUTER_API_KEY=sk-test-secret-value");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await import("../evals/run-agents-sdk-live.js");

    expect(entrypointMocks.loadRepositoryEnvFile).toHaveBeenCalledTimes(1);
    expect(entrypointMocks.loadEnvironment).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
    expect(error).toHaveBeenCalledWith("[REDACTED]");
    expect(error.mock.calls.flat().join(" ")).not.toContain("sk-test-secret-value");
  });

  it("does not run the scenario when imported by another module", async () => {
    process.argv[1] = "C:/offline/lesson/tests/other.test.ts";
    mockLiveEntrypointDependencies();

    await import("../evals/run-agents-sdk-live.js");

    expect(entrypointMocks.loadRepositoryEnvFile).not.toHaveBeenCalled();
    expect(entrypointMocks.loadEnvironment).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(originalExitCode);
  });

  it("lets the demo invoke the scenario exactly once", async () => {
    process.argv[1] = "C:/offline/lesson/src/demo-agents-sdk.ts";
    const runLiveScenario = vi.fn(async () => ({ passed: true, modelCalls: [] }));
    vi.doMock("../evals/run-agents-sdk-live.js", () => ({ runLiveScenario }));

    await import("../src/demo-agents-sdk.js");

    expect(runLiveScenario).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(originalExitCode);
  });

  it("sets a failing exit code when the scenario returns passed=false", async () => {
    process.argv[1] = "C:/offline/lesson/evals/run-agents-sdk-live.ts";
    mockLiveEntrypointDependencies();
    configureFailedOfflineScenario();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await import("../evals/run-agents-sdk-live.js");

    expect(entrypointMocks.loadRepositoryEnvFile).toHaveBeenCalledTimes(1);
    expect(entrypointMocks.Service).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
    expect(error).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join(" ")).toContain("FAIL Lesson 09 OpenRouter live Agents SDK");
  });
});
```

### tests/openrouter-model-settings.test.ts

**Файл:** `$lessonRoot/tests/openrouter-model-settings.test.ts`

Перевіряє Responses adapter без fallback list.

```typescript
import { OpenAIResponsesModel, type ModelRequest } from "@openai/agents";
import type OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { createReportAgentGraph } from "../src/services/agents-sdk-report.js";
import { ScriptedReportModel } from "../src/testing/scripted-report-model.js";

class TestableResponsesModel extends OpenAIResponsesModel {
  public buildRequest(request: ModelRequest, stream = false) {
    return this._buildResponsesCreateRequest(request, stream);
  }
}

describe("OpenRouter ModelSettings and Responses contract", () => {
  it("використовує одну модель для обох агентів і не додає модельні списки", () => {
    const model = new ScriptedReportModel("test topic");
    const graph = createReportAgentGraph({
      model,
      maxOutputTokens: 1600,
      reasoningEffort: "low",
    });

    for (const agent of [graph.rootAgent, graph.specialistAgent]) {
      expect(agent.model).toBe(model);
      expect(agent.modelSettings.maxTokens).toBe(1600);
      expect(agent.modelSettings.store).toBe(false);
      expect(agent.modelSettings.reasoning).toEqual({ effort: "low" });
      expect(agent.modelSettings.retry).toEqual({ maxRetries: 0 });
      expect(agent.modelSettings.providerData).toEqual({
        provider: {
          require_parameters: true,
        },
      });
    }
  });

  it("транслює modelSettings у Responses requestData без мережевих запитів", () => {
    const fakeClient = {} as unknown as OpenAI;
    const modelInstance = new TestableResponsesModel(
      fakeClient,
      "~deepseek/deepseek-v4-flash-latest",
    );

    const modelRequest: ModelRequest = {
      systemInstructions: "Role: report specialist",
      input: "Підготувати звіт",
      tools: [],
      handoffs: [],
      outputType: "text",
      tracing: false,
      modelSettings: {
        maxTokens: 1600,
        store: false,
        reasoning: {
          effort: "low",
        },
        retry: {
          maxRetries: 0,
        },
        providerData: {
          provider: {
            require_parameters: true,
          },
        },
      },
    };

    const built = modelInstance.buildRequest(modelRequest, false);

    expect(built.requestData.model).toBe("~deepseek/deepseek-v4-flash-latest");
    expect(JSON.stringify(built.requestData)).not.toContain('"models"');
    expect(built.requestData.provider).toEqual({ require_parameters: true });
    expect(built.requestData.reasoning).toEqual({ effort: "low" });
    expect(built.requestData.store).toBe(false);
    expect(built.requestData.max_output_tokens).toBe(1600);
    expect(built.requestData.stream).toBe(false);
  });

  it("не передає інший model list у providerData", () => {
    const model = new ScriptedReportModel("test topic");
    const graph = createReportAgentGraph({
      model,
      maxOutputTokens: 800,
    });

    expect(graph.rootAgent.modelSettings.providerData).toEqual({
      provider: {
        require_parameters: true,
      },
    });
  });
});
```

### scripts/smoke-agents-sdk.ts

**Файл:** `$lessonRoot/scripts/smoke-agents-sdk.ts`

Перевіряє локальний HTTP lifecycle на deterministic model.

```typescript
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DocumentAi } from "../src/services/document-ai.js";
import { createApp } from "../src/app.js";
import { AgentsSdkReportService, type ReportAgentTurn } from "../src/services/agents-sdk-report.js";
import {
  RecordedReportWorkflow,
  ScriptedReportModel,
} from "../src/testing/scripted-report-model.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Document AI не використовується в local smoke.");
  },
  async *streamSummary() {
    return;
  },
};

const topic = "OpenAI Agents SDK у навчальних проєктах";
const model = new ScriptedReportModel(topic);
const reportWorkflow = new RecordedReportWorkflow(topic);
const reportAgent = new AgentsSdkReportService({
  reportWorkflow,
  model,
  maxOutputTokens: 200,
});

const app = createApp({
  ai: documentAi,
  reportWorkflow,
  reportAgent,
});

const server: Server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const port = (server.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  const healthResponse = await fetch(`${baseUrl}/health`);
  if (healthResponse.status !== 200) {
    throw new Error(`Health route повернув статус ${healthResponse.status}.`);
  }

  const workflowResponse = await fetch(`${baseUrl}/api/workflow/report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: topic }),
  });
  if (workflowResponse.status !== 200) {
    throw new Error(`Prior workflow route повернув статус ${workflowResponse.status}.`);
  }

  const invalidInputResponse = await fetch(`${baseUrl}/api/agents/report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: topic, sessionId: "invalid session id" }),
  });
  if (invalidInputResponse.status !== 400) {
    throw new Error(`Invalid input очікував 400, отримано ${invalidInputResponse.status}.`);
  }

  const unknownRunResponse = await fetch(`${baseUrl}/api/agents/report/missing-run-id/decision`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approved: true }),
  });
  if (unknownRunResponse.status !== 404) {
    throw new Error(`Unknown run decision очікував 404, отримано ${unknownRunResponse.status}.`);
  }

  const startResponse = await fetch(`${baseUrl}/api/agents/report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: `ЗВІТ: ${topic}`, sessionId: "smoke-session" }),
  });
  if (startResponse.status !== 202) {
    throw new Error(`Start report route очікував 202, отримано ${startResponse.status}.`);
  }
  const pending = (await startResponse.json()) as ReportAgentTurn;

  if (pending.status !== "approval_required") {
    throw new Error("Smoke scenario не отримав approval interruption.");
  }

  if (pending.approvals.some((approval) => approval.toolName !== "publish_report")) {
    throw new Error("Smoke scenario отримав неочікуваний approval tool.");
  }

  const decisionResponse = await fetch(`${baseUrl}/api/agents/report/${pending.runId}/decision`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approved: true }),
  });
  if (decisionResponse.status !== 200) {
    throw new Error(`Decision route очікував 200, отримано ${decisionResponse.status}.`);
  }
  const completed = (await decisionResponse.json()) as ReportAgentTurn;

  if (completed.status !== "completed" || !completed.published) {
    throw new Error("Smoke scenario не опублікував звіт після approval.");
  }

  const followUpResponse = await fetch(`${baseUrl}/api/agents/report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      message: "КОНТЕКСТ: назвати попередню тему",
      sessionId: "smoke-session",
    }),
  });
  if (followUpResponse.status !== 200) {
    throw new Error(`Follow-up turn очікував 200, отримано ${followUpResponse.status}.`);
  }
  const followUp = (await followUpResponse.json()) as ReportAgentTurn;

  if (
    followUp.status !== "completed" ||
    !followUp.finalOutput.includes(topic) ||
    !model.sessionHistoryObserved
  ) {
    throw new Error("Smoke scenario не підтвердив session context.");
  }

  const tracing = reportAgent.getTracingConfiguration();

  if (tracing.traceIncludeSensitiveData !== false) {
    throw new Error("Smoke scenario виявив небезпечну tracing configuration.");
  }

  console.log("PASS health=200, prior-workflow=200");
  console.log("PASS invalid-input=400, unknown-decision=404");
  console.log("PASS handoff -> tool -> approval (202) -> resume (200) -> session follow-up (200)");
  console.log(`PASS lastAgent=${completed.lastAgent}`);
  console.log("PASS traceIncludeSensitiveData=false");
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}
```

## Крок 4. Перевірити replay

Після створення нових файлів і оновлення трьох файлів інтеграції запускайте команди з кореня репозиторію. На кожному етапі звіряйте кількість пройдених, невдалих, очікуваних та пропущених перевірок.

1. Continuity: `yarn verify:lesson09:openrouter:continuity`.
2. Solution tests: `yarn test:lesson09:openrouter:solution`.
3. Recorded eval: `yarn eval:lesson09:openrouter:solution`.
4. HTTP lifecycle: `yarn smoke:lesson09:openrouter:sdk`.
5. Completion/build checks: `yarn check:lesson09:openrouter:solution`.
6. Після завершення виконайте `yarn student:test 09 openrouter`, `yarn student:eval 09 openrouter` і `yarn student:check 09 openrouter`. Це перевірки кандидатної копії; не підміняйте їх канонічним solution gate.

Ці тести, evals і smoke мають лишатися offline. Catalog/live provider check окремий та не замінює локальні gates. Не запускайте dev:solution для перемикання state під час replay.

## Межі завершеної роботи

Lesson09 зміни не переписують успадкований процес, не додають резервні моделі, не змінюють попередні маршрути й не додають промислове сховище чи керування доступом. Після успішного повторного проходження збережіть fixture та запишіть фактичні підсумки окремо від додаткової перевірки каталогу моделей або live-запиту.

## Відновлення рішення для звіту Agents SDK

Цей протокол стосується лише `POST /api/agents/report/:runId/decision` збереженого approval `publish_report`. Він не змінює окремий PostgreSQL-процес погодження запису каталогу в Lessons 13–15. Після HTTP `202` очікуване рішення залишається пов’язаним із тим самим `runId` до завершення run. Якщо runner завершується помилкою до першого запису, API повертає HTTP `502` з кодом `AGENTS_SDK_ERROR`; повторіть `POST /api/agents/report/<той самий runId>/decision` з тим самим значенням, наприклад `{ "approved": true }` – не створюйте новий run і не змінюйте рішення. Перше прийняте рішення фіксує вибір: протилежне рішення або паралельний запит, поки перше ще виконується, повертає HTTP `409` з кодом `APPROVAL_CONFLICT`. Після успішного завершення старий `runId` вже використаний і повертає HTTP `404`.

Якщо виклик збереження звіту завершився помилкою, API повертає HTTP `409` з кодом `APPROVAL_INDETERMINATE`, бо невідомо, чи запис відбувся. Цей стан зберігає `runId`, але блокує будь-який наступний запис; навіть протилежне значення `approved` повертає `APPROVAL_INDETERMINATE`. Звірте `reportId` і наявний результат вручну, перш ніж вирішувати, що робити далі. Не надсилайте автоматично ще один запит запису. Якщо звіт уже збережено, а пізніший крок runner упав, повтор того самого рішення не виконує `save` вдруге. Зберігання сесій, очікуваних рішень і публікацій лишається в межах процесу; це не гарантія постійного сховища чи exactly-once виконання.
