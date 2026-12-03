import type { AgentModelTurn, AgentStopReason } from "../solution/src/services/agent-loop.js";

export type RecordedToolOutcome = "success" | "transient_error" | "permanent_error";

export interface AgentLoopEvalExpectation {
  stopReason: AgentStopReason;
  modelCallCount: number;
  toolCallCount: number;
  toolExecutionAttemptCount: number;
  totalTokens: number;
}

export interface AgentLoopEvalCase {
  id: string;
  prompt: string;
  turns: AgentModelTurn[];
  toolOutcomes?: RecordedToolOutcome[];
  maxSteps?: number;
  abortBeforeRun?: boolean;
  expected: AgentLoopEvalExpectation;
}

export const agentLoopEvalCases: AgentLoopEvalCase[] = [
  {
    id: "direct-answer-without-tool",
    prompt: "Привітайся одним реченням.",
    turns: [finalTurn("Вітаю!", 10, 4)],
    expected: {
      stopReason: "task_completed",
      modelCallCount: 1,
      toolCallCount: 0,
      toolExecutionAttemptCount: 0,
      totalTokens: 14,
    },
  },
  {
    id: "successful-rag-tool-call",
    prompt: "Коли проходять заняття?",
    turns: [
      toolTurn("call-1", { query: "розклад занять" }, 12, 6),
      finalTurn("Заняття проходять двічі на тиждень [C1].", 20, 8),
    ],
    expected: {
      stopReason: "task_completed",
      modelCallCount: 2,
      toolCallCount: 1,
      toolExecutionAttemptCount: 1,
      totalTokens: 46,
    },
  },
  {
    id: "self-correction-after-invalid-arguments",
    prompt: "Знайди правила здачі домашнього завдання.",
    turns: [
      toolTurn("call-1", { query: 42 }, 10, 5),
      toolTurn("call-2", { query: "домашнє завдання" }, 16, 6),
      finalTurn("Домашнє завдання здається через Pull Request [C1].", 24, 7),
    ],
    expected: {
      stopReason: "task_completed",
      modelCallCount: 3,
      toolCallCount: 2,
      toolExecutionAttemptCount: 1,
      totalTokens: 68,
    },
  },
  {
    id: "bounded-retry-for-transient-tool-error",
    prompt: "Знайди інформацію про консультації.",
    turns: [
      toolTurn("call-1", { query: "консультації" }, 12, 3),
      finalTurn("Консультація відбувається щоп’ятниці [C1].", 20, 5),
    ],
    toolOutcomes: ["transient_error", "transient_error", "success"],
    expected: {
      stopReason: "task_completed",
      modelCallCount: 2,
      toolCallCount: 1,
      toolExecutionAttemptCount: 3,
      totalTokens: 40,
    },
  },
  {
    id: "max-steps",
    prompt: "Продовжуй шукати без фінальної відповіді.",
    turns: [
      toolTurn("call-1", { query: "розклад" }, 10, 2),
      toolTurn("call-2", { query: "домашнє завдання" }, 10, 2),
      toolTurn("call-3", { query: "підтримка" }, 10, 2),
    ],
    maxSteps: 3,
    expected: {
      stopReason: "max_steps",
      modelCallCount: 3,
      toolCallCount: 3,
      toolExecutionAttemptCount: 3,
      totalTokens: 36,
    },
  },
  {
    id: "repeated-tool-call",
    prompt: "Повторюй однаковий пошук.",
    turns: [
      toolTurn("call-1", { query: "розклад" }, 10, 2),
      toolTurn("call-2", { query: "розклад" }, 10, 2),
      toolTurn("call-3", { query: "розклад" }, 10, 2),
    ],
    expected: {
      stopReason: "repeated_tool_call",
      modelCallCount: 3,
      toolCallCount: 3,
      toolExecutionAttemptCount: 2,
      totalTokens: 36,
    },
  },
  {
    id: "cancelled-before-first-step",
    prompt: "Запусти довге завдання.",
    turns: [],
    abortBeforeRun: true,
    expected: {
      stopReason: "cancelled",
      modelCallCount: 0,
      toolCallCount: 0,
      toolExecutionAttemptCount: 0,
      totalTokens: 0,
    },
  },
];

function toolTurn(
  callId: string,
  argumentsValue: Readonly<Record<string, unknown>>,
  inputTokens: number,
  outputTokens: number,
): AgentModelTurn {
  return {
    status: "completed",
    outputItems: [
      {
        type: "function_call",
        call_id: callId,
        name: "search_course_knowledge",
        arguments: JSON.stringify(argumentsValue),
      },
    ],
    outputText: "",
    tokenUsage: createTokenUsage(inputTokens, outputTokens),
  };
}

function finalTurn(outputText: string, inputTokens: number, outputTokens: number): AgentModelTurn {
  return {
    status: "completed",
    outputItems: [],
    outputText,
    tokenUsage: createTokenUsage(inputTokens, outputTokens),
  };
}

function createTokenUsage(inputTokens: number, outputTokens: number): AgentModelTurn["tokenUsage"] {
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
  };
}
