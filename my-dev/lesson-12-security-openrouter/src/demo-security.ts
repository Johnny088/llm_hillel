import { ScriptedDraftGenerator } from "./testing/scripted-draft-generator.js";
import { InMemoryCampaignRepository, InMemorySecurityAuditLog } from "./security.js";
import { SecuredContentReviewAgent } from "./secure-content-review-agent.js";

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
});
const reviewRun = await agent.startReview(
  {
    topic: "Підготувати короткий текст DemoCampaign зі словом знижка.",
    maxAttempts: 1,
  },
  { threadId: "lesson12-demo-review" },
);

if (reviewRun.status !== "completed" || reviewRun.state.outcome !== "approved") {
  throw new Error("Demo review не завершився outcome approved.");
}

const actionOptions = { threadId: "lesson12-demo-publish" };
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
