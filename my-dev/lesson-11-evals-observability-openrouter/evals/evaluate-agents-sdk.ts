import { InputGuardrailTripwireTriggered } from "@openai/agents";
import {
  AgentsSdkReportService,
  type PublishedReportStore,
} from "../src/services/agents-sdk-report.js";
import {
  RecordedReportWorkflow,
  ROUTER_CONTEXT_MARKER,
  ScriptedReportModel,
} from "../src/testing/scripted-10-report-model.js";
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
