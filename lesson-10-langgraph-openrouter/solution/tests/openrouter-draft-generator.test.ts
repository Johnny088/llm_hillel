import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";
import {
  OpenRouterDraftGenerator,
  type OpenRouterDraftGeneratorObservation,
} from "../src/services/openrouter-draft-generator.js";

describe("OpenRouterDraftGenerator", () => {
  it("формує валідний Responses API запит з однією моделлю", async () => {
    let capturedRequest: unknown;
    let capturedOptions: unknown;

    const fakeClient = {
      responses: {
        create: vi.fn(async (request: unknown, options: unknown) => {
          capturedRequest = request;
          capturedOptions = options;
          return {
            status: "completed",
            model: "deepseek/deepseek-v4-flash-20260215",
            output_text: "Нова колекція зі знижкою 10%.",
            output: [
              {
                type: "message",
                content: [{ type: "output_text", text: "Нова колекція зі знижкою 10%." }],
              },
            ],
            usage: {
              input_tokens: 50,
              output_tokens: 20,
              total_tokens: 70,
            },
          };
        }),
      },
    } as unknown as OpenAI;

    const observations: OpenRouterDraftGeneratorObservation[] = [];
    const controller = new AbortController();
    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 1600,
      reasoningEffort: "low",
      onResponse: (obs) => observations.push(obs),
    });

    const draft = await generator.generate(
      {
        topic: "Нова колекція одягу",
        feedback: "Додати знижку",
        attempt: 2,
      },
      controller.signal,
    );

    expect(draft).toBe("Нова колекція зі знижкою 10%.");
    expect(fakeClient.responses.create).toHaveBeenCalledOnce();

    const req = capturedRequest as Record<string, unknown>;
    expect(req.model).toBe("~deepseek/deepseek-v4-flash-latest");
    expect("models" in req).toBe(false);
    expect(req.max_output_tokens).toBe(1600);
    expect(req.store).toBe(false);
    expect(req.provider).toEqual({ require_parameters: true });
    expect(req.reasoning).toEqual({ effort: "low", exclude: true });
    expect(req.instructions).toContain("Роль: автор короткого рекламного тексту");
    expect(req.input).toContain("Тема: Нова колекція одягу");
    expect(req.input).toContain("Номер спроби: 2");
    expect(req.input).toContain("Попереднє зауваження: Додати знижку");

    const opt = capturedOptions as Record<string, unknown>;
    expect(opt.headers).toEqual({ "X-OpenRouter-Metadata": "enabled" });
    expect(opt.signal).toBe(controller.signal);

    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      requestedModel: "~deepseek/deepseek-v4-flash-latest",
      responseModel: "deepseek/deepseek-v4-flash-20260215",
      usage: {
        inputTokens: 50,
        outputTokens: 20,
        totalTokens: 70,
      },
    });
  });

  it("викидає помилку для невдалого статусу генерації", async () => {
    const fakeClient = {
      responses: {
        create: vi.fn(async () => ({
          status: "failed",
          error: { code: "rate_limit_exceeded" },
        })),
      },
    } as unknown as OpenAI;

    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 800,
    });

    await expect(generator.generate({ topic: "Тест", feedback: "", attempt: 1 })).rejects.toThrow(
      "OpenRouter не завершив генерацію чернетки: rate_limit_exceeded.",
    );
  });

  it("викидає помилку для незавершеної чернетки", async () => {
    const fakeClient = {
      responses: {
        create: vi.fn(async () => ({
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
        })),
      },
    } as unknown as OpenAI;

    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 800,
    });

    await expect(generator.generate({ topic: "Тест", feedback: "", attempt: 1 })).rejects.toThrow(
      "OpenRouter повернув незавершену чернетку: max_output_tokens.",
    );
  });

  it("викидає помилку при відмові моделі (refusal)", async () => {
    const fakeClient = {
      responses: {
        create: vi.fn(async () => ({
          status: "completed",
          output: [
            {
              type: "message",
              content: [{ type: "refusal", refusal: "I cannot write ads for this topic." }],
            },
          ],
          output_text: "",
        })),
      },
    } as unknown as OpenAI;

    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 800,
    });

    await expect(generator.generate({ topic: "Тест", feedback: "", attempt: 1 })).rejects.toThrow(
      "OpenRouter відхилив запит на генерацію чернетки.",
    );
  });

  it("викидає помилку для порожньої чернетки", async () => {
    const fakeClient = {
      responses: {
        create: vi.fn(async () => ({
          status: "completed",
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "   " }],
            },
          ],
          output_text: "   ",
        })),
      },
    } as unknown as OpenAI;

    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 800,
    });

    await expect(generator.generate({ topic: "Тест", feedback: "", attempt: 1 })).rejects.toThrow(
      "OpenRouter повернув порожню чернетку.",
    );
  });

  it("валідує вхідні options під час конструювання", () => {
    const fakeClient = {} as unknown as OpenAI;

    expect(
      () =>
        new OpenRouterDraftGenerator(fakeClient, {
          modelName: "   ",
          maxOutputTokens: 800,
        }),
    ).toThrow("OpenRouterDraftGenerator потребує налаштований modelName.");

    expect(
      () =>
        new OpenRouterDraftGenerator(fakeClient, {
          modelName: "test-model",
          maxOutputTokens: 0,
        }),
    ).toThrow("maxOutputTokens має бути додатним цілим числом.");
  });
});
