import type { Pool } from "pg";
import { z } from "zod";
import { catalogAuthContextSchema, stockUpdateInputSchema } from "./catalog-contracts.js";
import type { CatalogAuthContext, StockUpdateInput } from "./catalog-contracts.js";

export const pendingCatalogApprovalSchema = z
  .object({
    authContext: catalogAuthContextSchema,
    action: stockUpdateInputSchema,
    decisionState: z.enum(["pending", "decision_started"]).default("pending"),
  })
  .strict();

export type PendingCatalogApproval = z.infer<typeof pendingCatalogApprovalSchema>;

export interface CatalogApprovalStore {
  get(threadId: string): Promise<PendingCatalogApproval | undefined>;
  put(threadId: string, pending: PendingCatalogApproval): Promise<void>;
  claimDecision(threadId: string): Promise<boolean>;
  delete(threadId: string): Promise<void>;
}

export class InMemoryCatalogApprovalStore implements CatalogApprovalStore {
  private readonly approvals = new Map<string, PendingCatalogApproval>();

  public async get(threadId: string): Promise<PendingCatalogApproval | undefined> {
    const pending = this.approvals.get(threadId);
    return pending === undefined ? undefined : clonePending(pending);
  }

  public async put(threadId: string, pending: PendingCatalogApproval): Promise<void> {
    this.approvals.set(
      threadId,
      pendingCatalogApprovalSchema.parse({ ...pending, decisionState: "pending" }),
    );
  }

  public async claimDecision(threadId: string): Promise<boolean> {
    const pending = this.approvals.get(threadId);
    if (pending === undefined || pending.decisionState !== "pending") {
      return false;
    }
    this.approvals.set(threadId, { ...pending, decisionState: "decision_started" });
    return true;
  }

  public async delete(threadId: string): Promise<void> {
    this.approvals.delete(threadId);
  }
}

/**
 * Durable owner/action record paired with the LangGraph interrupt checkpoint.
 * The graph checkpoint remains the source of the pending tool request; this
 * row preserves the principal and permission claims needed to authorize resume.
 */
export class PostgresCatalogApprovalStore implements CatalogApprovalStore {
  public constructor(
    private readonly pool: Pool,
    private readonly agentDomain: string,
  ) {}

  public async get(threadId: string): Promise<PendingCatalogApproval | undefined> {
    const result = await this.pool.query<{
      actor_user_id: string;
      tenant_id: string;
      permissions: string[];
      action: unknown;
      decision_state: "pending" | "decision_started";
    }>(
      `SELECT actor_user_id, tenant_id, permissions, action, decision_state
       FROM lesson13_openrouter_runtime.catalog_pending_approvals
       WHERE agent_domain = $1 AND thread_id = $2`,
      [this.agentDomain, threadId],
    );
    const row = result.rows[0];
    if (row === undefined) {
      return undefined;
    }

    return pendingCatalogApprovalSchema.parse({
      authContext: {
        actorUserId: row.actor_user_id,
        tenantId: row.tenant_id,
        permissions: row.permissions,
      },
      action: decodeAction(row.action),
      decisionState: row.decision_state,
    });
  }

  public async put(threadId: string, pending: PendingCatalogApproval): Promise<void> {
    const parsed = pendingCatalogApprovalSchema.parse(pending);
    await this.pool.query(
      `INSERT INTO lesson13_openrouter_runtime.catalog_pending_approvals (
         agent_domain, thread_id, actor_user_id, tenant_id, permissions, action, decision_state
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending')
       ON CONFLICT (agent_domain, thread_id) DO UPDATE SET
         actor_user_id = EXCLUDED.actor_user_id,
         tenant_id = EXCLUDED.tenant_id,
         permissions = EXCLUDED.permissions,
         action = EXCLUDED.action,
         decision_state = 'pending',
         created_at = clock_timestamp()`,
      [
        this.agentDomain,
        threadId,
        parsed.authContext.actorUserId,
        parsed.authContext.tenantId,
        [...parsed.authContext.permissions],
        JSON.stringify(parsed.action),
      ],
    );
  }

  public async claimDecision(threadId: string): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE lesson13_openrouter_runtime.catalog_pending_approvals
       SET decision_state = 'decision_started'
       WHERE agent_domain = $1 AND thread_id = $2 AND decision_state = 'pending'`,
      [this.agentDomain, threadId],
    );
    return result.rowCount === 1;
  }

  public async delete(threadId: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM lesson13_openrouter_runtime.catalog_pending_approvals
       WHERE agent_domain = $1 AND thread_id = $2`,
      [this.agentDomain, threadId],
    );
  }
}

function decodeAction(action: unknown): StockUpdateInput {
  if (typeof action === "string") {
    return stockUpdateInputSchema.parse(JSON.parse(action) as unknown);
  }
  return stockUpdateInputSchema.parse(action);
}

function clonePending(pending: PendingCatalogApproval): PendingCatalogApproval {
  return {
    authContext: {
      actorUserId: pending.authContext.actorUserId,
      tenantId: pending.authContext.tenantId,
      permissions: [...pending.authContext.permissions] as CatalogAuthContext["permissions"],
    },
    action: { ...pending.action },
    decisionState: pending.decisionState,
  };
}
