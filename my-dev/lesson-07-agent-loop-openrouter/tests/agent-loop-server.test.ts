import type OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { loadEnvironment } from "../src/config/env.js";
import type { AgentModelConfiguration } from "../src/config/agent-model.js";
import type { DocumentAi } from "../src/services/document-ai.js";
import { startLesson07Server } from "../src/server.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Document AI не використовується в цьому тесті.");
  },
  async *streamSummary() {
    return;
  },
};

describe("Lesson 07 server model configuration", () => {
  it("forwards the configured single model into runtime startup", async () => {
    const environment = {
      ...loadEnvironment({
        OPENROUTER_API_KEY: "test-key",
        OPENROUTER_MODEL: "course/agent-loop",
      }),
      PORT: 0,
    };
    let receivedConfiguration: AgentModelConfiguration | undefined;
    const handle = await startLesson07Server(environment, async (_environment, options) => {
      const configuration = options?.agentModelConfiguration;

      if (configuration === undefined) {
        throw new Error("Runtime did not receive Lesson 07 model configuration.");
      }

      receivedConfiguration = configuration;
      return {
        openai: {} as OpenAI,
        dependencies: { ai: documentAi },
        agentModelConfiguration: configuration,
        close: async () => undefined,
      };
    });

    try {
      expect(receivedConfiguration).toEqual({ model: "course/agent-loop" });
    } finally {
      await handle.close();
    }
  });
});
