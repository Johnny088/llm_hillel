import type { Pool, PoolClient } from "pg";

export class ActiveCatalogAgentThreadError extends Error {
  public constructor() {
    super("Для цього thread уже виконується агент.");
    this.name = "ActiveCatalogAgentThreadError";
  }
}

export interface ThreadLock {
  acquire(threadId: string): Promise<() => Promise<void>>;
}

/** Serializes the same logical graph thread across server instances. */
export class PostgresThreadLock implements ThreadLock {
  public constructor(
    private readonly pool: Pool,
    private readonly agentDomain: string,
  ) {}

  public async acquire(threadId: string): Promise<() => Promise<void>> {
    const client = await this.pool.connect();
    const lockName = `${this.agentDomain}:${threadId}`;
    let acquired: boolean;
    try {
      const result = await client.query<{ pg_try_advisory_lock: boolean }>(
        "SELECT pg_try_advisory_lock(hashtextextended($1, 0))",
        [lockName],
      );
      acquired = result.rows[0]?.pg_try_advisory_lock === true;
    } catch (error: unknown) {
      client.release(error instanceof Error ? error : new Error("Could not acquire thread lock."));
      throw error;
    }

    if (!acquired) {
      client.release();
      throw new ActiveCatalogAgentThreadError();
    }

    return createRelease(client, lockName);
  }
}

function createRelease(client: PoolClient, lockName: string): () => Promise<void> {
  let released = false;
  return async () => {
    if (released) {
      return;
    }
    released = true;

    let releaseError: Error | undefined;
    try {
      const result = await client.query<{ pg_advisory_unlock: boolean }>(
        "SELECT pg_advisory_unlock(hashtextextended($1, 0))",
        [lockName],
      );
      if (result.rows[0]?.pg_advisory_unlock !== true) {
        releaseError = new Error("Thread lock was not held by its PostgreSQL session.");
      }
    } catch (error: unknown) {
      releaseError = error instanceof Error ? error : new Error("Could not release thread lock.");
    } finally {
      client.release(releaseError);
    }

    if (releaseError !== undefined) {
      throw releaseError;
    }
  };
}
