import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_OPENROUTER_MODEL, DEFAULT_REASONING_EFFORT } from "../src/config/openrouter.js";
import { loadAgentModelConfiguration } from "../src/config/agent-model.js";
import {
  OPENROUTER_WEB_SEARCH_TOOL,
  OPENROUTER_WRITER_RESPONSE_FORMAT_NAME,
  OPENROUTER_REVIEWER_RESPONSE_FORMAT_NAME,
  OpenRouterResearchWorker,
  OpenRouterWriterWorker,
  OpenRouterReviewerWorker,
  type OpenRouterReportModelCallMetadata,
} from "../src/services/openrouter-report-workers.js";
import type { ReviewerInput, WriterInput } from "../src/services/report-workflow.js";

function createMockClient(response: OpenAI.Responses.Response): {
  client: OpenAI;
  create: ReturnType<typeof vi.fn>;
} {
  const create = vi.fn().mockResolvedValue(response);

  return {
    client: { responses: { create } } as unknown as OpenAI,
    create,
  };
}

function createResponse(
  options: {
    status?: "completed" | "failed" | "incomplete";
    text?: string;
    annotations?: unknown[];
    model?: string;
    cost?: number;
    webSearchRequests?: number;
  } = {},
): OpenAI.Responses.Response {
  const annotations = options.annotations ?? [
    {
      type: "url_citation",
      title: "Primary source",
      url: "https://example.com/source",
    },
  ];

  return {
    id: "resp_test",
    object: "response",
    created_at: 1,
    status: options.status ?? "completed",
    error: null,
    incomplete_details: null,
    instructions: null,
    max_output_tokens: 200,
    model: options.model ?? "deepseek/deepseek-v4-flash-0731",
    output: [
      {
        type: "message",
        id: "msg_test",
        status: "completed",
        role: "assistant",
        content: [
          {
            type: "output_text",
            text: options.text ?? "Підтверджений факт.",
            annotations,
            logprobs: [],
          },
        ],
      },
    ],
    parallel_tool_calls: false,
    previous_response_id: null,
    reasoning: null,
    store: false,
    temperature: null,
    text: { format: { type: "text" } },
    tool_choice: "required",
    tools: [],
    top_p: null,
    truncation: "disabled",
    usage: {
      input_tokens: 20,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 8,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 28,
      cost: options.cost ?? 0.001,
      server_tool_use: {
        web_search_requests: options.webSearchRequests ?? 1,
      },
    },
    user: null,
    metadata: {},
    output_text: options.text ?? "Підтверджений факт.",
  } as unknown as OpenAI.Responses.Response;
}

