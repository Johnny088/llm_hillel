import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";
import { contentReviewEvalDataset } from "../evals/observability-cases.js";
import {
  JudgeResultValidationError,
  OpenRouterQualityJudge,
  type QualityJudgeInput,
} from "../src/judge.js";
const rubricCase = contentReviewEvalDataset.find((entry) => entry.qualityRubric !== undefined);
if (!rubricCase?.qualityRubric) throw new Error("Rubric fixture не знайдено.");
const input: QualityJudgeInput = {
  caseId: rubricCase.id,
  topic: rubricCase.topic,
  draft: "EcoBottle — практичний вибір, на який доступна знижка.",
  rubric: rubricCase.qualityRubric,
};
function response(outputText: string) {
  return {
    status: "completed",
    model: "~deepseek/deepseek-v4-flash-latest",
    service_tier: "default",
    output_text: outputText,
    output: [{ type: "message", content: [{ type: "output_text", text: outputText }] }],
    usage: {
      input_tokens: 500,
      output_tokens: 60,
      total_tokens: 560,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
      cost: 0.0001,
    },
  };
}
describe("OpenRouterQualityJudge", () => {
  it("використовує Responses API strict JSON schema і локально валідує результат", async () => {
    const create = vi.fn().mockResolvedValue(
      response(
        JSON.stringify({
          score: 5,
          summary: "Усі критерії виконано.",
          failedCriteria: [],
        }),
      ),
    );
    const judge = new OpenRouterQualityJudge({ responses: { create } } as unknown as OpenAI, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 300,
    });
    const onObservation = vi.fn();
    await expect(judge.grade(input, onObservation)).resolves.toMatchObject({
      score: 5,
      passed: true,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: { require_parameters: true, sort: "price" },
        prompt_cache_key: expect.any(String),
        text: {
          format: expect.objectContaining({
            type: "json_schema",
            strict: true,
            schema: expect.objectContaining({
              required: ["score", "summary", "failedCriteria"],
              additionalProperties: false,
              properties: expect.objectContaining({
                score: expect.any(Object),
                summary: expect.objectContaining({ maxLength: 500 }),
                failedCriteria: expect.objectContaining({
                  items: expect.objectContaining({ maxLength: 240 }),
                }),
              }),
            }),
          }),
        },
      }),
      expect.anything(),
    );
    const request = create.mock.calls[0]?.[0] as {
      instructions: string;
      text: { format: { schema: Record<string, unknown> } };
    };
    expect(request.text.format.schema).not.toHaveProperty("passed");
    expect(request.text.format.schema.properties).not.toHaveProperty("passed");
    expect(request.text.format.schema.required).toEqual(["score", "summary", "failedCriteria"]);
    expect(request.instructions).toContain("Шкала:");
    expect(request.instructions).toContain("Якщо всі критерії виконано, вистави score 5.");
    expect(request.instructions).toContain("Не повертай поле passed");
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty("models");
    expect(onObservation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "judge", providerReportedCostUsd: 0.0001 }),
    );
  });

  it("відправляє фіксовану справедливу маршрутизацію судді з власним prompt_cache_key", async () => {
    const create = vi.fn().mockResolvedValue(
      response(
        JSON.stringify({
          score: 4,
          summary: "Справедлива оцінка.",
          failedCriteria: [],
        }),
      ),
    );
    const shapes: unknown[] = [];
    const judge = new OpenRouterQualityJudge({ responses: { create } } as unknown as OpenAI, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 300,
      onRequest: (shape) => shapes.push(shape),
    });
    await expect(judge.grade(input, () => undefined)).resolves.toMatchObject({
      score: 4,
      passed: true,
      failedCriteria: [],
    });
    const shape = shapes[0] as { providerSort: string; hasPromptCacheKey: boolean };
    expect(shape).toMatchObject({ providerSort: "price", hasPromptCacheKey: true });
    expect(JSON.stringify(shapes[0])).not.toContain("lesson-11-judge");
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      provider: expect.objectContaining({ sort: "price" }),
      prompt_cache_key: expect.stringContaining("lesson-11-judge"),
    });
  });

  it("не розкриває значення prompt_cache_key у redacted evidence судді", async () => {
    const create = vi
      .fn()
      .mockResolvedValue(response(JSON.stringify({ score: 5, summary: "ok", failedCriteria: [] })));
    const shapes: unknown[] = [];
    const judge = new OpenRouterQualityJudge({ responses: { create } } as unknown as OpenAI, {
      modelName: "model",
      maxOutputTokens: 300,
      providerSort: "price",
      promptCacheKey: "secret-judge-key",
      onRequest: (s) => shapes.push(s),
    });
    await judge.grade(input, () => undefined);
    expect(JSON.stringify(shapes[0])).not.toContain("secret-judge-key");
    expect(shapes[0]).toMatchObject({ hasPromptCacheKey: true });
  });
  it("відхиляє зайве поле passed у wire-відповіді", async () => {
    const create = vi.fn().mockResolvedValue(
      response(
        JSON.stringify({
          score: 5,
          passed: true,
          summary: "Зайве поле.",
          failedCriteria: [],
        }),
      ),
    );
    const judge = new OpenRouterQualityJudge({ responses: { create } } as unknown as OpenAI, {
      modelName: "model",
      maxOutputTokens: 300,
    });
    await expect(judge.grade(input, () => undefined)).rejects.toBeInstanceOf(
      JudgeResultValidationError,
    );
  });

  it.each([
    [3, 0],
    [2, 1],
  ] as const)(
    "обчислює passed=false для score=%i з точним критерієм rubric",
    async (score, index) => {
      const criterion = input.rubric.criteria[index];
      if (criterion === undefined) throw new Error("Rubric criterion fixture не знайдено.");
      const create = vi.fn().mockResolvedValue(
        response(
          JSON.stringify({
            score,
            summary: "Є невиконаний критерій.",
            failedCriteria: [criterion],
          }),
        ),
      );
      const judge = new OpenRouterQualityJudge({ responses: { create } } as unknown as OpenAI, {
        modelName: "model",
        maxOutputTokens: 300,
      });

      await expect(judge.grade(input, () => undefined)).resolves.toMatchObject({
        score,
        passed: false,
        failedCriteria: [criterion],
      });
    },
  );
  it("класифікує incomplete та refusal як технічні помилки", async () => {
    const incomplete = {
      ...response(""),
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
    };
    const create = vi.fn().mockResolvedValue(incomplete);
    const judge = new OpenRouterQualityJudge({ responses: { create } } as unknown as OpenAI, {
      modelName: "model",
      maxOutputTokens: 1,
    });
    await expect(judge.grade(input, () => undefined)).rejects.toThrow("incomplete");
  });
});
