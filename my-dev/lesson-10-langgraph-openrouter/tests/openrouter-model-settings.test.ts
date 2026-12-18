import { OpenAIResponsesModel, type ModelRequest } from "@openai/agents";
import type OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { createReportAgentGraph } from "../src/services/agents-sdk-report.js";
import { ScriptedReportModel } from "../src/testing/scripted-10-report-model.js";

class TestableResponsesModel extends OpenAIResponsesModel {
  public buildRequest(request: ModelRequest, stream = false) {
    return this._buildResponsesCreateRequest(request, stream);
  }
}

describe("OpenRouter ModelSettings and Responses contract", () => {
  it("використовує одну модель для обох агентів і не додає модельні списки", () => {
    const model = new ScriptedReportModel("test topic");
    const graph = createReportAgentGraph({
      model,
      maxOutputTokens: 1600,
      reasoningEffort: "low",
    });

    for (const agent of [graph.rootAgent, graph.specialistAgent]) {
      expect(agent.model).toBe(model);
      expect(agent.modelSettings.maxTokens).toBe(1600);
      expect(agent.modelSettings.store).toBe(false);
      expect(agent.modelSettings.reasoning).toEqual({ effort: "low" });
      expect(agent.modelSettings.retry).toEqual({ maxRetries: 0 });
      expect(agent.modelSettings.providerData).toEqual({
        provider: {
          require_parameters: true,
        },
      });
    }
  });

  it("транслює modelSettings у Responses requestData без мережевих запитів", () => {
    const fakeClient = {} as unknown as OpenAI;
    const modelInstance = new TestableResponsesModel(
      fakeClient,
      "~deepseek/deepseek-v4-flash-latest",
    );

    const modelRequest: ModelRequest = {
      systemInstructions: "Role: report specialist",
      input: "Підготувати звіт",
      tools: [],
      handoffs: [],
      outputType: "text",
      tracing: false,
      modelSettings: {
        maxTokens: 1600,
        store: false,
        reasoning: {
          effort: "low",
        },
        retry: {
          maxRetries: 0,
        },
        providerData: {
          provider: {
            require_parameters: true,
          },
        },
      },
    };

    const built = modelInstance.buildRequest(modelRequest, false);

    expect(built.requestData.model).toBe("~deepseek/deepseek-v4-flash-latest");
    expect(JSON.stringify(built.requestData)).not.toContain('"models"');
    expect(built.requestData.provider).toEqual({ require_parameters: true });
    expect(built.requestData.reasoning).toEqual({ effort: "low" });
    expect(built.requestData.store).toBe(false);
    expect(built.requestData.max_output_tokens).toBe(1600);
    expect(built.requestData.stream).toBe(false);
  });

  it("не передає інший model list у providerData", () => {
    const model = new ScriptedReportModel("test topic");
    const graph = createReportAgentGraph({
      model,
      maxOutputTokens: 800,
    });

    expect(graph.rootAgent.modelSettings.providerData).toEqual({
      provider: {
        require_parameters: true,
      },
    });
  });
});
