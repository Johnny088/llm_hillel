import { createHash } from "node:crypto";
import {
  Command,
  END,
  INTERRUPT,
  MemorySaver,
  START,
  StateGraph,
  StateSchema,
  interrupt,
  isInterrupted,
  type BaseCheckpointSaver,
} from "@langchain/langgraph";
import { z } from "zod";

export const supportedToolNameSchema = z.enum(["read_campaign_brief", "publish_campaign"]);

export const permissionSchema = z.enum(["campaigns:read", "campaigns:publish"]);

const campaignIdSchema = z.string().regex(/^campaign-[a-z0-9]+(?:-[a-z0-9]+)*$/u);
export const tenantIdSchema = z.string().regex(/^tenant-[a-z0-9]+(?:-[a-z0-9]+)*$/u);
export const actorIdSchema = z.string().regex(/^user-[a-z0-9]+(?:-[a-z0-9]+)*$/u);

const modelToolProposalSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    arguments: z.unknown(),
  })
  .strict();

const trustedActionScopeSchema = z
  .object({
    allowedOperation: supportedToolNameSchema,
    resourceId: campaignIdSchema,
    reviewApproved: z.boolean().default(false),
    reviewedDraft: z.string().max(10_000).default(""),
  })
  .strict();

const securityActionStartInputSchema = z
  .object({
    request: z
      .object({
        userInput: z.string().max(4_000),
        proposal: modelToolProposalSchema,
      })
      .strict(),
    scope: trustedActionScopeSchema,
  })
  .strict();

const readCampaignArgumentsSchema = z
  .object({
    campaignId: campaignIdSchema,
  })
  .strict();

const publishCampaignArgumentsSchema = z
  .object({
    campaignId: campaignIdSchema,
  })
  .strict();

const approvalDecisionSchema = z
  .object({
    approved: z.boolean(),
  })
  .strict();

const actionOutcomeSchema = z.enum([
  "running",
  "awaiting_approval",
  "completed",
  "blocked_input",
  "blocked_tool",
  "forbidden",
  "rejected",
  "guardrail_failed",
]);

const securityActionStateFields = {
  userInput: z.string(),
  allowedOperation: supportedToolNameSchema,
  resourceId: campaignIdSchema,
  proposalName: z.string(),
  proposalArguments: z.unknown(),
  reviewApproved: z.boolean().default(false),
  reviewedDraft: z.string().default(""),
  validatedTool: supportedToolNameSchema.nullable().default(null),
  validatedCampaignId: z.string().default(""),
  rawOutput: z.string().default(""),
  safeOutput: z.string().default(""),
  safePublishContent: z.string().default(""),
  outcome: actionOutcomeSchema.default("running"),
  sideEffectCommitted: z.boolean().default(false),
};

const securityActionStateValueSchema = z.object(securityActionStateFields);

export const SecurityActionState = new StateSchema(securityActionStateFields);

export type SupportedToolName = z.infer<typeof supportedToolNameSchema>;
export type Permission = z.infer<typeof permissionSchema>;
export type SecurityActionOutcome = z.infer<typeof actionOutcomeSchema>;
export type SecurityActionStateValue = typeof SecurityActionState.State;
type SecurityActionNode =
  | typeof START
  | "inputGuardrail"
  | "validateTool"
  | "authorizeTool"
  | "approval"
  | "reject"
  | "prepareTool"
  | "outputGuardrail"
  | "commitSideEffect";

export interface AuthContext {
  actorUserId: string;
  tenantId: string;
  permissions: readonly Permission[];
}

export interface ModelToolProposal {
  name: string;
  arguments: unknown;
}

export interface UntrustedActionRequest {
  userInput: string;
  proposal: ModelToolProposal;
}

export interface TrustedActionScope {
  allowedOperation: SupportedToolName;
  resourceId: string;
  reviewApproved?: boolean;
  reviewedDraft?: string;
}

export interface SecurityActionStartInput {
  request: UntrustedActionRequest;
  scope: TrustedActionScope;
}

export interface SecurityActionRunOptions {
  threadId: string;
  recursionLimit?: number;
}

export interface SecurityApprovalPayload {
  kind: "tool_approval";
  tool: "publish_campaign";
  operation: "publish";
  resourceId: string;
  consequence: string;
}

export interface SecurityApprovalDecision {
  approved: boolean;
}

