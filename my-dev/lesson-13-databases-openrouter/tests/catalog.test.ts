import { describe, expect, it } from "vitest";
import { CANONICAL_MODEL } from "../src/model-contract.js";
import { verifyModelCatalog } from "../scripts/verify-openrouter-catalog.js";

function createCatalogFetch(overrides: Record<string, unknown> = {}): typeof fetch {
  return async () =>
    new Response(
      JSON.stringify({
        data: [
          {
            id: CANONICAL_MODEL,
            alias_target: { slug: "deepseek/deepseek-v4-flash-0731" },
            context_length: 1_310_720,
            expiration_date: null,
            pricing: {
              prompt: "0.00000003",
              completion: "0.00000016",
              input_cache_read: "0.000000013",
            },
            architecture: { input_modalities: ["text"], output_modalities: ["text"] },
            supported_parameters: [
              "tools",
              "tool_choice",
              "max_tokens",
              "reasoning",
              "response_format",
              "structured_outputs",
            ],
            top_provider: { max_completion_tokens: 393_216 },
            ...overrides,
          },
        ],
      }),
      { status: 200 },
    );
}

describe("OpenRouter public catalog contract", () => {
  it("приймає актуальний alias із capability та pricing metadata", async () => {
    const result = await verifyModelCatalog(createCatalogFetch());

    expect(result).toMatchObject({
      model: CANONICAL_MODEL,
      aliasTarget: "deepseek/deepseek-v4-flash-0731",
      promptPricePerToken: 3e-8,
      completionPricePerToken: 1.6e-7,
      cacheReadPricePerToken: 1.3e-8,
      passed: true,
    });
  });

  it("відхиляє catalog entry без повного тарифу", async () => {
    const result = await verifyModelCatalog(
      createCatalogFetch({ pricing: { prompt: "0.00000003" } }),
    );

    expect(result.passed).toBe(false);
  });
  it("приймає поточну назву completion-token capability", async () => {
    const result = await verifyModelCatalog(
      createCatalogFetch({
        supported_parameters: [
          "tools",
          "tool_choice",
          "reasoning",
          "response_format",
          "structured_outputs",
          "max_completion_tokens",
        ],
      }),
    );

    expect(result).toMatchObject({ missingParameters: [], passed: true });
  });

  it("відхиляє catalog без обох назв completion-token capability", async () => {
    const result = await verifyModelCatalog(
      createCatalogFetch({
        supported_parameters: [
          "tools",
          "tool_choice",
          "reasoning",
          "response_format",
          "structured_outputs",
        ],
      }),
    );

    expect(result.passed).toBe(false);
    expect(result.missingParameters).toContain("max_completion_tokens (or legacy max_tokens)");
  });
});
