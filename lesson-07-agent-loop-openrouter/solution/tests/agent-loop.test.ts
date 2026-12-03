import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";
import { evaluateAgentLoopCases } from "../evals/evaluate-agent-loop.js";
import {
  AgentLoop,
  AgentToolError,
  MAX_STEPS_MESSAGE,
  type AgentToolExecutionContext,
  type AgentModelClient,
  type AgentTool,
} from "../src/services/agent-loop.js";

describe("Agent Loop", () => {
  it("проходить offline evals для кроків, tool calls, retries, cancellation і token usage", async () => {
    const results = await evaluateAgentLoopCases();

    expect(results).toHaveLength(7);
    expect(results.every((result) => result.passed)).toBe(true);
  });

  it.each([
    {
      name: "відсутній output",
      mutateInput: (input: OpenAI.Responses.ResponseInputItem[]) =>
        input.filter((item) => item.type !== "function_call_output"),
    },
    {
      name: "неправильний call_id",
      mutateInput: (input: OpenAI.Responses.ResponseInputItem[]) =>
        input.map((item) =>
          item.type === "function_call_output" ? { ...item, call_id: "wrong-call-id" } : item,
        ),
    },
    {
      name: "неочікуваний output",
      mutateInput: (input: OpenAI.Responses.ResponseInputItem[]) =>
        input.map((item) =>
          item.type === "function_call_output"
            ? {
                ...item,
                output: JSON.stringify({
                  status: "ok",
                  matches: [{ text: "Unexpected recorded output." }],
                }),
              }
            : item,
        ),
    },
  ])("відхиляє recorded observation, якщо $name", async ({ mutateInput }) => {
    const results = await evaluateAgentLoopCases(undefined, { mutateInput });
    const successful = results.find((result) => result.id === "successful-rag-tool-call");

    expect(successful?.passed).toBe(false);
    expect(successful?.result.stopReason).toBe("model_error");
  });

  it("повертає визначене повідомлення після max steps", async () => {
    const results = await evaluateAgentLoopCases();
    const maxSteps = results.find((result) => result.id === "max-steps");

    expect(maxSteps?.result.stopReason).toBe("max_steps");
    expect(maxSteps?.result.text).toBe(MAX_STEPS_MESSAGE);
    expect(maxSteps?.result.metrics.modelCallCount).toBe(3);
  });

  it("рахує runtime retries окремо від model iterations і tool calls", async () => {
    const results = await evaluateAgentLoopCases();
    const retry = results.find((result) => result.id === "bounded-retry-for-transient-tool-error");
    const stepWithTool = retry?.result.trace.find(
      (event) => event.type === "agent_step" && event.tools.length > 0,
    );

    expect(retry?.result.metrics).toMatchObject({
      modelCallCount: 2,
      toolCallCount: 1,
      toolExecutionAttemptCount: 3,
    });
    expect(stepWithTool).toMatchObject({
      type: "agent_step",
      tools: [
        {
          status: "succeeded",
          attempts: 3,
          retryCount: 2,
        },
      ],
    });
  });

  it("trace містить лише safe arguments і не містить hidden chain-of-thought", async () => {
    const results = await evaluateAgentLoopCases();
    const successful = results.find((result) => result.id === "successful-rag-tool-call");
    const serializedTrace = JSON.stringify(successful?.result.trace);

    expect(serializedTrace).toContain('"queryLength"');
    expect(serializedTrace).not.toContain("розклад занять");
    expect(serializedTrace).not.toContain("chain-of-thought");
    expect(serializedTrace).not.toContain("reasoning");
  });

  it("повертає validation observation моделі без виконання інструмента", async () => {
    const inputs: OpenAI.Responses.ResponseInputItem[][] = [];
    let turnIndex = 0;
    const modelClient: AgentModelClient = {
      create: async (input) => {
        inputs.push([...input]);
        turnIndex += 1;

        return turnIndex === 1
          ? {
              status: "completed",
              outputItems: [
                {
                  type: "function_call",
                  call_id: "call-invalid",
                  name: "search_course_knowledge",
                  arguments: JSON.stringify({ query: 42 }),
                },
              ],
              outputText: "",
              tokenUsage: { inputTokens: 10, outputTokens: 4, totalTokens: 14 },
            }
          : {
              status: "completed",
              outputItems: [],
              outputText: "Аргументи виправлено.",
              tokenUsage: { inputTokens: 12, outputTokens: 5, totalTokens: 17 },
            };
      },
    };
    const execute = vi.fn(async () => ({ output: "unused" }));
    const tool: AgentTool = {
      name: "search_course_knowledge",
      idempotent: true,
      definition: {
        type: "function",
        name: "search_course_knowledge",
        description: "Навчальний пошук.",
        parameters: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
          additionalProperties: false,
        },
        strict: true,
      },
      validateArguments: () => ({
        success: false,
        message: "query має бути непорожнім рядком.",
      }),
      execute,
    };
    const loop = new AgentLoop(modelClient, [tool], { maxSteps: 2, retryDelayMs: 0 });

    const result = await loop.run("Знайди правила курсу.");

    expect(result.stopReason).toBe("task_completed");
    expect(execute).not.toHaveBeenCalled();
    expect(inputs[1]).toContainEqual({
      type: "function_call_output",
      call_id: "call-invalid",
      output: JSON.stringify({
        status: "error",
        code: "INVALID_TOOL_ARGUMENTS",
        message: "query має бути непорожнім рядком.",
      }),
    });
  });

  it("зупиняється, якщо model повертає результат після cancellation", async () => {
    const controller = new AbortController();
    let calls = 0;
    const modelClient: AgentModelClient = {
      create: async () => {
        calls += 1;
        controller.abort();
        return {
          status: "completed",
          outputItems: [],
          outputText: "Готово.",
          tokenUsage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
        };
      },
    };
    const loop = new AgentLoop(modelClient, [], { maxSteps: 2 });

    const result = await loop.run("Зупини виконання.", controller.signal);

    expect(result.stopReason).toBe("cancelled");
    expect(result.status).toBe("stopped");
    expect(result.metrics.modelCallCount).toBe(1);
    expect(calls).toBe(1);
  });

  it("зупиняється, якщо tool повертає результат після cancellation", async () => {
    const controller = new AbortController();
    let executeCalls = 0;
    const modelClient: AgentModelClient = {
      create: async () => ({
        status: "completed",
        outputItems: [
          {
            type: "function_call",
            call_id: "call-cancelled",
            name: "slow_tool",
            arguments: JSON.stringify({ value: "safe" }),
          },
        ],
        outputText: "",
        tokenUsage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
      }),
    };
    const tool: AgentTool = {
      name: "slow_tool",
      idempotent: true,
      definition: {
        type: "function",
        name: "slow_tool",
        description: "Тестовий інструмент.",
        parameters: {
          type: "object",
          properties: { value: { type: "string" } },
          required: ["value"],
          additionalProperties: false,
        },
        strict: true,
      },
      validateArguments: () => ({
        success: true,
        value: { value: "safe" },
        safeArguments: { valueLength: 4 },
      }),
      execute: async () => {
        executeCalls += 1;
        controller.abort();
        return { output: "should not continue" };
      },
    };
    const loop = new AgentLoop(modelClient, [tool], { maxSteps: 2 });

    const result = await loop.run("Виконай інструмент.", controller.signal);

    expect(result.stopReason).toBe("cancelled");
    expect(result.metrics.toolExecutionAttemptCount).toBe(1);
    expect(result.artifacts).toEqual([]);
    expect(executeCalls).toBe(1);
  });

  it("не продовжує цикл після non-completed Responses status", async () => {
    const modelClient: AgentModelClient = {
      create: async () => ({
        status: "incomplete",
        outputItems: [],
        outputText: "",
        tokenUsage: { inputTokens: 7, outputTokens: 1, totalTokens: 8 },
      }),
    };
    const loop = new AgentLoop(modelClient, [], { maxSteps: 3 });

    const result = await loop.run("Заверши відповідь.");

    expect(result.stopReason).toBe("incomplete_response");
    expect(result.metrics.modelCallCount).toBe(1);
    expect(result.metrics.tokenUsage.totalTokens).toBe(8);
  });

  it("keeps citation context stable during tool retries", async () => {
    let firstContext: AgentToolExecutionContext | undefined;
    const labels: string[] = [];
    const tool: AgentTool = {
      name: "retrying_tool",
      idempotent: true,
      definition: {
        type: "function",
        name: "retrying_tool",
        description: "Test tool.",
        parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
        strict: true,
      },
      validateArguments: () => ({ success: true, value: {}, safeArguments: {} }),
      execute: async (_arguments, _signal, context) => {
        if (!context) throw new Error("Expected execution context.");
        if (firstContext) expect(context).toBe(firstContext);
        else firstContext = context;
        labels.push(context.getCitationLabel("course-handbook.md", "course-handbook-schedule"));
        if (labels.length === 1) throw new AgentToolError("TEMPORARY", "Try again.", true);
        return { output: labels.at(-1) ?? "" };
      },
    };
    let turn = 0;
    const modelClient: AgentModelClient = {
      create: async () => {
        turn += 1;
        return turn === 1
          ? {
              status: "completed",
              outputItems: [
                {
                  type: "function_call",
                  call_id: "retry-call",
                  name: "retrying_tool",
                  arguments: "{}",
                },
              ],
              outputText: "",
              tokenUsage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
            }
          : {
              status: "completed",
              outputItems: [],
              outputText: "Done.",
              tokenUsage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
            };
      },
    };
    const loop = new AgentLoop(modelClient, [tool], { maxSteps: 2, maxToolAttempts: 2 });
    const result = await loop.run("Retry the tool.");
    expect(result.metrics.toolExecutionAttemptCount).toBe(2);
    expect(labels).toEqual(["C1", "C1"]);
  });
});
