import { describe, expect, it } from "vitest";
import { reportWorkflowEvalCases } from "../evals/report-workflow-cases.js";
import {
  evaluateReportWorkflowCases,
  isValidReportWorkflowEvalDataset,
} from "../evals/evaluate-report-workflow.js";
import { ReportWorkflow, type ReportWorkflowResult } from "../src/services/report-workflow.js";

const firstCase = (results: Awaited<ReturnType<typeof evaluateReportWorkflowCases>>) =>
  results.find((result) => result.id === "first-review-approves");

const sourceText = (testCase: (typeof reportWorkflowEvalCases)[number], index = 0) =>
  testCase.writerDrafts[index]!.text.split("\n\n")[1]!;

const withTestTokenUsage = (result: ReportWorkflowResult, tokenUsage: unknown) =>
  ({ ...result, metrics: { ...result.metrics, tokenUsage } }) as unknown as ReportWorkflowResult;

describe("Report Workflow deterministic evals", () => {
  it("passes approval, bounded revisions, invalid review, and reviewer failure cases", async () => {
    const results = await evaluateReportWorkflowCases();
    expect(results).toHaveLength(6);
    expect(results.every((result) => result.passed)).toBe(true);
  });

  it("uses at least five distinct, non-empty, trimmed topics", () => {
    expect(isValidReportWorkflowEvalDataset()).toBe(true);
    const fiveDistinctTopics = reportWorkflowEvalCases.map((testCase) => ({ ...testCase }));
    fiveDistinctTopics[5]!.topic = `  ${fiveDistinctTopics[0]!.topic.toUpperCase().replaceAll(" ", "   ")}  `;
    expect(isValidReportWorkflowEvalDataset(fiveDistinctTopics)).toBe(true);
    expect(
      isValidReportWorkflowEvalDataset([
        ...reportWorkflowEvalCases.slice(0, 4),
        { ...reportWorkflowEvalCases[4]!, topic: "  " },
        { ...reportWorkflowEvalCases[5]!, topic: reportWorkflowEvalCases[0]!.topic },
      ]),
    ).toBe(false);
  });

  it("fails the default evaluator when topic diversity drops below five and restores the fixture", async () => {
    const duplicateCases = reportWorkflowEvalCases.slice(-2);
    const originalTopics = duplicateCases.map((testCase) => testCase.topic);
    for (const testCase of duplicateCases) {
      testCase.topic = reportWorkflowEvalCases[0]!.topic.toUpperCase();
    }
    try {
      const results = await evaluateReportWorkflowCases();
      expect(results).toHaveLength(reportWorkflowEvalCases.length);
      expect(results.every((result) => !result.passed)).toBe(true);
      expect(results.every((result) => result.failure?.includes("five distinct"))).toBe(true);
    } finally {
      duplicateCases.forEach((testCase, index) => {
        testCase.topic = originalTopics[index]!;
      });
    }
  });

  it("forwards each scenario topic to the result and all worker inputs", async () => {
    const results = await evaluateReportWorkflowCases((_workers, production) => ({
      run: (_topic, signal) => production.run("One constant eval topic", signal),
    }));
    expect(results.every((result) => !result.passed)).toBe(true);
  });

  it.each(["wrong", "missing"] as const)("rejects %s reviewer call metrics", async (mode) => {
    const results = await evaluateReportWorkflowCases((_workers, production) => ({
      run: async (topic, signal) => {
        const result = await production.run(topic, signal);
        const metrics = { ...result.metrics };
        if (mode === "wrong") metrics.reviewerCallCount = 0;
        else delete metrics.reviewerCallCount;
        return { ...result, metrics };
      },
    }));
    expect(firstCase(results)?.passed).toBe(false);
  });

  it.each(["wrong", "missing"] as const)("rejects %s revision metrics", async (mode) => {
    const results = await evaluateReportWorkflowCases((_workers, production) => ({
      run: async (topic, signal) => {
        const result = await production.run(topic, signal);
        const metrics = { ...result.metrics };
        if (mode === "wrong") metrics.revisionCount = 1;
        else delete metrics.revisionCount;
        return { ...result, metrics };
      },
    }));
    expect(firstCase(results)?.passed).toBe(false);
  });

  it.each(["inputTokens", "outputTokens", "totalTokens"] as const)(
    "rejects wrong %s usage while the other aggregate fields remain unchanged",
    async (field) => {
      const results = await evaluateReportWorkflowCases((_workers, production) => ({
        run: async (topic, signal) => {
          const result = await production.run(topic, signal);
          const tokenUsage = {
            ...result.metrics.tokenUsage,
            [field]: result.metrics.tokenUsage[field] + 1,
          };
          return withTestTokenUsage(result, tokenUsage);
        },
      }));
      expect(firstCase(results)?.passed).toBe(false);
    },
  );

  it.each(["inputTokens", "outputTokens", "totalTokens"] as const)(
    "rejects missing %s usage",
    async (field) => {
      const results = await evaluateReportWorkflowCases((_workers, production) => ({
        run: async (topic, signal) => {
          const result = await production.run(topic, signal);
          const tokenUsage = { ...result.metrics.tokenUsage } as Record<string, unknown>;
          delete tokenUsage[field];
          return withTestTokenUsage(result, tokenUsage);
        },
      }));
      expect(firstCase(results)?.passed).toBe(false);
    },
  );

  it.each([Number.NaN, 1.5, -1])("rejects non-integer or negative %s usage", async (invalid) => {
    const results = await evaluateReportWorkflowCases((_workers, production) => ({
      run: async (topic, signal) => {
        const result = await production.run(topic, signal);
        const tokenUsage = { ...result.metrics.tokenUsage, inputTokens: invalid };
        return withTestTokenUsage(result, tokenUsage);
      },
    }));
    expect(firstCase(results)?.passed).toBe(false);
  });

  it("rejects missing aggregate usage and a wrong split with the same total", async () => {
    const missing = await evaluateReportWorkflowCases((_workers, production) => ({
      run: async (topic, signal) => {
        const result = await production.run(topic, signal);
        return withTestTokenUsage(result, undefined);
      },
    }));
    const wrongSplit = await evaluateReportWorkflowCases((_workers, production) => ({
      run: async (topic, signal) => {
        const result = await production.run(topic, signal);
        const tokenUsage = {
          ...result.metrics.tokenUsage,
          inputTokens: result.metrics.tokenUsage.inputTokens + 1,
          outputTokens: result.metrics.tokenUsage.outputTokens - 1,
        };
        return withTestTokenUsage(result, tokenUsage);
      },
    }));
    expect(firstCase(missing)?.passed).toBe(false);
    expect(firstCase(wrongSplit)?.passed).toBe(false);
  });

  it("rejects a consistent but inflated usage total", async () => {
    const results = await evaluateReportWorkflowCases((_workers, production) => ({
      run: async (topic, signal) => {
        const result = await production.run(topic, signal);
        const tokenUsage = {
          ...result.metrics.tokenUsage,
          outputTokens: result.metrics.tokenUsage.outputTokens + 2,
          totalTokens: result.metrics.tokenUsage.totalTokens + 2,
        };
        return withTestTokenUsage(result, tokenUsage);
      },
    }));
    expect(firstCase(results)?.passed).toBe(false);
  });

  it("rejects missing reviewer usage and excludes valid unused fixture tails", async () => {
    const missingReviewerUsage = await evaluateReportWorkflowCases(
      (workers) =>
        new ReportWorkflow(workers.researchers, workers.writer, {
          review: async (input, signal) => {
            const { tokenUsage: _ignored, ...review } = await workers.reviewer.review(
              input,
              signal,
            );
            return review;
          },
        }),
    );
    expect(firstCase(missingReviewerUsage)?.passed).toBe(false);

    const first = reportWorkflowEvalCases[0]!;
    first.writerDrafts.push({
      text: "## Report\n\nUnused writer fixture [1].",
      tokenUsage: { inputTokens: 700, outputTokens: 300, totalTokens: 1000 },
    });
    first.reviews.push({
      status: "revise",
      feedback: ["This unused review must not be counted."],
      tokenUsage: { inputTokens: 800, outputTokens: 200, totalTokens: 1000 },
    });
    try {
      expect(isValidReportWorkflowEvalDataset()).toBe(true);
      expect(firstCase(await evaluateReportWorkflowCases())?.passed).toBe(true);
    } finally {
      first.writerDrafts.pop();
      first.reviews.pop();
    }
  });

  it("rejects stale final draft text even when its citation remains valid", async () => {
    const testCase = reportWorkflowEvalCases[0]!;
    const results = await evaluateReportWorkflowCases((_workers, production) => ({
      run: async (topic, signal) => {
        const result = await production.run(topic, signal);
        return {
          ...result,
          text: result.text.replace("Community solar can widen", "Community solar never widens"),
        };
      },
    }));
    expect(firstCase(results)?.passed).toBe(false);
    expect(sourceText(testCase)).toContain("Community solar can widen");
  });

  it.each([
    "writer-revises-then-approves",
    "approve-after-two-revisions",
    "third-revision-stops",
  ] as const)("rejects stale final draft text for %s", async (targetId) => {
    const testCase = reportWorkflowEvalCases.find((item) => item.id === targetId)!;
    const staleClaim = sourceText(testCase, 0);
    const results = await evaluateReportWorkflowCases((_workers, production, currentCase) => ({
      run: async (topic, signal) => {
        const result = await production.run(topic, signal);
        if (currentCase.id !== targetId) return result;
        const expected = currentCase.expectedFinalText!;
        const sources = expected.slice(expected.indexOf("\n\n## Джерела"));
        const linkedStaleClaim = staleClaim.replace(/\[(\d+)\]/g, (_marker, index: string) => {
          const citation = currentCase.researchBriefs[Number(index) - 1]!.sources[0]!;
          return `[${index}](${citation.url})`;
        });
        return { ...result, text: `## Report\n\n${linkedStaleClaim}${sources}` };
      },
    }));
    expect(results.find((result) => result.id === targetId)?.passed).toBe(false);
    expect(
      results.filter((result) => result.id !== targetId).every((result) => result.passed),
    ).toBe(true);
  });

  it("rejects extra reviewer invocation after a failed workflow", async () => {
    const results = await evaluateReportWorkflowCases((workers, production) => ({
      run: async (topic, signal) => {
        try {
          return await production.run(topic, signal);
        } catch (error: unknown) {
          await workers.reviewer.review({ topic, draft: "failed draft", briefs: [], sources: [] });
          throw error;
        }
      },
    }));
    expect(results.find((result) => result.id === "reviewer-error-stops-workflow")?.passed).toBe(
      false,
    );
  });
});
