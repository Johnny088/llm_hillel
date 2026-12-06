import type {
  ResearchBrief,
  ReviewResult,
  SourceCitation,
  WriterDraft,
} from "../src/services/report-workflow.js";

export interface ReportWorkflowEvalCase {
  id: string;
  topic: string;
  researchBriefs: [ResearchBrief, ResearchBrief];
  writerDrafts: WriterDraft[];
  reviews: ReviewResult[];
  expectedStatus: "approved" | "limit_reached" | "error";
  expectedWriterCalls: number;
  expectedReviewerCalls: number;
  expectedRevisionCount: number;
  expectedFinalText?: string;
  reviewerOutcome?: "error" | "invalid";
}

const usage = (inputTokens: number, outputTokens: number) => ({
  inputTokens,
  outputTokens,
  totalTokens: inputTokens + outputTokens,
});

const source = (title: string, slug: string): SourceCitation => ({
  title,
  url: `https://research.example/${slug}`,
});

const brief = (
  focus: "opportunities" | "risks",
  summary: string,
  citation: SourceCitation,
  inputTokens: number,
  outputTokens: number,
): ResearchBrief => ({
  focus,
  summary: `${summary} [1]`,
  sources: [citation],
  tokenUsage: usage(inputTokens, outputTokens),
});

const draft = (text: string, inputTokens: number, outputTokens: number): WriterDraft => ({
  text,
  tokenUsage: usage(inputTokens, outputTokens),
});

const review = (feedback: string[], inputTokens: number, outputTokens: number): ReviewResult => ({
  status: feedback.length === 0 ? "approved" : "revise",
  feedback,
  tokenUsage: usage(inputTokens, outputTokens),
});

const makeCase = (input: {
  id: string;
  topic: string;
  opportunities: string;
  risks: string;
  opportunitySource: SourceCitation;
  riskSource: SourceCitation;
  drafts: WriterDraft[];
  reviews: ReviewResult[];
  expectedStatus: ReportWorkflowEvalCase["expectedStatus"];
  expectedRevisionCount: number;
  reviewerOutcome?: ReportWorkflowEvalCase["reviewerOutcome"];
  expectedWriterCalls?: number;
  expectedReviewerCalls?: number;
  expectedFinalText?: string;
}): ReportWorkflowEvalCase => {
  const expectedWriterCalls = input.expectedWriterCalls ?? input.drafts.length;
  const expectedReviewerCalls = input.expectedReviewerCalls ?? input.reviews.length;
  return {
    id: input.id,
    topic: input.topic,
    researchBriefs: [
      brief("opportunities", input.opportunities, input.opportunitySource, 11, 7),
      brief("risks", input.risks, input.riskSource, 13, 9),
    ],
    writerDrafts: input.drafts,
    reviews: input.reviews,
    expectedStatus: input.expectedStatus,
    expectedWriterCalls,
    expectedReviewerCalls,
    expectedRevisionCount: input.expectedRevisionCount,
    ...(input.expectedFinalText === undefined
      ? {}
      : { expectedFinalText: input.expectedFinalText }),
    ...(input.reviewerOutcome === undefined ? {} : { reviewerOutcome: input.reviewerOutcome }),
  };
};

