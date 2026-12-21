import { describe, expect, it } from "vitest";
import { CANONICAL_MODEL } from "../src/model-contract.js";
import { verifyModelCatalog } from "../scripts/verify-security-catalog.js";

function catalogResponse(data: unknown): Response {
  return new Response(JSON.stringify({ data }), { status: 200 });
}

describe("Lesson 12 OpenRouter catalog contract", () => {
  it("приймає alias без alias_target за актуальними capability та pricing полями", async () => {
    const fetchStub: typeof fetch = async () =>
      catalogResponse([
        {
          id: CANONICAL_MODEL,
          architecture: { input_modalities: ["text"], output_modalities: ["text"] },
          pricing: { prompt: "0.00000004", completion: "0.00000008" },
          context_length: 1_310_720,
          supported_parameters: [
            "tools",
            "tool_choice",
            "reasoning",
            "response_format",
            "structured_outputs",
          ],
          top_provider: { max_completion_tokens: 1_048_576 },
        },
      ]);

    const result = await verifyModelCatalog(fetchStub);

    expect(result.passed).toBe(true);
    expect(result.aliasTarget).toBeNull();
    expect(result.resolvedRevision).toBeNull();
    expect(result.inputPricePerMillionUsd).toBe(0.04);
    expect(result.outputPricePerMillionUsd).toBe(0.08);
    expect(result.contextLength).toBe(1_310_720);
  });

  it("відхиляє payload без обов'язкової capability", async () => {
    const fetchStub: typeof fetch = async () =>
      catalogResponse([
        {
          id: CANONICAL_MODEL,
          alias_target: { slug: "deepseek/deepseek-v4-flash-20260919" },
          architecture: { input_modalities: ["text"], output_modalities: ["text"] },
          pricing: { prompt: "0.00000004", completion: "0.00000008" },
          context_length: 1_310_720,
          supported_parameters: ["tools", "tool_choice", "reasoning", "response_format"],
          top_provider: { max_completion_tokens: 1_048_576 },
        },
      ]);

    const result = await verifyModelCatalog(fetchStub);

    expect(result.passed).toBe(false);
    expect(result.missingParameters).toEqual(["structured_outputs"]);
  });
});
