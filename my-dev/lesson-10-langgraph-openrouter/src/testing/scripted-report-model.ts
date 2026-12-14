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
