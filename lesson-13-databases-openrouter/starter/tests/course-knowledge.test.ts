import { describe, expect, it } from "vitest";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import { REFUSAL_MESSAGE, Retriever } from "../src/services/rag-assistant.js";
import {
  createAgentToolExecutionContext,
  AgentLoop,
  type AgentModelClient,
} from "../src/services/agent-loop.js";
import {
  CourseKnowledgeTool,
  type CourseKnowledgeToolMetadata,
} from "../src/tools/course-knowledge.js";

function createTool(): CourseKnowledgeTool {
  return new CourseKnowledgeTool(new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()));
}

describe("CourseKnowledgeTool", () => {
  it("повторно використовує Lesson 06 retriever і повертає citation metadata", async () => {
    const tool = createTool();
    const validation = tool.validateArguments({
      query: "Коли проходять заняття?",
    });

    expect(validation).toMatchObject({
      success: true,
      safeArguments: { queryLength: 23 },
    });

    if (!validation.success) {
      throw new Error("Очікували валідні аргументи.");
    }

    const result = await tool.execute(validation.value);
    const output = JSON.parse(result.output) as {
      status: string;
      matches: Array<{ label: string }>;
    };
    const metadata = result.metadata as CourseKnowledgeToolMetadata;

    expect(output.status).toBe("ok");
    expect(output.matches[0]?.label).toBe("[C1]");
    expect(metadata.citations[0]).toMatchObject({
      label: "C1",
      source: "course-handbook.md",
      chunkId: "course-handbook-schedule",
    });
    expect(metadata.retrieval.matchedCount).toBeGreaterThan(0);
  });

  it("зберігає similarity threshold і контрольовану відмову без збігів", async () => {
    const tool = createTool();
    const result = await tool.execute({
      query: "Який прогноз погоди на Марсі?",
    });
    const output = JSON.parse(result.output) as {
      status: string;
      message: string;
    };
    const metadata = result.metadata as CourseKnowledgeToolMetadata;

    expect(output).toEqual({
      status: "no_relevant_context",
      message: REFUSAL_MESSAGE,
      matches: [],
    });
    expect(metadata.citations).toEqual([]);
    expect(metadata.retrieval.matchedCount).toBe(0);
  });

  it("reuses labels across multiple model calls in observations and artifacts", async () => {
    const tool = createTool();
    const queries = ["розклад занять", "Коли лекції за розкладом?", "домашнє завдання"];
    const inputs: Parameters<AgentModelClient["create"]>[0][] = [];
    let turn = 0;
    const modelClient: AgentModelClient = {
      create: async (input) => {
        inputs.push([...input]);
        turn += 1;
        if (turn <= queries.length)
          return {
            status: "completed",
            outputItems: [
              {
                type: "function_call",
                call_id: "citation-call-" + turn,
                name: "search_course_knowledge",
                arguments: JSON.stringify({ query: queries[turn - 1] }),
              },
            ],
            outputText: "",
            tokenUsage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
          };
        return {
          status: "completed",
          outputItems: [],
          outputText: "Готово.",
          tokenUsage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
        };
      },
    };
    const loop = new AgentLoop(modelClient, [tool], { maxSteps: 4 });
    const result = await loop.run("Знайди розклад і домашнє завдання.");
    const observations = inputs[3]
      ?.filter((item) => item.type === "function_call_output")
      .map((item) => {
        if (typeof item.output !== "string") {
          throw new Error("Очікували серіалізований output інструмента.");
        }
        return JSON.parse(item.output) as { matches: Array<{ label: string; chunkId: string }> };
      });
    const artifactCitations = result.artifacts.map(
      (artifact) => (artifact.metadata as CourseKnowledgeToolMetadata).citations[0],
    );
    expect(
      observations?.map((item) => ({
        label: item.matches[0]?.label,
        chunkId: item.matches[0]?.chunkId,
      })),
    ).toEqual([
      { label: "[C1]", chunkId: "course-handbook-schedule" },
      { label: "[C1]", chunkId: "course-handbook-schedule" },
      { label: "[C2]", chunkId: "course-handbook-homework" },
    ]);
    expect(
      artifactCitations.map((citation) => ({ label: citation?.label, chunkId: citation?.chunkId })),
    ).toEqual([
      { label: "C1", chunkId: "course-handbook-schedule" },
      { label: "C1", chunkId: "course-handbook-schedule" },
      { label: "C2", chunkId: "course-handbook-homework" },
    ]);
  });

  it("starts a fresh citation context for each sequential run on the same loop", async () => {
    const tool = createTool();
    const modelClient: AgentModelClient = {
      create: async (input) =>
        input.some((item) => item.type === "function_call_output")
          ? {
              status: "completed",
              outputItems: [],
              outputText: "Готово.",
              tokenUsage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
            }
          : {
              status: "completed",
              outputItems: [
                {
                  type: "function_call",
                  call_id: "sequential-call",
                  name: "search_course_knowledge",
                  arguments: JSON.stringify({
                    query: JSON.stringify(input).includes("Другий пошук")
                      ? "домашнє завдання"
                      : "розклад занять",
                  }),
                },
              ],
              outputText: "",
              tokenUsage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
            },
    };
    const loop = new AgentLoop(modelClient, [tool], { maxSteps: 2 });
    const first = await loop.run("Перший пошук.");
    const second = await loop.run("Другий пошук.");
    expect(first.artifacts[0]?.metadata).toMatchObject({
      citations: [{ label: "C1", chunkId: "course-handbook-schedule" }],
    });
    expect(second.artifacts[0]?.metadata).toMatchObject({
      citations: [{ label: "C1", chunkId: "course-handbook-homework" }],
    });
  });

  it("keeps parallel runs on the same loop isolated", async () => {
    const pendingEmbeddings = new Map<
      string,
      (value: { model: string; embedding: number[] }) => void
    >();
    let startedCount = 0;
    let signalBothStarted!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      signalBothStarted = resolve;
    });
    const retriever = new Retriever(preparedIndex, {
      embed: (query) =>
        new Promise((resolve) => {
          pendingEmbeddings.set(query, resolve);
          startedCount += 1;
          if (startedCount === 2) signalBothStarted();
        }),
    });
    const tool = new CourseKnowledgeTool(retriever);
    const modelClient: AgentModelClient = {
      create: async (input) => {
        if (input.some((item) => item.type === "function_call_output"))
          return {
            status: "completed",
            outputItems: [],
            outputText: "Знайдено.",
            tokenUsage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
          };
        const scheduleRun = JSON.stringify(input).includes("schedule-run");
        return {
          status: "completed",
          outputItems: [
            {
              type: "function_call",
              call_id: scheduleRun ? "schedule-call" : "homework-call",
              name: "search_course_knowledge",
              arguments: JSON.stringify({
                query: scheduleRun ? "розклад занять" : "домашнє завдання",
              }),
            },
          ],
          outputText: "",
          tokenUsage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
        };
      },
    };
    const loop = new AgentLoop(modelClient, [tool], { maxSteps: 2 });
    const scheduleRun = loop.run("schedule-run");
    const homeworkRun = loop.run("homework-run");
    await bothStarted;
    pendingEmbeddings.get("домашнє завдання")?.({
      model: preparedIndex.embeddingModel,
      embedding: [0, 1, 0, 0, 0, 0],
    });
    pendingEmbeddings.get("розклад занять")?.({
      model: preparedIndex.embeddingModel,
      embedding: [1, 0, 0, 0, 0, 0],
    });
    const [scheduleResult, homeworkResult] = await Promise.all([scheduleRun, homeworkRun]);
    expect(scheduleResult.artifacts[0]?.metadata).toMatchObject({
      citations: [{ label: "C1", chunkId: "course-handbook-schedule" }],
    });
    expect(homeworkResult.artifacts[0]?.metadata).toMatchObject({
      citations: [{ label: "C1", chunkId: "course-handbook-homework" }],
    });
  });

  it("keeps labels stable for one context and does not consume one on no matches", async () => {
    const tool = createTool();
    const context = createAgentToolExecutionContext();
    const miss = await tool.execute({ query: "Який прогноз погоди на Марсі?" }, undefined, context);
    const first = await tool.execute({ query: "розклад занять" }, undefined, context);
    const repeated = await tool.execute({ query: "Коли лекції за розкладом?" }, undefined, context);
    const differentChunk = await tool.execute({ query: "домашнє завдання" }, undefined, context);
    expect(JSON.parse(miss.output).status).toBe("no_relevant_context");
    const firstOutput = JSON.parse(first.output) as { matches: Array<{ label: string }> };
    const repeatedOutput = JSON.parse(repeated.output) as { matches: Array<{ label: string }> };
    const differentOutput = JSON.parse(differentChunk.output) as {
      matches: Array<{ label: string }>;
    };
    expect(firstOutput.matches[0]?.label).toBe("[C1]");
    expect(repeatedOutput.matches[0]?.label).toBe("[C1]");
    expect(differentOutput.matches[0]?.label).toBe("[C2]");
    expect((first.metadata as CourseKnowledgeToolMetadata).citations[0]?.label).toBe("C1");
    expect((repeated.metadata as CourseKnowledgeToolMetadata).citations[0]?.label).toBe("C1");
    expect((differentChunk.metadata as CourseKnowledgeToolMetadata).citations[0]?.label).toBe("C2");
  });
});
