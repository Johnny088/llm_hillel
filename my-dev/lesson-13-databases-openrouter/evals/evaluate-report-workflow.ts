import {
  ReportWorkflow,
  type ReportWorkflowMetrics,
  type ReportWorkflowResult,
  type ReportWorkflowService,
  type ResearchWorker,
  type ReviewerWorker,
  type ReviewResult,
  type WriterWorker,
} from "../src/services/report-workflow.js";
import type { TokenUsage } from "../src/services/agent-loop.js";
import { reportWorkflowEvalCases, type ReportWorkflowEvalCase } from "./report-workflow-cases.js";

export interface ReportWorkflowEvalWorkers {
  researchers: ResearchWorker;
  writer: WriterWorker;
  reviewer: ReviewerWorker;
}
type WorkflowFactory = (
  workers: ReportWorkflowEvalWorkers,
  productionWorkflow: ReportWorkflowService,
  testCase: ReportWorkflowEvalCase,
) => ReportWorkflowService;

export async function evaluateReportWorkflowCases(
  createWorkflow?: WorkflowFactory,
): Promise<Array<{ id: string; passed: boolean; failure?: string }>> {
  const datasetFailure = validateReportWorkflowEvalDataset(reportWorkflowEvalCases);
  if (datasetFailure !== undefined) {
    return reportWorkflowEvalCases.map(({ id }) => ({
      id,
      passed: false,
      failure: datasetFailure,
    }));
  }

  const results = [];

  for (const testCase of reportWorkflowEvalCases) {
    const normalizedTopic = testCase.topic.trim();
    const fixtureFailure = validateReportWorkflowEvalCase(testCase);
    const reviews = [...testCase.reviews];
    let researcherCallCount = 0;
    let writerCallCount = 0;
    let reviewerCallCount = 0;
    const workerTopics: string[] = [];
    const researcherCallByFocus = new Map<string, number>();
    const researchers: ResearchWorker = {
      research: async (topic, focus) => {
        researcherCallCount += 1;
        workerTopics.push(topic);
        researcherCallByFocus.set(focus, (researcherCallByFocus.get(focus) ?? 0) + 1);
        const recorded = testCase.researchBriefs.find((item) => item.focus === focus);
        if (recorded === undefined) throw new Error(`Missing recorded ${focus} brief.`);
        return recorded;
      },
    };
    const writer: WriterWorker = {
      write: async (input) => {
        writerCallCount += 1;
        workerTopics.push(input.topic);
        const recorded = testCase.writerDrafts[writerCallCount - 1];
        if (recorded === undefined) throw new Error("Unexpected Writer call.");
        return recorded;
      },
    };
    const reviewer: ReviewerWorker = {
      review: async (input) => {
        reviewerCallCount += 1;
        workerTopics.push(input.topic);
        if (testCase.reviewerOutcome === "error") throw new Error("Recorded reviewer error.");
        if (testCase.reviewerOutcome === "invalid") {
          return { status: "revise", feedback: [] } as ReviewResult;
        }
        const next = reviews.shift();
        if (next === undefined) throw new Error("Unexpected Reviewer call.");
        return next;
      },
    };
    const productionWorkflow = new ReportWorkflow(researchers, writer, reviewer);
    const workflow =
      createWorkflow?.({ researchers, writer, reviewer }, productionWorkflow, testCase) ??
      productionWorkflow;

    try {
      const result = await workflow.run(normalizedTopic);
      const expectedUsage = expectedTokenUsage(testCase);
      const passed =
        fixtureFailure === undefined &&
        testCase.expectedStatus !== "error" &&
        result.status === testCase.expectedStatus &&
        result.topic.trim() === normalizedTopic &&
        workerTopics.length > 0 &&
        workerTopics.every((topic) => topic.trim() === normalizedTopic) &&
        writerCallCount === testCase.expectedWriterCalls &&
        result.metrics.writerCallCount === testCase.expectedWriterCalls &&
        result.metrics.researcherCallCount === researcherCallCount &&
        researcherCallCount === 2 &&
        researcherCallByFocus.get("opportunities") === 1 &&
        researcherCallByFocus.get("risks") === 1 &&
        result.metrics.reviewerCallCount === reviewerCallCount &&
        reviewerCallCount === testCase.expectedReviewerCalls &&
        result.metrics.revisionCount === testCase.expectedRevisionCount &&
        result.sources.length === 2 &&
        result.text === testCase.expectedFinalText &&
        sameTokenUsage(result.metrics.tokenUsage, expectedUsage);
      results.push({
        id: testCase.id,
        passed,
        ...(passed
          ? {}
          : {
              failure: describeResult(result, {
                researcherCallCount,
                writerCallCount,
                reviewerCallCount,
                workerTopics,
                fixtureFailure,
                expectedUsage,
              }),
            }),
      });
    } catch (error: unknown) {
      const expectedError =
        fixtureFailure === undefined &&
        testCase.expectedStatus === "error" &&
        researcherCallCount === 2 &&
        researcherCallByFocus.get("opportunities") === 1 &&
        researcherCallByFocus.get("risks") === 1 &&
        writerCallCount === testCase.expectedWriterCalls &&
        Math.max(0, writerCallCount - 1) === testCase.expectedRevisionCount &&
        reviewerCallCount === testCase.expectedReviewerCalls &&
        workerTopics.every((topic) => topic.trim() === normalizedTopic) &&
        ((testCase.reviewerOutcome === "error" &&
          error instanceof Error &&
          error.message === "Recorded reviewer error.") ||
          (testCase.reviewerOutcome === "invalid" &&
            error instanceof Error &&
            error.message.includes("невалідний результат")));
      results.push({
        id: testCase.id,
        passed: expectedError,
        ...(expectedError
          ? {}
          : {
              failure: `${fixtureFailure ?? (error instanceof Error ? error.message : "Unknown evaluation error.")}; calls=research:${researcherCallCount},writer:${writerCallCount},reviewer:${reviewerCallCount}; topics=${JSON.stringify(workerTopics)}`,
            }),
      });
    }
  }

  return results;
}

