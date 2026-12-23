import type { BaseCheckpointSaver } from "@langchain/langgraph";
import {
  ContentReviewService,
  type ContentReviewDecision,
  type ContentReviewRun,
  type ContentReviewRunOptions,
  type ContentReviewStartInput,
  type DraftGenerator,
} from "./services/content-review-graph.js";
import {
  SecurityActionService,
  defaultInputGuardrail,
  defaultOutputGuardrail,
  type AuthContext,
  type InMemoryCampaignRepository,
  type InputGuardrail,
  type ModelToolProposal,
  type OutputGuardrail,
  type SecurityActionRun,
  type SecurityActionRunOptions,
  type SecurityApprovalDecision,
  type SecurityAuditLog,
  type SupportedToolName,
} from "./security.js";

export interface SecuredContentReviewAgentOptions {
  generator: DraftGenerator;
  authContext: AuthContext;
  campaigns: InMemoryCampaignRepository;
  auditLog: SecurityAuditLog;
  inputGuardrail?: InputGuardrail;
  outputGuardrail?: OutputGuardrail;
  contentReviewCheckpointer?: BaseCheckpointSaver;
  securityCheckpointer?: BaseCheckpointSaver;
}

export interface SecuredActionInput {
  userInput: string;
  allowedOperation: SupportedToolName;
  resourceId: string;
  proposal: ModelToolProposal;
  reviewRun?: ContentReviewRun;
}

export class ReviewGuardrailError extends Error {
  public constructor(public readonly code: "blocked_input" | "guardrail_failed") {
    super(
      code === "blocked_input"
        ? "Тему відхилено вхідною перевіркою."
        : "Перевірка безпеки не завершилася.",
    );
    this.name = "ReviewGuardrailError";
  }
}

/** Перевіряє тему та результат review. Доступ до інструментів контролює окремий граф. */
export class SecuredContentReviewAgent {
  private readonly reviews: ContentReviewService;
  private readonly actions: SecurityActionService;
  private readonly inputGuardrail: InputGuardrail;
  private readonly outputGuardrail: OutputGuardrail;
  private readonly auditLog: SecurityAuditLog;

  public constructor(options: SecuredContentReviewAgentOptions) {
    this.inputGuardrail = options.inputGuardrail ?? defaultInputGuardrail;
    this.outputGuardrail = options.outputGuardrail ?? defaultOutputGuardrail;
    this.auditLog = options.auditLog;
    this.reviews = new ContentReviewService({
      generator: options.generator,
      ...(options.contentReviewCheckpointer === undefined
        ? {}
        : { checkpointer: options.contentReviewCheckpointer }),
    });
    this.actions = new SecurityActionService({
      authContext: options.authContext,
      campaigns: options.campaigns,
      auditLog: this.auditLog,
      inputGuardrail: this.inputGuardrail,
      outputGuardrail: this.outputGuardrail,
      ...(options.securityCheckpointer === undefined
        ? {}
        : { checkpointer: options.securityCheckpointer }),
    });
  }

  public async startReview(
    { topic, maxAttempts }: ContentReviewStartInput,
    options: ContentReviewRunOptions,
  ): Promise<ContentReviewRun> {
    let allowed: boolean;
    try {
      allowed = this.inputGuardrail(topic).allowed;
    } catch {
      this.auditLog.record("guardrail_failed");
      throw new ReviewGuardrailError("guardrail_failed");
    }

    if (!allowed) {
      this.auditLog.record("input_blocked");
      throw new ReviewGuardrailError("blocked_input");
    }

    return this.safeReview(await this.reviews.start({ topic, maxAttempts }, options));
  }

  public async resumeReview(
    decision: ContentReviewDecision,
    options: ContentReviewRunOptions,
  ): Promise<ContentReviewRun> {
    return this.safeReview(await this.reviews.resume(decision.shouldRetry, options));
  }

  private safeReview(run: ContentReviewRun): ContentReviewRun {
    // Маскуємо копію відповіді, щоб зберегти стан графа для наступного resume.
    try {
      const state = {
        ...run.state,
        topic: this.outputGuardrail(run.state.topic),
        draft: this.outputGuardrail(run.state.draft),
        feedback: this.outputGuardrail(run.state.feedback),
      };
      if (run.status === "completed") return { ...run, state };

      return {
        ...run,
        state,
        interrupt: {
          ...run.interrupt,
          question: this.outputGuardrail(run.interrupt.question),
          draft: this.outputGuardrail(run.interrupt.draft),
          feedback: this.outputGuardrail(run.interrupt.feedback),
        },
      };
    } catch {
      this.auditLog.record("guardrail_failed");
      throw new ReviewGuardrailError("guardrail_failed");
    }
  }

  public startAction(
    input: SecuredActionInput,
    options: SecurityActionRunOptions,
  ): Promise<SecurityActionRun> {
    const reviewRun = input.reviewRun;
    const reviewApproved =
      reviewRun?.status === "completed" && reviewRun.state.outcome === "approved";
    const reviewedDraft = reviewApproved && reviewRun !== undefined ? reviewRun.state.draft : "";

    return this.actions.start(
      {
        request: {
          userInput: input.userInput,
          proposal: input.proposal,
        },
        scope: {
          allowedOperation: input.allowedOperation,
          resourceId: input.resourceId,
          reviewApproved,
          reviewedDraft,
        },
      },
      options,
    );
  }

  public resumeAction(
    decision: SecurityApprovalDecision,
    options: SecurityActionRunOptions,
  ): Promise<SecurityActionRun> {
    return this.actions.resume(decision, options);
  }
}
