import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { ActiveCatalogAgentThreadError, PostgresThreadLock } from "../src/thread-lock.js";

describe("PostgreSQL catalog thread lock", () => {
  it("namespaces advisory locks by agent domain and thread", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ pg_try_advisory_lock: true }] })
      .mockResolvedValueOnce({ rows: [{ pg_advisory_unlock: true }] });
    const client = { query, release: vi.fn() };
    const pool = { connect: vi.fn().mockResolvedValue(client) };
    const lock = new PostgresThreadLock(pool as unknown as Pool, "catalog-review");

    const release = await lock.acquire("thread-1");

    expect(query).toHaveBeenCalledWith("SELECT pg_try_advisory_lock(hashtextextended($1, 0))", [
      "catalog-review:thread-1",
    ]);
    await release();
  });

  it("destroys a lock session after unlock failure instead of returning it to the pool", async () => {
    const unlockFailure = new Error("connection dropped during unlock");
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ pg_try_advisory_lock: true }] })
      .mockRejectedValueOnce(unlockFailure);
    const release = vi.fn();
    const client = { query, release };
    const pool = { connect: vi.fn().mockResolvedValue(client) };
    const lock = new PostgresThreadLock(pool as unknown as Pool, "catalog-review");
    const unlock = await lock.acquire("thread-2");

    await expect(unlock()).rejects.toBe(unlockFailure);
    expect(release).toHaveBeenCalledWith(unlockFailure);
  });

  it("releases a connection cleanly when another instance already owns the lock", async () => {
    const release = vi.fn();
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [{ pg_try_advisory_lock: false }] }),
      release,
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };
    const lock = new PostgresThreadLock(pool as unknown as Pool, "catalog-review");

    await expect(lock.acquire("thread-3")).rejects.toBeInstanceOf(ActiveCatalogAgentThreadError);
    expect(release).toHaveBeenCalledWith();
  });
});
