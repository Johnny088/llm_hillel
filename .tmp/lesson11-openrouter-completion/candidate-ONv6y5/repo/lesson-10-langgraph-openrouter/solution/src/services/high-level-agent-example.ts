import type { ChatOpenAI } from "@langchain/openai";
import { createAgent } from "langchain";

export function createHighLevelAgentExample(model: ChatOpenAI) {
  if (model.useResponsesApi !== true) {
    throw new Error("createAgent приклад потребує ChatOpenAI з useResponsesApi=true.");
  }

  return createAgent({
    model,
    tools: [],
    systemPrompt:
      "Відповідати стисло. Цей high-level agent loop використовується лише для порівняння зі StateGraph.",
  });
}
