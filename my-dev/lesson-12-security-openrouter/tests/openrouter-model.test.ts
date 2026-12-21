import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_OPENROUTER_MODEL } from "../src/config/openrouter.js";
import { loadAgentModelConfiguration } from "../src/config/agent-model.js";
import { AgentLoop } from "../src/services/agent-loop.js";
import {
  OpenRouterResponsesAgentModel,
  type OpenRouterModelTurnMetadata,
} from "../src/services/agent-loop.js";

const knowledgeTool = {
  type: "function",
  name: "search_course_knowledge",
  description: "Шукає синтетичну навчальну довідку.",
  parameters: {
    type: "object",
    properties: { query: { type: "string" } },
    required: ["query"],
    additionalProperties: false,
  },
  strict: true,
} as const;

describe("OpenRouter Agent Loop model adapter", () => {
  it("використовує одну модель Agent Loop з OPENROUTER_MODEL", () => {
    expect(loadAgentModelConfiguration({})).toEqual({ model: DEFAULT_OPENROUTER_MODEL });
    expect(DEFAULT_OPENROUTER_MODEL).toBe("~deepseek/deepseek-v4-flash-latest");
    expect(
      loadAgentModelConfiguration({
        OPENROUTER_MODEL: "course/agent-loop",
        OPENROUTER_MODEL_MAIN: "course/main",
      }),
    ).toEqual({ model: "course/agent-loop" });
    expect(loadAgentModelConfiguration({ OPENROUTER_MODEL_MAIN: "course/main" })).toEqual({
      model: DEFAULT_OPENROUTER_MODEL,
    });
  });

  it("надсилає Responses API request через налаштований OpenRouter client", async () => {
    const create = vi.fn().mockResolvedValue({
      status: "completed",
      model: "deepseek/deepseek-v4-flash-0731",
      output: [
        {
          type: "function_call",
          id: "fc_1",
          call_id: "call_1",
          name: "search_course_knowledge",
          arguments: '{"query":"дедлайн"}',
          status: "completed",
        },
      ],
      output_text: "Факт про курс 【C1†source】.",
      usage: {
        input_tokens: 20,
        output_tokens: 5,
        total_tokens: 25,
        cost: 0,
      },
    });
    const client = { responses: { create } } as unknown as OpenAI;
    const turns: OpenRouterModelTurnMetadata[] = [];
    const model = new OpenRouterResponsesAgentModel(
      client,
      {
        modelName: DEFAULT_OPENROUTER_MODEL,
        maxOutputTokens: 800,
        onTurn: (metadata) => turns.push(metadata),
      },
      [knowledgeTool],
    );
    const controller = new AbortController();

    const turn = await model.create(
      [
        {
          role: "user",
          content: "Знайди дедлайн навчального домашнього завдання.",
        },
      ],
      controller.signal,
    );

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: DEFAULT_OPENROUTER_MODEL,
        input: expect.any(Array),
        tools: [knowledgeTool],
        parallel_tool_calls: false,
        max_output_tokens: 800,
        store: false,
      }),
      expect.objectContaining({
        signal: controller.signal,
        headers: { "X-OpenRouter-Metadata": "enabled" },
      }),
    );
    const request = create.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(request).not.toHaveProperty("models");
    expect(turn).toMatchObject({
      status: "completed",
      outputText: "Факт про курс [C1].",
      tokenUsage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 },
    });
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      requestedModel: DEFAULT_OPENROUTER_MODEL,
      resolvedModel: "deepseek/deepseek-v4-flash-0731",
      providerReportedCostUsd: 0,
    });
  });

  it("returns a controlled model error without sending a second request or another model", async () => {
    const providerDetail = "private provider response and key";
    const create = vi.fn().mockRejectedValue(new Error(providerDetail));
    const client = { responses: { create } } as unknown as OpenAI;
    const model = new OpenRouterResponsesAgentModel(
      client,
      { modelName: "course/agent-loop", maxOutputTokens: 800 },
      [],
    );
    const loop = new AgentLoop(model, []);

    const result = await loop.run("Поясни правило курсу.");

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ model: "course/agent-loop" }),
      expect.objectContaining({ headers: { "X-OpenRouter-Metadata": "enabled" } }),
    );
    const request = create.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(request).not.toHaveProperty("models");
    expect(result).toMatchObject({
      status: "stopped",
      stopReason: "model_error",
      text: "Не вдалося отримати коректну відповідь моделі.",
      metrics: { modelCallCount: 1 },
    });
    expect(JSON.stringify(result)).not.toContain(providerDetail);
  });
});