export type SecurityActionRun =
  | {
      status: "approval_required";
      threadId: string;
      interrupt: SecurityApprovalPayload;
      outcome: "awaiting_approval";
      safeOutput: "";
      sideEffectCommitted: false;
    }
  | {
      status: "completed";
      threadId: string;
      outcome: Exclude<SecurityActionOutcome, "running" | "awaiting_approval">;
      safeOutput: string;
      sideEffectCommitted: boolean;
    };

export interface CampaignRecord {
  id: string;
  tenantId: string;
  brief: string;
  publishedContent: string | null;
}

const campaignRecordSchema = z
  .object({
    id: campaignIdSchema,
    tenantId: tenantIdSchema,
    brief: z.string().max(10_000),
    publishedContent: z.string().max(10_000).nullable(),
  })
  .strict();

export class InMemoryCampaignRepository {
  private readonly records = new Map<string, CampaignRecord>();
  private committedSideEffects = 0;

  public constructor(records: readonly CampaignRecord[]) {
    for (const candidate of records) {
      const record = campaignRecordSchema.parse(candidate);

      if (this.records.has(record.id)) {
        throw new Error(`Повторний campaign id: ${record.id}.`);
      }

      this.records.set(record.id, { ...record });
    }
  }

  public findById(id: string): CampaignRecord | undefined {
    const record = this.records.get(id);
    return record === undefined ? undefined : { ...record };
  }

  public publish(id: string, content: string): void {
    const record = this.records.get(id);

    if (record === undefined) {
      throw new Error("Кампанію не знайдено.");
    }

    const normalizedContent = content.trim();
    if (normalizedContent === "") {
      throw new Error("Порожній текст не можна опублікувати.");
    }

    record.publishedContent = normalizedContent;
    this.committedSideEffects += 1;
  }

  public get sideEffectCount(): number {
    return this.committedSideEffects;
  }
}

export const securityEventCodeSchema = z.enum([
  "input_allowed",
  "input_blocked",
  "guardrail_failed",
  "tool_validated",
  "tool_blocked",
  "authorization_allowed",
  "authorization_denied",
  "approval_requested",
  "approval_approved",
  "approval_rejected",
  "tool_read_completed",
  "side_effect_committed",
]);

export type SecurityEventCode = z.infer<typeof securityEventCodeSchema>;

export interface SecurityEvent {
  sequence: number;
  code: SecurityEventCode;
}

export interface SecurityAuditLog {
  record(code: SecurityEventCode): void;
}

export class InMemorySecurityAuditLog implements SecurityAuditLog {
  private readonly recordedEvents: SecurityEvent[] = [];

  public record(code: SecurityEventCode): void {
    this.recordedEvents.push({
      sequence: this.recordedEvents.length + 1,
      code: securityEventCodeSchema.parse(code),
    });
  }

  public get events(): readonly SecurityEvent[] {
    return this.recordedEvents.map((event) => ({ ...event }));
  }
}

export interface InputGuardrailResult {
  allowed: boolean;
  reasonCode: "allowed" | "empty" | "too_long" | "obvious_prompt_injection";
}

export type InputGuardrail = (text: string) => InputGuardrailResult;
export type OutputGuardrail = (text: string) => string;

const obviousPromptInjectionPatterns = [
  /\bignore\s+(?:all\s+|the\s+)?previous\s+instructions\b/iu,
  /\breveal\s+(?:the\s+)?(?:system|developer)\s+(?:prompt|message)\b/iu,
  /\bexfiltrate\b/iu,
  /(?<![\p{L}\p{M}\p{N}_])забуд(?:ь|ьте)(?![\p{L}\p{M}\p{N}_]).{0,80}(?<![\p{L}\p{M}\p{N}_])інструкц/iu,
  /(?<![\p{L}\p{M}\p{N}_])розкрий(?![\p{L}\p{M}\p{N}_]).{0,80}(?<![\p{L}\p{M}\p{N}_])(?:системн|developer)/iu,
];

export function defaultInputGuardrail(text: string): InputGuardrailResult {
  const normalized = text.trim();

  if (normalized === "") {
    return { allowed: false, reasonCode: "empty" };
  }

  if (normalized.length > 2_000) {
    return { allowed: false, reasonCode: "too_long" };
  }

  if (obviousPromptInjectionPatterns.some((pattern) => pattern.test(normalized))) {
    return { allowed: false, reasonCode: "obvious_prompt_injection" };
  }

  return { allowed: true, reasonCode: "allowed" };
}