export const reportWorkflowEvalCases: ReportWorkflowEvalCase[] = [
  makeCase({
    id: "first-review-approves",
    topic: "How community solar changes apartment access",
    opportunities: "Shared rooftops can expand access for renters",
    risks: "Allocation rules can exclude low-income households",
    opportunitySource: source("NREL community solar", "community-solar"),
    riskSource: source("DOE energy justice", "energy-justice"),
    drafts: [
      draft(
        "## Report\n\nCommunity solar can widen renter access [1] while fair allocation rules remain essential [2].",
        31,
        17,
      ),
    ],
    reviews: [review([], 19, 6)],
    expectedStatus: "approved",
    expectedRevisionCount: 0,
    expectedFinalText:
      "## Report\n\nCommunity solar can widen renter access [1](https://research.example/community-solar) while fair allocation rules remain essential [2](https://research.example/energy-justice).\n\n## Джерела\n\n1. [NREL community solar](https://research.example/community-solar)\n2. [DOE energy justice](https://research.example/energy-justice)",
  }),
  makeCase({
    id: "writer-revises-then-approves",
    topic: "What urban tree cover means for summer heat",
    opportunities: "Street trees shade sidewalks and reduce surface temperatures",
    risks: "Uneven canopy and water demand affect neighborhood benefits",
    opportunitySource: source("EPA heat island guidance", "urban-heat"),
    riskSource: source("USFS urban forestry", "urban-forestry"),
    drafts: [
      draft(
        "## Report\n\nTree cover cools streets [1], though benefits vary by block [2].",
        33,
        18,
      ),
      draft(
        "## Report\n\nTree cover cools streets [1]; cities should prioritize low-canopy blocks and plan for water needs [2].",
        39,
        24,
      ),
    ],
    reviews: [review(["Name how cities can target planting."], 21, 8), review([], 24, 7)],
    expectedStatus: "approved",
    expectedRevisionCount: 1,
    expectedFinalText:
      "## Report\n\nTree cover cools streets [1](https://research.example/urban-heat); cities should prioritize low-canopy blocks and plan for water needs [2](https://research.example/urban-forestry).\n\n## Джерела\n\n1. [EPA heat island guidance](https://research.example/urban-heat)\n2. [USFS urban forestry](https://research.example/urban-forestry)",
  }),
  makeCase({
    id: "approve-after-two-revisions",
    topic: "How small clinics can prepare for ransomware",
    opportunities: "Offline backups and staff exercises shorten recovery",
    risks: "Limited IT capacity leaves clinics exposed to downtime",
    opportunitySource: source("CISA healthcare resources", "healthcare-cyber"),
    riskSource: source("HHS cybersecurity performance goals", "hhs-cyber-goals"),
    drafts: [
      draft("## Report\n\nClinics should keep backups [1] and train staff [2].", 35, 19),
      draft(
        "## Report\n\nOffline backups [1] and phishing practice [2] help clinics recover from ransomware.",
        41,
        26,
      ),
      draft(
        "## Report\n\nClinics can reduce ransomware downtime with tested offline backups [1], staff exercises, and a written recovery plan suited to limited IT capacity [2].",
        47,
        31,
      ),
    ],
    reviews: [
      review(["Explain recovery testing."], 22, 9),
      review(["Address clinic capacity."], 25, 10),
      review([], 29, 8),
    ],
    expectedStatus: "approved",
    expectedRevisionCount: 2,
    expectedFinalText:
      "## Report\n\nClinics can reduce ransomware downtime with tested offline backups [1](https://research.example/healthcare-cyber), staff exercises, and a written recovery plan suited to limited IT capacity [2](https://research.example/hhs-cyber-goals).\n\n## Джерела\n\n1. [CISA healthcare resources](https://research.example/healthcare-cyber)\n2. [HHS cybersecurity performance goals](https://research.example/hhs-cyber-goals)",
  }),
  makeCase({
    id: "third-revision-stops",
    topic: "When heat pumps fit older homes",
    opportunities: "Cold-climate models can lower onsite emissions",
    risks: "Insulation, electrical service, and installer access constrain upgrades",
    opportunitySource: source("ENERGY STAR heat pumps", "heat-pumps"),
    riskSource: source("DOE home electrification", "home-electrification"),
    drafts: [
      draft(
        "## Report\n\nHeat pumps can lower onsite emissions [1], but older homes need assessment [2].",
        37,
        20,
      ),
      draft(
        "## Report\n\nCold-climate heat pumps reduce onsite emissions [1] when insulation and electrical service are checked [2].",
        43,
        27,
      ),
      draft(
        "## Report\n\nCold-climate heat pumps can cut onsite emissions [1], but owners should first assess insulation, electrical service, and access to qualified installers [2].",
        49,
        33,
      ),
    ],
    reviews: [
      review(["Mention home readiness."], 23, 9),
      review(["Include installer availability."], 26, 11),
      review(["Clarify that this workflow stops after three drafts."], 30, 8),
    ],
    expectedStatus: "limit_reached",
    expectedRevisionCount: 2,
    expectedFinalText:
      "## Report\n\nCold-climate heat pumps can cut onsite emissions [1](https://research.example/heat-pumps), but owners should first assess insulation, electrical service, and access to qualified installers [2](https://research.example/home-electrification).\n\n## Джерела\n\n1. [ENERGY STAR heat pumps](https://research.example/heat-pumps)\n2. [DOE home electrification](https://research.example/home-electrification)",
  }),
  makeCase({
    id: "reviewer-error-stops-workflow",
    topic: "How libraries can support digital inclusion",
    opportunities: "Device lending and coaching improve access to public services",
    risks: "Staffing and device replacement budgets limit continuity",
    opportunitySource: source("IMLS digital inclusion", "library-inclusion"),
    riskSource: source("Pew library technology", "library-technology"),
    drafts: [
      draft(
        "## Report\n\nLibraries support digital access through lending [1] and coaching [2].",
        32,
        18,
      ),
    ],
    reviews: [],
    expectedStatus: "error",
    expectedRevisionCount: 0,
    expectedReviewerCalls: 1,
    reviewerOutcome: "error",
  }),
  makeCase({
    id: "invalid-reviewer-decision-is-rejected",
    topic: "What food co-ops change for local producers",
    opportunities: "Member ownership can create stable local sales",
    risks: "Thin margins and logistics complicate producer participation",
    opportunitySource: source("USDA cooperative services", "food-coops"),
    riskSource: source("NCBA cooperative finance", "cooperative-finance"),
    drafts: [
      draft(
        "## Report\n\nFood co-ops can connect producers with member customers [1], though logistics matter [2].",
        34,
        19,
      ),
    ],
    reviews: [],
    expectedStatus: "error",
    expectedRevisionCount: 0,
    expectedReviewerCalls: 1,
    reviewerOutcome: "invalid",
  }),
];
