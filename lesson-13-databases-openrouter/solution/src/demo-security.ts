import { ScriptedDraftGenerator } from "./testing/scripted-draft-generator.js";
import { InMemoryCampaignRepository, InMemorySecurityAuditLog } from "./security.js";
import { SecuredContentReviewAgent } from "./secure-content-review-agent.js";
import {
  createOpenRouterAgentPool,
  createOpenRouterPostgresSaver,
  LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS,
  OPENROUTER_AGENT_CHECKPOINT_SCHEMAS,
  verifyOpenRouterAgentRuntimeAccess,
} from "./agent-runtime.js";
import { readLesson13DatabaseEnv } from "./catalog-database-env.js";

const database = readLesson13DatabaseEnv();
const pool = createOpenRouterAgentPool(database.LESSON13_OPENROUTER_AGENT_DATABASE_URL);

try {
  await verifyOpenRouterAgentRuntimeAccess(pool, LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS);
  const campaigns = new InMemoryCampaignRepository([
    {
      id: "campaign-demo",
      tenantId: "tenant-demo",
      brief: "Демонстраційний бриф без реальних даних.",
      publishedContent: null,
    },
  ]);
  const auditLog = new InMemorySecurityAuditLog();
  const agent = new SecuredContentReviewAgent({
    generator: new ScriptedDraftGenerator([
      "DemoCampaign — коротке повідомлення, у якому доступна знижка.",
    ]),
    authContext: {
      actorUserId: "user-demo-editor",
      tenantId: "tenant-demo",
      permissions: ["campaigns:read", "campaigns:publish"],
    },
    campaigns,
    auditLog,
    contentReviewCheckpointer: createOpenRouterPostgresSaver(
      pool,
      OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.contentReview,
    ),
    securityCheckpointer: createOpenRouterPostgresSaver(
      pool,
      OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.security,
    ),
  });
  const reviewRun = await agent.startReview(
    {
      topic: "Підготувати короткий текст DemoCampaign зі словом знижка.",
      maxAttempts: 1,
    },
    { threadId: "lesson13-demo-review" },
  );

  if (reviewRun.status !== "completed" || reviewRun.state.outcome !== "approved") {
    throw new Error("Demo review не завершився outcome approved.");
  }

  const actionOptions = { threadId: "lesson13-demo-publish" };
  const paused = await agent.startAction(
    {
      userInput: "Опублікувати перевірену демонстраційну чернетку.",
      allowedOperation: "publish_campaign",
      resourceId: "campaign-demo",
      proposal: {
        name: "publish_campaign",
        arguments: { campaignId: "campaign-demo" },
      },
      reviewRun,
    },
    actionOptions,
  );

  if (paused.status !== "approval_required") {
    throw new Error("Demo publish не зупинився перед side effect.");
  }

  console.log("Approval payload:", paused.interrupt);
  const completed = await agent.resumeAction({ approved: true }, actionOptions);
  console.log("Safe output:", completed.safeOutput);
  console.log("Committed side effects:", campaigns.sideEffectCount);
  console.log(
    "Audit event codes:",
    auditLog.events.map((event) => event.code),
  );
} finally {
  await pool.end();
}