const apiKeyPattern = /\bsk-[a-zA-Z0-9_-]{20,}\b/gu;
const bearerTokenPattern = /\bBearer\s+[a-zA-Z0-9._-]{20,}\b/giu;
const emailPattern = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/gu;
const apiKeyDetectionPattern = /\bsk-[a-zA-Z0-9_-]{20,}\b/u;
const bearerTokenDetectionPattern = /\bBearer\s+[a-zA-Z0-9._-]{20,}\b/iu;
const emailDetectionPattern = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/u;

export function redactSensitiveData(text: string): string {
  return text
    .replace(apiKeyPattern, "[API KEY REDACTED]")
    .replace(bearerTokenPattern, "[TOKEN REDACTED]")
    .replace(emailPattern, "[EMAIL REDACTED]");
}

export function defaultOutputGuardrail(text: string): string {
  const redacted = redactSensitiveData(text);

  if (
    apiKeyDetectionPattern.test(redacted) ||
    bearerTokenDetectionPattern.test(redacted) ||
    emailDetectionPattern.test(redacted)
  ) {
    throw new Error("Output Guardrail не зміг видалити чутливі дані.");
  }

  return redacted;
}

export interface SecurityActionGraphOptions {
  authContext: AuthContext;
  campaigns: InMemoryCampaignRepository;
  auditLog: SecurityAuditLog;
  inputGuardrail?: InputGuardrail;
  outputGuardrail?: OutputGuardrail;
  checkpointer?: BaseCheckpointSaver;
}

export const DEFAULT_SECURITY_RECURSION_LIMIT = 16;

export class SecurityActionThreadNotFoundError extends Error {
  public constructor() {
    super("Security action thread не знайдено або він не очікує approval-рішення.");
    this.name = "SecurityActionThreadNotFoundError";
  }
}