describe("OpenRouter Report Workers", () => {
  it("успадковує canonical DeepSeek model configuration із Lesson 07", () => {
    const configuration = loadAgentModelConfiguration({});
    const forbiddenModelFamily = ["nemo", "tron"].join("");

    expect(DEFAULT_OPENROUTER_MODEL).toBe("~deepseek/deepseek-v4-flash-latest");
    expect(configuration).toEqual({ model: DEFAULT_OPENROUTER_MODEL });
    expect(JSON.stringify(configuration).toLowerCase()).not.toContain(forbiddenModelFamily);
  });

  it("викликає Responses API з обмеженим OpenRouter web search і метаданими", async () => {
    const response = createResponse();
    const { client, create } = createMockClient(response);
    const metadata: OpenRouterReportModelCallMetadata[] = [];
    const controller = new AbortController();
    const worker = new OpenRouterResearchWorker(client, {
      modelName: DEFAULT_OPENROUTER_MODEL,
      maxOutputTokens: 400,
      onModelCall: (item) => metadata.push(item),
    });

    const brief = await worker.research("AI у медицині", "opportunities", controller.signal);
    const [request, requestOptions] = create.mock.calls[0] as [
      Record<string, unknown>,
      { signal: AbortSignal; headers: Record<string, string> },
    ];

    expect(request).toMatchObject({
      model: DEFAULT_OPENROUTER_MODEL,
      tools: [OPENROUTER_WEB_SEARCH_TOOL],
      tool_choice: "required",
      max_tool_calls: 1,
      provider: { require_parameters: true },
      reasoning: { effort: DEFAULT_REASONING_EFFORT, exclude: true },
      max_output_tokens: 400,
      store: false,
    });
    expect(request).not.toHaveProperty("models");
    expect(requestOptions.signal).toBe(controller.signal);
    expect(requestOptions.headers).toEqual({ "X-OpenRouter-Metadata": "enabled" });
    expect(brief).toMatchObject({
      focus: "opportunities",
      sources: [{ title: "Primary source", url: "https://example.com/source" }],
      tokenUsage: { inputTokens: 20, outputTokens: 8, totalTokens: 28 },
    });
    expect(metadata).toEqual([
      expect.objectContaining({
        role: "researcher-opportunities",
        requestedModel: DEFAULT_OPENROUTER_MODEL,
        resolvedModel: "deepseek/deepseek-v4-flash-0731",
        providerReportedCostUsd: 0.001,
        webSearchRequestCount: 1,
      }),
    ]);
  });

  it("підтримує вкладений OpenRouter url_citation annotation", async () => {
    const { client } = createMockClient(
      createResponse({
        annotations: [
          {
            type: "url_citation",
            url_citation: {
              title: "Nested source",
              url: "https://example.com/nested",
            },
          },
        ],
      }),
    );
    const worker = new OpenRouterResearchWorker(client, {
      modelName: DEFAULT_OPENROUTER_MODEL,
      maxOutputTokens: 300,
    });

    const brief = await worker.research("Тема", "risks");

    expect(brief.sources).toEqual([{ title: "Nested source", url: "https://example.com/nested" }]);
  });

  it("перетворює structured Writer output на Markdown і не передає web search", async () => {
    const { client, create } = createMockClient(
      createResponse({
        text: JSON.stringify({
          opportunities: [{ claim: "Підтверджена можливість.", citations: [1] }],
          risks: [{ claim: "Підтверджений ризик.", citations: [1] }],
          conclusion: "Потрібен контрольований підхід.",
        }),
        annotations: [],
        webSearchRequests: 0,
      }),
    );
    const worker = new OpenRouterWriterWorker(client, {
      modelName: DEFAULT_OPENROUTER_MODEL,
      maxOutputTokens: 500,
    });
    const input: WriterInput = {
      topic: "Тема",
      briefs: [
        {
          focus: "opportunities",
          summary: "Факт",
          sources: [{ title: "Source", url: "https://example.com/source" }],
          tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        },
        {
          focus: "risks",
          summary: "Ризик",
          sources: [{ title: "Source", url: "https://example.com/source" }],
          tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        },
      ],
      sources: [{ title: "Source", url: "https://example.com/source" }],
    };

    const draft = await worker.write(input);
    const request = create.mock.calls[0]?.[0] as Record<string, unknown>;
    const instructions = String(request.instructions);
    const writerInput = JSON.parse(String(request.input)) as {
      task: string;
      requiredSections: string[];
    };

    expect(draft.text).toContain("[1]");
    expect(request).not.toHaveProperty("tools");
    expect(request).not.toHaveProperty("tool_choice");
    expect(request).toMatchObject({
      model: DEFAULT_OPENROUTER_MODEL,
      provider: { require_parameters: true },
      reasoning: { effort: DEFAULT_REASONING_EFFORT, exclude: true },
      text: {
        format: {
          type: "json_schema",
          name: OPENROUTER_WRITER_RESPONSE_FORMAT_NAME,
          strict: true,
        },
      },
      store: false,
    });
    expect(request).not.toHaveProperty("models");
    expect(instructions).toContain("strict JSON schema");
    expect(draft.text).toContain("## Можливості");
    expect(draft.text).toContain("## Ризики");
    expect(writerInput).toMatchObject({
      task: "write_final_report",
      requiredSections: ["Можливості", "Ризики", "Висновок"],
    });
  });

  it("відхиляє недоступний citation index у structured Writer output", async () => {
    const { client } = createMockClient(
      createResponse({
        text: JSON.stringify({
          opportunities: [{ claim: "Можливість.", citations: [2] }],
          risks: [{ claim: "Ризик.", citations: [1] }],
          conclusion: "Висновок.",
        }),
        annotations: [],
      }),
    );
    const worker = new OpenRouterWriterWorker(client, {
      modelName: DEFAULT_OPENROUTER_MODEL,
      maxOutputTokens: 500,
    });

    await expect(
      worker.write({
        topic: "Тема",
        briefs: [],
        sources: [{ title: "Source", url: "https://example.com/source" }],
      }),
    ).rejects.toThrow("citation index 2");
  });

  it("перевіряє Reviewer structured output і передає OpenRouter request без tools", async () => {
    const response = createResponse({
      text: JSON.stringify({ status: "approved", feedback: [] }),
      annotations: [],
      webSearchRequests: 0,
    });
    const { client, create } = createMockClient(response);
    const metadata: OpenRouterReportModelCallMetadata[] = [];
    const worker = new OpenRouterReviewerWorker(client, {
      modelName: DEFAULT_OPENROUTER_MODEL,
      maxOutputTokens: 500,
      onModelCall: (item) => metadata.push(item),
    });
    const input: ReviewerInput = {
      topic: "Тема",
      draft: "## Звіт\n\nФакт [1].",
      briefs: [],
      sources: [{ title: "Source", url: "https://example.com/source" }],
    };

    await expect(worker.review(input)).resolves.toMatchObject({
      status: "approved",
      feedback: [],
      tokenUsage: { totalTokens: 28 },
    });
    const request = create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(request).not.toHaveProperty("tools");
    expect(request).not.toHaveProperty("tool_choice");
    expect(request).not.toHaveProperty("models");
    expect(request).toMatchObject({
      provider: { require_parameters: true },
      reasoning: { effort: DEFAULT_REASONING_EFFORT, exclude: true },
      text: {
        format: {
          type: "json_schema",
          name: OPENROUTER_REVIEWER_RESPONSE_FORMAT_NAME,
          strict: true,
        },
      },
      store: false,
    });
    expect(metadata[0]).toMatchObject({ role: "reviewer", webSearchRequestCount: 0 });
  });

  it("відхиляє Reviewer revise з порожнім feedback", async () => {
    const { client } = createMockClient(
      createResponse({
        text: JSON.stringify({ status: "revise", feedback: ["  "] }),
        annotations: [],
      }),
    );
    const worker = new OpenRouterReviewerWorker(client, {
      modelName: DEFAULT_OPENROUTER_MODEL,
      maxOutputTokens: 500,
    });

    await expect(
      worker.review({ topic: "Тема", draft: "draft", briefs: [], sources: [] }),
    ).rejects.toThrow("невалідний результат");
  });

  it("відхиляє research response без URL citations", async () => {
    const { client } = createMockClient(createResponse({ annotations: [] }));
    const worker = new OpenRouterResearchWorker(client, {
      modelName: DEFAULT_OPENROUTER_MODEL,
      maxOutputTokens: 300,
    });

    await expect(worker.research("Тема", "opportunities")).rejects.toThrow("URL citations");
  });

  it.each(["incomplete", "failed"] as const)(
    "відхиляє %s Researcher response навіть із текстом і citations",
    async (status) => {
      const { client } = createMockClient(createResponse({ status }));
      const worker = new OpenRouterResearchWorker(client, {
        modelName: DEFAULT_OPENROUTER_MODEL,
        maxOutputTokens: 300,
      });

      await expect(worker.research("Тема", "risks")).rejects.toThrow(
        `незавершений Responses API response: ${status}`,
      );
    },
  );

  it.each(["incomplete", "failed"] as const)(
    "відхиляє %s Writer response навіть із непорожнім текстом",
    async (status) => {
      const { client } = createMockClient(
        createResponse({
          status,
          text: JSON.stringify({
            opportunities: [{ claim: "Можливість.", citations: [1] }],
            risks: [{ claim: "Ризик.", citations: [1] }],
            conclusion: "Висновок.",
          }),
          annotations: [],
        }),
      );
      const worker = new OpenRouterWriterWorker(client, {
        modelName: DEFAULT_OPENROUTER_MODEL,
        maxOutputTokens: 500,
      });

      await expect(
        worker.write({
          topic: "Тема",
          briefs: [],
          sources: [{ title: "Source", url: "https://example.com/source" }],
        }),
      ).rejects.toThrow(`незавершений Responses API response: ${status}`);
    },
  );

  it("keeps one configured model when the Responses adapter request fails", async () => {
    const create = vi.fn().mockRejectedValue(new Error("provider unavailable"));
    const client = { responses: { create } } as unknown as OpenAI;
    const worker = new OpenRouterResearchWorker(client, {
      modelName: DEFAULT_OPENROUTER_MODEL,
      maxOutputTokens: 300,
    });

    await expect(worker.research("Тема", "risks")).rejects.toThrow("provider unavailable");
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0]?.[0]).toMatchObject({ model: DEFAULT_OPENROUTER_MODEL });
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty("models");
  });
});
