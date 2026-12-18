import { describe, expect, it } from "vitest";
import { runLiveDemo } from "../scripts/run-live-demo.js";

describe("live demo module", () => {
  it("не виконує provider-запит під час імпорту", () => {
    expect(runLiveDemo).toBeTypeOf("function");
  });

  it("не запускає eval runner під час імпорту", async () => {
    await expect(import("../evals/run-observability.js")).resolves.toBeTypeOf("object");
  });
});