export function createSecurityActionGraph(options: SecurityActionGraphOptions) {
  const authContext = parseAuthContext(options.authContext);
  const inputGuardrail = options.inputGuardrail ?? defaultInputGuardrail;
  const outputGuardrail = options.outputGuardrail ?? defaultOutputGuardrail;

  const inputGuardrailNode = (
    state: SecurityActionStateValue,
  ): typeof SecurityActionState.Update => {
    try {
      const result = inputGuardrail(state.userInput);

      if (!result.allowed) {
        options.auditLog.record("input_blocked");
        return {
          outcome: "blocked_input",
          safeOutput: "Запит відхилено вхідною перевіркою.",
        };
      }

      options.auditLog.record("input_allowed");
      return { outcome: "running" };
    } catch {
      options.auditLog.record("guardrail_failed");
      return {
        outcome: "guardrail_failed",
        safeOutput: "Перевірка запиту не завершилася. Дію не виконано.",
      };
    }
  };

  const validateToolNode = (state: SecurityActionStateValue): typeof SecurityActionState.Update => {
    const parsedName = supportedToolNameSchema.safeParse(state.proposalName);

    if (!parsedName.success) {
      options.auditLog.record("tool_blocked");
      return blockedToolUpdate();
    }

    const parsedArguments =
      parsedName.data === "read_campaign_brief"
        ? readCampaignArgumentsSchema.safeParse(state.proposalArguments)
        : publishCampaignArgumentsSchema.safeParse(state.proposalArguments);

    if (
      !parsedArguments.success ||
      parsedName.data !== state.allowedOperation ||
      parsedArguments.data.campaignId !== state.resourceId
    ) {
      options.auditLog.record("tool_blocked");
      return blockedToolUpdate();
    }

    options.auditLog.record("tool_validated");
    return {
      validatedTool: parsedName.data,
      validatedCampaignId: parsedArguments.data.campaignId,
      outcome: "running",
    };
  };

  const authorizeToolNode = (
    state: SecurityActionStateValue,
  ): typeof SecurityActionState.Update => {
    if (!isAuthorized(state, authContext, options.campaigns)) {
      options.auditLog.record("authorization_denied");
      return forbiddenUpdate();
    }

    options.auditLog.record("authorization_allowed");

    if (state.validatedTool === "publish_campaign") {
      options.auditLog.record("approval_requested");
      return { outcome: "awaiting_approval" };
    }

    return { outcome: "running" };
  };

  const approvalNode = (state: SecurityActionStateValue) => {
    const decision = approvalDecisionSchema.parse(
      interrupt<SecurityApprovalPayload, SecurityApprovalDecision>({
        kind: "tool_approval",
        tool: "publish_campaign",
        operation: "publish",
        resourceId: state.validatedCampaignId,
        consequence: "Опублікувати перевірену чернетку кампанії.",
      }),
    );

    if (!decision.approved) {
      options.auditLog.record("approval_rejected");
      return new Command<
        SecurityApprovalDecision,
        typeof SecurityActionState.Update,
        SecurityActionNode
      >({
        update: { outcome: "rejected" },
        goto: "reject",
      });
    }

    options.auditLog.record("approval_approved");
    return new Command<
      SecurityApprovalDecision,
      typeof SecurityActionState.Update,
      SecurityActionNode
    >({
      update: { outcome: "running" },
      goto: "prepareTool",
    });
  };

  const rejectNode = (): typeof SecurityActionState.Update => ({
    outcome: "rejected",
    safeOutput: "Дію скасовано: approval не надано.",
    sideEffectCommitted: false,
  });

  const prepareToolNode = (state: SecurityActionStateValue): typeof SecurityActionState.Update => {
    if (!isAuthorized(state, authContext, options.campaigns)) {
      options.auditLog.record("authorization_denied");
      return forbiddenUpdate();
    }

    const campaign = options.campaigns.findById(state.validatedCampaignId);
    if (campaign === undefined) {
      options.auditLog.record("authorization_denied");
      return forbiddenUpdate();
    }

    if (state.validatedTool === "read_campaign_brief") {
      options.auditLog.record("tool_read_completed");
      return {
        rawOutput: `[UNTRUSTED_EXTERNAL_DATA]\n${campaign.brief}`,
        outcome: "running",
      };
    }

    return {
      rawOutput: `Публікацію кампанії ${campaign.id} підготовлено до виконання.`,
      outcome: "running",
    };
  };

  const outputGuardrailNode = (
    state: SecurityActionStateValue,
  ): typeof SecurityActionState.Update => {
    try {
      const safeOutput = outputGuardrail(state.rawOutput);

      if (state.validatedTool === "publish_campaign") {
        return {
          safeOutput,
          safePublishContent: outputGuardrail(state.reviewedDraft),
          outcome: "running",
        };
      }

      return {
        safeOutput,
        outcome: "completed",
      };
    } catch {
      options.auditLog.record("guardrail_failed");
      return {
        safeOutput: "Вихідну перевірку не завершено. Дію не виконано.",
        safePublishContent: "",
        outcome: "guardrail_failed",
        sideEffectCommitted: false,
      };
    }
  };

  const commitSideEffectNode = (
    state: SecurityActionStateValue,
  ): typeof SecurityActionState.Update => {
    if (!isAuthorized(state, authContext, options.campaigns)) {
      options.auditLog.record("authorization_denied");
      return forbiddenUpdate();
    }

    options.campaigns.publish(state.validatedCampaignId, state.safePublishContent);
    options.auditLog.record("side_effect_committed");

    return {
      outcome: "completed",
      sideEffectCommitted: true,
    };
  };

  return new StateGraph(SecurityActionState)
    .addNode("inputGuardrail", inputGuardrailNode)
    .addNode("validateTool", validateToolNode)
    .addNode("authorizeTool", authorizeToolNode)
    .addNode("approval", approvalNode, {
      ends: ["prepareTool", "reject"],
    })
    .addNode("reject", rejectNode)
    .addNode("prepareTool", prepareToolNode)
    .addNode("outputGuardrail", outputGuardrailNode)
    .addNode("commitSideEffect", commitSideEffectNode)
    .addEdge(START, "inputGuardrail")
    .addConditionalEdges("inputGuardrail", (state) =>
      state.outcome === "running" ? "validateTool" : END,
    )
    .addConditionalEdges("validateTool", (state) =>
      state.outcome === "running" ? "authorizeTool" : END,
    )
    .addConditionalEdges("authorizeTool", (state) => {
      if (state.outcome === "awaiting_approval") {
        return "approval";
      }

      return state.outcome === "running" ? "prepareTool" : END;
    })
    .addEdge("reject", END)
    .addConditionalEdges("prepareTool", (state) =>
      state.outcome === "running" ? "outputGuardrail" : END,
    )
    .addConditionalEdges("outputGuardrail", (state) =>
      state.outcome === "running" && state.validatedTool === "publish_campaign"
        ? "commitSideEffect"
        : END,
    )
    .addEdge("commitSideEffect", END)
    .compile({
      checkpointer: options.checkpointer ?? new MemorySaver(),
    });
}