export function isValidReportWorkflowEvalDataset(
  cases: ReadonlyArray<ReportWorkflowEvalCase> = reportWorkflowEvalCases,
): boolean {
  return validateReportWorkflowEvalDataset(cases) === undefined;
}

function validateReportWorkflowEvalDataset(
  cases: ReadonlyArray<ReportWorkflowEvalCase>,
): string | undefined {
  const topics = cases.map((testCase) => normalizeTopic(testCase.topic));
  if (topics.some((topic) => topic === "")) return "Eval dataset contains an empty topic.";
  if (new Set(topics).size < 5) {
    return "Eval dataset requires at least five distinct non-empty normalized topics.";
  }
  const invalidCase = cases.find(
    (testCase) => validateReportWorkflowEvalCase(testCase) !== undefined,
  );
  if (invalidCase !== undefined) return validateReportWorkflowEvalCase(invalidCase);
  return undefined;
}

function normalizeTopic(topic: string): string {
  return topic.trim().replace(/\s+/g, " ").toLowerCase();
}

function validateReportWorkflowEvalCase(testCase: ReportWorkflowEvalCase): string | undefined {
  if (testCase.topic.trim() === "") return "Eval topic must be non-empty.";
  if (testCase.researchBriefs.length !== 2) return "Expected exactly two recorded research briefs.";
  if (testCase.writerDrafts.length < testCase.expectedWriterCalls) {
    return "Recorded writer draft prefix is shorter than expected writer calls.";
  }
  if (testCase.expectedStatus === "error") {
    if (testCase.reviewerOutcome === undefined || testCase.reviews.length !== 0) {
      return "Error fixtures must describe a reviewer failure without recorded review results.";
    }
  } else if (testCase.reviewerOutcome !== undefined) {
    return "Successful fixtures cannot declare a reviewer failure.";
  } else if (testCase.reviews.length < testCase.expectedReviewerCalls) {
    return "Recorded reviewer result prefix is shorter than expected reviewer calls.";
  } else if (testCase.expectedFinalText === undefined) {
    return "Successful fixtures must declare an independent expected final report.";
  }
  const allUsage = [
    ...testCase.researchBriefs.map((item) => item.tokenUsage),
    ...testCase.writerDrafts.map((item) => item.tokenUsage),
    ...testCase.reviews.map((item) => item.tokenUsage),
  ];
  if (allUsage.some((item) => !isValidTokenUsage(item))) return "Invalid recorded token usage.";
  if (
    testCase.reviews.some(
      (item) => item.tokenUsage === undefined || item.tokenUsage.totalTokens <= 0,
    )
  ) {
    return "Recorded reviewer token usage must be positive.";
  }
  return undefined;
}

function expectedTokenUsage(testCase: ReportWorkflowEvalCase): TokenUsage {
  const usage = [
    ...testCase.researchBriefs.map((item) => item.tokenUsage),
    ...testCase.writerDrafts.slice(0, testCase.expectedWriterCalls).map((item) => item.tokenUsage),
    ...testCase.reviews
      .slice(0, testCase.expectedReviewerCalls)
      .flatMap((item) => (item.tokenUsage === undefined ? [] : [item.tokenUsage])),
  ];
  return usage.reduce<TokenUsage>(
    (total, item) => ({
      inputTokens: total.inputTokens + item.inputTokens,
      outputTokens: total.outputTokens + item.outputTokens,
      totalTokens: total.totalTokens + item.totalTokens,
    }),
    { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  );
}

function isValidTokenUsage(value: unknown): value is TokenUsage {
  if (typeof value !== "object" || value === null) return false;
  const usage = value as Partial<Record<keyof TokenUsage, unknown>>;
  return (
    Number.isInteger(usage.inputTokens) &&
    Number.isInteger(usage.outputTokens) &&
    Number.isInteger(usage.totalTokens) &&
    (usage.inputTokens as number) >= 0 &&
    (usage.outputTokens as number) >= 0 &&
    (usage.totalTokens as number) >= 0 &&
    usage.totalTokens === (usage.inputTokens as number) + (usage.outputTokens as number)
  );
}

function sameTokenUsage(actual: unknown, expected: TokenUsage): boolean {
  return (
    isValidTokenUsage(actual) &&
    actual.inputTokens === expected.inputTokens &&
    actual.outputTokens === expected.outputTokens &&
    actual.totalTokens === expected.totalTokens
  );
}

function describeResult(
  result: ReportWorkflowResult,
  details: {
    researcherCallCount: number;
    writerCallCount: number;
    reviewerCallCount: number;
    workerTopics: string[];
    fixtureFailure: string | undefined;
    expectedUsage: TokenUsage;
  },
): string {
  const metrics: Partial<ReportWorkflowMetrics> = result.metrics;
  return `status=${result.status}; topic=${JSON.stringify(result.topic)}; calls=${JSON.stringify({ research: details.researcherCallCount, writers: details.writerCallCount, reviewers: details.reviewerCallCount })}; workerTopics=${JSON.stringify(details.workerTopics)}; fixture=${details.fixtureFailure ?? "valid"}; reported=${JSON.stringify({ researchers: metrics.researcherCallCount, writers: metrics.writerCallCount, reviewers: metrics.reviewerCallCount, revisions: metrics.revisionCount, tokenUsage: metrics.tokenUsage })}; expectedTokenUsage=${JSON.stringify(details.expectedUsage)}; finalText=${JSON.stringify(result.text)}`;
}
