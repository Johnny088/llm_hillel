import { z } from "zod";
import {
  REFUSAL_MESSAGE,
  type CitationMetadata,
  type Retriever,
} from "../services/rag-assistant.js";
import {
  createAgentToolExecutionContext,
  type AgentTool,
  type AgentToolExecutionContext,
  type AgentToolExecutionResult,
  type AgentToolValidationResult,
} from "../services/agent-loop.js";

export const SEARCH_COURSE_KNOWLEDGE_TOOL_NAME = "search_course_knowledge";

const SearchCourseKnowledgeArgumentsSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1, "Поле query не може бути порожнім.")
      .max(500, "Поле query не може перевищувати 500 символів."),
  })
  .strict();

export interface CourseKnowledgeToolMetadata {
  citations: CitationMetadata[];
  retrieval: {
    threshold: number;
    topK: number;
    candidateCount: number;
    matchedCount: number;
  };
}

export class CourseKnowledgeTool implements AgentTool {
  public readonly name = SEARCH_COURSE_KNOWLEDGE_TOOL_NAME;
  public readonly idempotent = true;
  public readonly definition = {
    type: "function",
    name: SEARCH_COURSE_KNOWLEDGE_TOOL_NAME,
    description:
      "Шукає релевантні факти в навчальній базі знань курсу та повертає дозволені citation labels.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Короткий пошуковий запит до бази знань курсу.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
    strict: true,
  } as const;

  public constructor(private readonly retriever: Retriever) {}

  public validateArguments(input: unknown): AgentToolValidationResult {
    const result = SearchCourseKnowledgeArgumentsSchema.safeParse(input);

    if (!result.success) {
      return {
        success: false,
        message: result.error.issues
          .map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`)
          .join("; "),
      };
    }

    return {
      success: true,
      value: result.data,
      safeArguments: {
        queryLength: result.data.query.length,
      },
    };
  }

  public async execute(
    argumentsValue: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
    context?: AgentToolExecutionContext,
  ): Promise<AgentToolExecutionResult> {
    throwIfAborted(signal);
    const { query } = SearchCourseKnowledgeArgumentsSchema.parse(argumentsValue);
    const retrieval = await this.retriever.retrieve(query);
    throwIfAborted(signal);

    const executionContext = context ?? createAgentToolExecutionContext();
    const citations = retrieval.matches.map((chunk): CitationMetadata => ({
      label: executionContext.getCitationLabel(chunk.source, chunk.chunkId),
      source: chunk.source,
      chunkId: chunk.chunkId,
      score: Number(chunk.score.toFixed(4)),
    }));
    const metadata: CourseKnowledgeToolMetadata = {
      citations,
      retrieval: {
        threshold: retrieval.threshold,
        topK: retrieval.topK,
        candidateCount: retrieval.candidateCount,
        matchedCount: retrieval.matches.length,
      },
    };

    if (retrieval.matches.length === 0) {
      return {
        output: JSON.stringify({
          status: "no_relevant_context",
          message: REFUSAL_MESSAGE,
          matches: [],
        }),
        metadata,
      };
    }

    return {
      output: JSON.stringify({
        status: "ok",
        matches: citations.map((citation, index) => {
          const chunk = retrieval.matches[index];

          if (chunk === undefined) {
            throw new Error("Course knowledge citation has no matching chunk.");
          }

          return {
            label: `[${citation.label}]`,
            source: citation.source,
            chunkId: citation.chunkId,
            text: chunk.text,
          };
        }),
      }),
      metadata,
    };
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }

  const error = new Error("Operation aborted.");
  error.name = "AbortError";
  throw error;
}