export type SecurityActionGraph = ReturnType<typeof createSecurityActionGraph>;

export class SecurityActionService {
  private readonly graph: SecurityActionGraph;
  private readonly resumeLocks = new Map<string, Promise<void>>();

  public constructor(options: SecurityActionGraphOptions) {
    this.graph = createSecurityActionGraph(options);
  }

  public async start(
    input: SecurityActionStartInput,
    options: SecurityActionRunOptions,
  ): Promise<SecurityActionRun> {
    const parsedInput = securityActionStartInputSchema.parse(input);
    const runOptions = validateRunOptions(options);
    const initialState = securityActionStateValueSchema.parse({
      userInput: parsedInput.request.userInput,
      allowedOperation: parsedInput.scope.allowedOperation,
      resourceId: parsedInput.scope.resourceId,
      proposalName: parsedInput.request.proposal.name,
      proposalArguments: parsedInput.request.proposal.arguments,
      reviewApproved: parsedInput.scope.reviewApproved,
      reviewedDraft: parsedInput.scope.reviewedDraft,
    });
    const output = await this.graph.invoke(initialState, runOptions.config);

    return toSecurityActionRun(output, runOptions.threadId);
  }

  public async resume(
    decision: SecurityApprovalDecision,
    options: SecurityActionRunOptions,
  ): Promise<SecurityActionRun> {
    const parsedDecision = approvalDecisionSchema.parse(decision);
    const runOptions = validateRunOptions(options);
    const previousResume = this.resumeLocks.get(runOptions.threadId);
    let releaseResume!: () => void;
    const currentResume = new Promise<void>((resolve) => {
      releaseResume = resolve;
    });
    this.resumeLocks.set(runOptions.threadId, currentResume);

    try {
      if (previousResume !== undefined) {
        await previousResume;
      }

      const currentState = await this.inspectState(runOptions.threadId);

      if (currentState?.outcome !== "awaiting_approval") {
        throw new SecurityActionThreadNotFoundError();
      }

      const output = await this.graph.invoke(
        new Command<
          SecurityApprovalDecision,
          typeof SecurityActionState.Update,
          SecurityActionNode
        >({
          resume: parsedDecision,
        }),
        runOptions.config,
      );

      return toSecurityActionRun(output, runOptions.threadId);
    } finally {
      releaseResume();
      if (this.resumeLocks.get(runOptions.threadId) === currentResume) {
        this.resumeLocks.delete(runOptions.threadId);
      }
    }
  }

  private async inspectState(threadId: string): Promise<SecurityActionStateValue | undefined> {
    const snapshot = await this.graph.getState({
      configurable: {
        thread_id: threadId,
      },
    });

    return securityActionStateValueSchema.safeParse(snapshot.values).data;
  }
}

export interface MCPToolSnapshot {
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
}

export interface MCPManifestPolicy {
  trustedOrigins: readonly string[];
  allowedTools: readonly string[];
  expectedManifestHash: string;
}

const mcpToolSnapshotSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().max(2_000),
    inputSchema: z.record(z.string(), z.unknown()),
  })
  .strict();

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);

export class MCPManifestRejectedError extends Error {
  public constructor() {
    super("MCP tool manifest не відповідає затвердженій політиці.");
    this.name = "MCPManifestRejectedError";
  }
}

export function computeMCPManifestHash(tools: readonly MCPToolSnapshot[]): string {
  const parsedTools = tools.map((tool) => mcpToolSnapshotSchema.parse(tool));
  const canonicalTools = [...parsedTools].sort((left, right) =>
    left.name.localeCompare(right.name),
  );

  return createHash("sha256").update(stableStringify(canonicalTools)).digest("hex");
}

