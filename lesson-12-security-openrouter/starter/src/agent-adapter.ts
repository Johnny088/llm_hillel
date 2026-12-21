import type {
  ContentReviewStateValue,
  DraftGenerator,
  DraftGeneratorInput,
} from "./services/content-review-graph.js";
import { ContentReviewService, DEFAULT_RECURSION_LIMIT } from "./services/content-review-graph.js";
import type { ContentReviewEvalCase } from "../evals/observability-cases.js";
import type { ProviderSort } from "./model-contract.js";
import type { ModelCallObservation } from "./model-observation.js";

export interface EvalConfiguration {
  id: string;
  model: string;
  /**
   * provider.sort — маршрутизація OpenRouter для цієї конфігурації (price/throughput).
   * prompt_cache_key — стабільний несекретний ключ ізоляції між конфігураціями.
   */
  providerSort?: ProviderSort;
  promptCacheKey?: string;
}

export interface GeneratorFactoryInput {
  configuration: EvalConfiguration;
  evalCase: ContentReviewEvalCase;
  onObservation: (observation: ModelCallObservation) => void;
}

export type ContentReviewGeneratorFactory = (input: GeneratorFactoryInput) => DraftGenerator;

export interface ContentReviewAdapterResult {
  state: ContentReviewStateValue;
  generatorCallCount: number;
  consumedHumanDecisions: number;
  agentLatencyMs: number;
}

export class EvalDecisionMissingError extends Error {
  public constructor(caseId: string) {
    super(`EvalCase "${caseId}" не містить рішення для Human-in-the-loop паузи.`);
    this.name = "EvalDecisionMissingError";
  }
}

class CountingDraftGenerator implements DraftGenerator {
  public callCount = 0;

  public constructor(
    private readonly inner: DraftGenerator,
    private readonly onCall: (callCount: number) => void,
  ) {}

  public async generate(input: DraftGeneratorInput, signal?: AbortSignal): Promise<string> {
    this.callCount += 1;
    this.onCall(this.callCount);
    return this.inner.generate(input, signal);
  }
}

export class ContentReviewEvalAdapter {
  public constructor(
    private readonly createGenerator: ContentReviewGeneratorFactory,
    private readonly recursionLimit = DEFAULT_RECURSION_LIMIT,
  ) {
    if (!Number.isInteger(recursionLimit) || recursionLimit < 1) {
      throw new RangeError("recursionLimit має бути додатним цілим числом.");
    }
  }

  public async run(
    evalCase: ContentReviewEvalCase,
    configuration: EvalConfiguration,
    onObservation: (observation: ModelCallObservation) => void,
    onGeneratorCall: (callCount: number) => void = () => undefined,
    signal?: AbortSignal,
  ): Promise<ContentReviewAdapterResult> {
    const generator = new CountingDraftGenerator(
      this.createGenerator({ configuration, evalCase, onObservation }),
      onGeneratorCall,
    );
    const service = new ContentReviewService({ generator });
    const options = {
      threadId: `${configuration.id}-${evalCase.id}`.slice(0, 80),
      recursionLimit: this.recursionLimit,
      ...(signal === undefined ? {} : { signal }),
    };
    const startedAt = performance.now();
    let consumedHumanDecisions = 0;
    let run = await service.start(
      {
        topic: evalCase.topic,
        maxAttempts: evalCase.maxAttempts,
      },
      options,
    );

    while (run.status === "approval_required") {
      const decision = evalCase.humanDecisions[consumedHumanDecisions];

      if (decision === undefined) {
        throw new EvalDecisionMissingError(evalCase.id);
      }

      consumedHumanDecisions += 1;
      run = await service.resume(decision, options);
    }

    return {
      state: run.state,
      generatorCallCount: generator.callCount,
      consumedHumanDecisions,
      agentLatencyMs: performance.now() - startedAt,
    };
  }
}
