import type { TokenUsage } from "./agent-loop.js";
import { z } from "zod";

export type ResearchFocus = "opportunities" | "risks";

export interface SourceCitation {
  title: string;
  url: string;
}

export interface ResearchBrief {
  focus: ResearchFocus;
  summary: string;
  sources: SourceCitation[];
  tokenUsage: TokenUsage;
}

export interface ResearchWorker {
  research(topic: string, focus: ResearchFocus, signal?: AbortSignal): Promise<ResearchBrief>;
}

export interface WriterInput {
  topic: string;
  briefs: ReadonlyArray<ResearchBrief>;
  sources: ReadonlyArray<SourceCitation>;
  reviewFeedback?: ReadonlyArray<string>;
}

export interface WriterDraft {
  text: string;
  tokenUsage: TokenUsage;
}

export interface WriterWorker {
  write(input: WriterInput, signal?: AbortSignal): Promise<WriterDraft>;
}

export const ReviewResultSchema = z
  .object({ status: z.enum(["approved", "revise"]), feedback: z.array(z.string().trim().min(1)) })
  .superRefine((value, context) => {
    if (value.status === "approved" && value.feedback.length > 0) {
      context.addIssue({ code: "custom", message: "approved review must have empty feedback" });
    }
    if (value.status === "revise" && value.feedback.length === 0) {
      context.addIssue({ code: "custom", message: "revise review must have non-empty feedback" });
    }
  });
export type ReviewDecision = z.infer<typeof ReviewResultSchema>;
export interface ReviewResult extends ReviewDecision {
  tokenUsage?: TokenUsage;
}
export interface ReviewerInput {
  topic: string;
  draft: string;
  briefs: ReadonlyArray<ResearchBrief>;
  sources: ReadonlyArray<SourceCitation>;
}
export interface ReviewerWorker {
  review(input: ReviewerInput, signal?: AbortSignal): Promise<ReviewResult>;
}

export interface ReportWorkflowMetrics {
  researcherCallCount: number;
  writerCallCount: number;
  reviewerCallCount?: number;
  revisionCount?: number;
  modelCallCount: number;
  tokenUsage: TokenUsage;
  sourceCount: number;
  durationMs: number;
}

export interface ReportWorkflowResult {
  status: "completed" | "approved" | "limit_reached";
  topic: string;
  text: string;
  sources: SourceCitation[];
  metrics: ReportWorkflowMetrics;
}

export interface ReportWorkflowService {
  run(topic: string, signal?: AbortSignal): Promise<ReportWorkflowResult>;
}

export class ReportWorkflow implements ReportWorkflowService {
  public constructor(
    private readonly researchWorker: ResearchWorker,
    private readonly writerWorker: WriterWorker,
    private readonly reviewerWorker?: ReviewerWorker,
  ) {}

  public async run(topic: string, signal?: AbortSignal): Promise<ReportWorkflowResult> {
    const normalizedTopic = topic.trim();

    if (normalizedTopic === "") {
      throw new RangeError("Report Workflow не приймає порожню тему.");
    }

    signal?.throwIfAborted();
    const startedAt = Date.now();
    const [opportunities, risks] = await Promise.all([
      this.researchWorker.research(normalizedTopic, "opportunities", signal),
      this.researchWorker.research(normalizedTopic, "risks", signal),
    ]);

    assertResearchBrief(opportunities, "opportunities");
    assertResearchBrief(risks, "risks");
    signal?.throwIfAborted();

    const briefs = [opportunities, risks];
    const sources = deduplicateSources(briefs.flatMap((brief) => brief.sources));
    const normalizedBriefs = normalizeBriefCitationMarkers(briefs, sources);
    const baseInput: WriterInput = { topic: normalizedTopic, briefs: normalizedBriefs, sources };
    let writerCallCount = 0;
    let reviewerCallCount = 0;
    let revisionCount = 0;
    let tokenUsage = addTokenUsage(opportunities.tokenUsage, risks.tokenUsage);
    let reviewFeedback: ReadonlyArray<string> | undefined;

    while (writerCallCount < 3) {
      signal?.throwIfAborted();
      const draft = await this.writerWorker.write(
        reviewFeedback === undefined ? baseInput : { ...baseInput, reviewFeedback },
        signal,
      );
      signal?.throwIfAborted();
      writerCallCount += 1;
      tokenUsage = addTokenUsage(tokenUsage, draft.tokenUsage);
      const normalizedDraft = draft.text.trim();
      if (normalizedDraft === "") throw new Error("Writer Worker повернув порожній звіт.");

      if (this.reviewerWorker === undefined) {
        return createResult("completed", normalizedTopic, normalizedDraft, sources, {
          researcherCallCount: 2,
          writerCallCount,
          reviewerCallCount: 0,
          revisionCount: 0,
          modelCallCount: 2 + writerCallCount,
          tokenUsage,
          sourceCount: sources.length,
          durationMs: Date.now() - startedAt,
        });
      }

      const review = await this.reviewerWorker.review(
        { topic: normalizedTopic, draft: normalizedDraft, briefs: normalizedBriefs, sources },
        signal,
      );
      signal?.throwIfAborted();
      const parsedReview = ReviewResultSchema.safeParse(review);
      if (!parsedReview.success) {
        throw new Error(
          `Reviewer Worker повернув невалідний результат: ${parsedReview.error.message}`,
        );
      }
      reviewerCallCount += 1;
      tokenUsage = addTokenUsage(tokenUsage, review.tokenUsage ?? zeroTokenUsage());

      if (parsedReview.data.status === "approved") {
        return createResult("approved", normalizedTopic, normalizedDraft, sources, {
          researcherCallCount: 2,
          writerCallCount,
          reviewerCallCount,
          revisionCount,
          modelCallCount: 2 + writerCallCount + reviewerCallCount,
          tokenUsage,
          sourceCount: sources.length,
          durationMs: Date.now() - startedAt,
        });
      }
      reviewFeedback = parsedReview.data.feedback;
      if (writerCallCount >= 3) {
        return createResult("limit_reached", normalizedTopic, normalizedDraft, sources, {
          researcherCallCount: 2,
          writerCallCount,
          reviewerCallCount,
          revisionCount,
          modelCallCount: 2 + writerCallCount + reviewerCallCount,
          tokenUsage,
          sourceCount: sources.length,
          durationMs: Date.now() - startedAt,
        });
      }
      revisionCount += 1;
    }
    throw new Error("Report Workflow завершився без фінальної чернетки.");
  }
}

