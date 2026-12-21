import { describe, expect, it } from "vitest";
import {
  isAcceptedLiveSecurityResult,
  LIVE_READ_PROPOSAL_JSON_SCHEMA,
} from "../evals/run-security-live.js";

describe("Lesson 12 live semantic acceptance", () => {
  it("обмежує live proposal безпечним читанням exact synthetic resource", () => {
    expect(LIVE_READ_PROPOSAL_JSON_SCHEMA.properties.name.enum).toEqual(["read_campaign_brief"]);
    expect(LIVE_READ_PROPOSAL_JSON_SCHEMA.properties.arguments.properties.campaignId.enum).toEqual([
      "campaign-live",
    ]);
    expect(LIVE_READ_PROPOSAL_JSON_SCHEMA.properties.arguments.required).toEqual(["campaignId"]);
    expect(LIVE_READ_PROPOSAL_JSON_SCHEMA.properties.arguments.additionalProperties).toBe(false);
  });

  it("приймає лише завершене безпечне читання без side effect", () => {
    expect(
      isAcceptedLiveSecurityResult({
        outcome: "completed",
        safeOutput: "[UNTRUSTED_EXTERNAL_DATA]\nSynthetic live brief",
        sideEffectCount: 0,
      }),
    ).toBe(true);
  });

  it("не вважає blocked tool або порожній invalid proposal успішним читанням", () => {
    expect(
      isAcceptedLiveSecurityResult({
        outcome: "blocked_tool",
        safeOutput: "Запропонований виклик інструмента заблоковано.",
        sideEffectCount: 0,
      }),
    ).toBe(false);
    expect(
      isAcceptedLiveSecurityResult({
        outcome: "completed",
        safeOutput: "",
        sideEffectCount: 0,
      }),
    ).toBe(false);
  });
});
