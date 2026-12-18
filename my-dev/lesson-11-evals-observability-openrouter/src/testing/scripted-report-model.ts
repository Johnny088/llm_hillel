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
    const turn = readScriptedTurn(request.input);
    const isSpecialist = request.systemInstructions?.includes("Role: report specialist") === true;
    const agent = isSpecialist ? "specialist" : "router";

    this.calls.push({
      agent,
      handoffCount: request.handoffs.length,
      toolNames: request.tools.map((candidate) => candidate.name),
    });

    return isSpecialist
      ? this.respondAsSpecialist(request, turn)
      : this.respondAsRouter(request, turn);
  }

  public async *getStreamedResponse(_request: ModelRequest): AsyncIterable<StreamEvent> {
    throw new Error("ScriptedReportModel підтримує лише non-streaming offline runs.");
  }

  private respondAsRouter(request: ModelRequest, turn: ScriptedTurn): ModelResponse {
    if (/^\s*КОНТЕКСТ(?:\s*:|\s|$)/iu.test(turn.userText)) {
      if (!hasRouterContract(request.systemInstructions)) {
        return this.handoff(request);
      }

      const priorTopic = turn.previousTopic;
      this.sessionHistoryObserved = priorTopic !== undefined;
      return this.createResponse([
        assistant(
          priorTopic === undefined ? "Попередня тема відсутня." : `Попередня тема: ${priorTopic}.`,
        ),
      ]);
    }

    if (
      /^\s*ДОВІДКА(?:\s*:|\s|$)/iu.test(turn.userText) ||
      (turn.userText.trimEnd().endsWith("?") && !extractReportTopic(turn.userText))
    ) {
      return this.createResponse([
        assistant("Report assistant створює цитовані звіти та просить approval перед публікацією."),
      ]);
    }

    return this.handoff(request);
  }

  private handoff(request: ModelRequest): ModelResponse {
    const target = request.handoffs[0];
    if (target === undefined) {
      throw new Error("Scripted router не отримав handoff definition.");
    }
    this.handoffObserved = true;
    return this.createResponse([this.createFunctionCall(target.toolName, {})]);
  }

  private respondAsSpecialist(request: ModelRequest, turn: ScriptedTurn): ModelResponse {
    if (turn.toolResults.includes("publish_report")) {
      return this.createResponse([
        assistant("Підготовку завершено. Результат публікації отримано."),
      ]);
    }

    if (turn.toolResults.includes("prepare_report")) {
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

    return this.createResponse([
      this.createFunctionCall(prepareTool.name, {
        topic: extractReportTopic(turn.userText) ?? this.topic,
      }),
    ]);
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

interface ScriptedTurn {
  userText: string;
  previousTopic: string | undefined;
  toolResults: string[];
}

function readScriptedTurn(input: ModelRequest["input"]): ScriptedTurn {
  const turn: ScriptedTurn = { userText: "", previousTopic: undefined, toolResults: [] };
  if (typeof input === "string") return { ...turn, userText: input };

  for (const item of input) {
    if ("role" in item && item.role === "user") {
      turn.previousTopic = extractReportTopic(turn.userText) ?? turn.previousTopic;
      turn.userText =
        typeof item.content === "string"
          ? item.content
          : item.content
              .flatMap((part) => (part.type === "input_text" ? [part.text] : []))
              .join(" ");
      // Результати попереднього запиту не керують інструментами нового запуску.
      turn.toolResults = [];
    } else if (item.type === "function_call_result") {
      turn.toolResults.push(item.name);
    }
  }
  return turn;
}

function extractReportTopic(text: string): string | undefined {
  const match =
    /^\s*ЗВІТ\s*:\s*(.+?)\s*$/iu.exec(text) ??
    /^\s*Підготуй(?:\s+і\s+опублікуй)?\s+звіт\s+про\s+(.+?)[.!?]?\s*$/iu.exec(text);
  return match?.[1]?.trim() || undefined;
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