function createResult(
  status: ReportWorkflowResult["status"],
  topic: string,
  draft: string,
  sources: SourceCitation[],
  metrics: ReportWorkflowMetrics,
): ReportWorkflowResult {
  return {
    status,
    topic,
    text: `${linkCitationMarkers(draft, sources)}\n\n## Джерела\n\n${formatSources(sources)}`,
    sources,
    metrics,
  };
}

function assertResearchBrief(brief: ResearchBrief, expectedFocus: ResearchFocus): void {
  if (brief.focus !== expectedFocus) {
    throw new Error(`Researcher Worker повернув неочікуваний focus: ${brief.focus}.`);
  }

  if (brief.summary.trim() === "") {
    throw new Error(`Researcher Worker повернув порожній ${expectedFocus} brief.`);
  }

  if (brief.sources.length === 0) {
    throw new Error(`Researcher Worker не повернув джерела для ${expectedFocus} brief.`);
  }
}

function deduplicateSources(sources: ReadonlyArray<SourceCitation>): SourceCitation[] {
  const uniqueSources = new Map<string, SourceCitation>();

  for (const source of sources) {
    const url = source.url.trim();
    const title = source.title.trim();

    if (url === "" || title === "") {
      throw new Error("Citation має містити непорожні title та url.");
    }

    if (!uniqueSources.has(url)) {
      uniqueSources.set(url, { title, url });
    }
  }

  return [...uniqueSources.values()];
}

function normalizeBriefCitationMarkers(
  briefs: ReadonlyArray<ResearchBrief>,
  sources: ReadonlyArray<SourceCitation>,
): ResearchBrief[] {
  const globalIndexByUrl = new Map(sources.map((source, index) => [source.url, index + 1]));
  const globalSourceByUrl = new Map(sources.map((source) => [source.url, source]));

  return briefs.map((brief) => ({
    ...brief,
    sources: brief.sources.map((source) => {
      const canonicalSource = globalSourceByUrl.get(source.url.trim());
      if (canonicalSource === undefined) {
        throw new Error(`Researcher Worker повернув невідоме джерело в ${brief.focus} brief.`);
      }
      return canonicalSource;
    }),
    summary: brief.summary.replace(/\[(\d+)\]/g, (_marker, rawIndex: string) => {
      const localSource = brief.sources[Number(rawIndex) - 1];
      if (localSource === undefined) {
        throw new Error(
          `Researcher Worker використав невідоме citation посилання [${rawIndex}] в ${brief.focus} brief.`,
        );
      }

      const globalIndex = globalIndexByUrl.get(localSource.url.trim());
      if (globalIndex === undefined) {
        throw new Error(
          `Researcher Worker використав невідоме citation джерело [${rawIndex}] в ${brief.focus} brief.`,
        );
      }

      return `[${globalIndex}]`;
    }),
  }));
}

function formatSources(sources: ReadonlyArray<SourceCitation>): string {
  return sources
    .map((source, index) => `${index + 1}. [${escapeMarkdownLabel(source.title)}](${source.url})`)
    .join("\n");
}

function linkCitationMarkers(text: string, sources: ReadonlyArray<SourceCitation>): string {
  const prelinkedMarker = text.match(/\[(\d+)\]\(/u);

  if (prelinkedMarker !== null) {
    throw new Error(
      `Writer Worker має повертати сирі citation markers, а не Markdown-посилання [${prelinkedMarker[1]}].`,
    );
  }

  let citationCount = 0;
  const linkedText = text.replace(/\[(\d+)\](?!\()/g, (_marker: string, rawIndex: string) => {
    const source = sources[Number(rawIndex) - 1];

    if (source === undefined) {
      throw new Error(`Writer Worker використав невідоме citation посилання [${rawIndex}].`);
    }

    citationCount += 1;
    return `[${rawIndex}](${source.url})`;
  });

  if (citationCount === 0) {
    throw new Error("Writer Worker не додав citation посилання до звіту.");
  }

  return linkedText;
}

function escapeMarkdownLabel(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("[", "\\[").replaceAll("]", "\\]");
}

function addTokenUsage(...items: ReadonlyArray<TokenUsage>): TokenUsage {
  return items.reduce<TokenUsage>(
    (total, item) => ({
      inputTokens: total.inputTokens + item.inputTokens,
      outputTokens: total.outputTokens + item.outputTokens,
      totalTokens: total.totalTokens + item.totalTokens,
    }),
    {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    },
  );
}

function zeroTokenUsage(): TokenUsage {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
}
