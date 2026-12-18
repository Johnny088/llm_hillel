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
} from "../src/testing/scripted-10-report-model.js";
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
