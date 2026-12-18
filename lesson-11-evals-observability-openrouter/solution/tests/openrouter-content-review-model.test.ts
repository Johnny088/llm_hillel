import { describe, expect, it, vi } from "vitest";
import { loadEnvironment } from "../src/config/env.js";
import type { LocalMcpClient } from "../src/mcp/filesystem-client.js";
import { REPORT_MODEL_SOURCE, createLesson10OpenRouterRuntime } from "../src/runtime.js";

const environment = loadEnvironment({
  PORT: "3000",
  OPENROUTER_API_KEY: "synthetic-test-key",
  OPENROUTER_MODEL: "course/inherited-model",
});

function createMcpClient(close = vi.fn(async () => undefined)): LocalMcpClient {
  return {
    processId: 12345,
    listTools: async () => [],
    callTool: async () => ({ content: [] }),
    close,
  };
}

describe("Lesson 10 inherited OpenRouter model", () => {
  it("uses the inherited model and shared Responses client for the graph", async () => {
    const close = vi.fn(async () => undefined);
    const runtime = await createLesson10OpenRouterRuntime(environment, {
      createFilesystemMcpClient: async () => createMcpClient(close),
    });

    try {
      expect(REPORT_MODEL_SOURCE).toBe("INHERITED_FROM_PREVIOUS_OPENROUTER");
      expect(runtime.agentsModelConfiguration.model).toBe("course/inherited-model");
      expect(runtime.openai.maxRetries).toBe(0);
      expect(runtime.dependencies.contentReview).toBeDefined();
    } finally {
      await runtime.close();
    }

    expect(close).toHaveBeenCalledOnce();
  });
});