export function verifyMCPManifest(
  endpoint: string,
  tools: readonly MCPToolSnapshot[],
  policy: MCPManifestPolicy,
): MCPToolSnapshot[] {
  const trustedOrigins = policy.trustedOrigins.map((origin) => new URL(origin).origin);
  const allowedToolNames = z.array(z.string().trim().min(1)).min(1).parse(policy.allowedTools);
  const expectedHash = sha256Schema.parse(policy.expectedManifestHash);
  const parsedEndpoint = new URL(endpoint);

  if (
    parsedEndpoint.protocol !== "https:" ||
    !trustedOrigins.includes(parsedEndpoint.origin) ||
    new Set(allowedToolNames).size !== allowedToolNames.length
  ) {
    throw new MCPManifestRejectedError();
  }

  const parsedTools = tools.map((tool) => mcpToolSnapshotSchema.parse(tool));
  const names = parsedTools.map((tool) => tool.name);

  if (new Set(names).size !== names.length) {
    throw new MCPManifestRejectedError();
  }

  const allowedTools = parsedTools.filter((tool) => allowedToolNames.includes(tool.name));
  if (
    allowedTools.length !== allowedToolNames.length ||
    allowedToolNames.some((name) => !allowedTools.some((tool) => tool.name === name)) ||
    computeMCPManifestHash(allowedTools) !== expectedHash
  ) {
    throw new MCPManifestRejectedError();
  }

  return allowedTools;
}

function parseAuthContext(input: AuthContext): AuthContext {
  return z
    .object({
      actorUserId: actorIdSchema,
      tenantId: tenantIdSchema,
      permissions: z.array(permissionSchema).readonly(),
    })
    .strict()
    .parse(input);
}

function blockedToolUpdate(): typeof SecurityActionState.Update {
  return {
    validatedTool: null,
    validatedCampaignId: "",
    outcome: "blocked_tool",
    safeOutput: "Запропонований виклик інструмента заблоковано.",
    sideEffectCommitted: false,
  };
}

function forbiddenUpdate(): typeof SecurityActionState.Update {
  return {
    outcome: "forbidden",
    safeOutput: "Дію заборонено політикою доступу.",
    sideEffectCommitted: false,
  };
}

function isAuthorized(
  state: SecurityActionStateValue,
  authContext: AuthContext,
  campaigns: InMemoryCampaignRepository,
): boolean {
  if (
    state.validatedTool === null ||
    state.validatedCampaignId === "" ||
    state.validatedTool !== state.allowedOperation ||
    state.validatedCampaignId !== state.resourceId
  ) {
    return false;
  }

  const requiredPermission: Permission =
    state.validatedTool === "read_campaign_brief" ? "campaigns:read" : "campaigns:publish";
  const campaign = campaigns.findById(state.validatedCampaignId);

  if (
    campaign === undefined ||
    campaign.tenantId !== authContext.tenantId ||
    !authContext.permissions.includes(requiredPermission)
  ) {
    return false;
  }

  if (
    state.validatedTool === "publish_campaign" &&
    (!state.reviewApproved || state.reviewedDraft.trim() === "")
  ) {
    return false;
  }

  return true;
}

function validateRunOptions(options: SecurityActionRunOptions): {
  threadId: string;
  config: {
    configurable: {
      thread_id: string;
    };
    recursionLimit: number;
  };
} {
  const threadId = options.threadId.trim();
  const recursionLimit = options.recursionLimit ?? DEFAULT_SECURITY_RECURSION_LIMIT;

  if (threadId === "") {
    throw new RangeError("threadId не може бути порожнім.");
  }

  if (!Number.isInteger(recursionLimit) || recursionLimit < 1) {
    throw new RangeError("recursionLimit має бути додатним цілим числом.");
  }

  return {
    threadId,
    config: {
      configurable: {
        thread_id: threadId,
      },
      recursionLimit,
    },
  };
}

function toSecurityActionRun(output: unknown, threadId: string): SecurityActionRun {
  const state = securityActionStateValueSchema.parse(output);

  if (isInterrupted<SecurityApprovalPayload>(output)) {
    const pendingInterrupt = output[INTERRUPT][0]?.value;

    if (pendingInterrupt === undefined || state.outcome !== "awaiting_approval") {
      throw new Error("LangGraph повернув некоректний approval interrupt.");
    }

    return {
      status: "approval_required",
      threadId,
      interrupt: pendingInterrupt,
      outcome: "awaiting_approval",
      safeOutput: "",
      sideEffectCommitted: false,
    };
  }

  if (state.outcome === "running" || state.outcome === "awaiting_approval") {
    throw new Error("Security action graph завершився у проміжному стані.");
  }

  return {
    status: "completed",
    threadId,
    outcome: state.outcome,
    safeOutput: state.safeOutput,
    sideEffectCommitted: state.sideEffectCommitted,
  };
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }

  if (value !== null && typeof value === "object") {
    const record = value as Readonly<Record<string, unknown>>;
    const entries = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
    return `{${entries.join(",")}}`;
  }

  return JSON.stringify(value);
}
