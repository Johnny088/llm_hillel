import { describe, expect, it } from "vitest";
import { DEFAULT_JUDGE_MAX_OUTPUT_TOKENS, parseEvalSettings } from "../src/eval-settings.js";

describe("Lesson 11 eval settings", () => {
  it("резервує достатній output budget для Structured Output judge", () => {
    expect(parseEvalSettings({}).EVAL_JUDGE_MAX_OUTPUT_TOKENS).toBe(
      DEFAULT_JUDGE_MAX_OUTPUT_TOKENS,
    );
  });

  it("відхиляє надто малий judge budget", () => {
    expect(() => parseEvalSettings({ EVAL_JUDGE_MAX_OUTPUT_TOKENS: "128" })).toThrow();
  });
});
