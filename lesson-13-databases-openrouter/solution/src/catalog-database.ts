import { Pool } from "pg";

export interface CatalogDatabaseUrls {
  adminUrl: string;
  readUrl: string;
  writeUrl: string;
}

export interface CatalogPools {
  adminPool: Pool;
  readPool: Pool;
  writePool: Pool;
}

export function createCatalogPools(urls: CatalogDatabaseUrls): CatalogPools {
  return {
    adminPool: new Pool({ connectionString: urls.adminUrl, max: 3 }),
    readPool: new Pool({ connectionString: urls.readUrl, max: 5 }),
    writePool: new Pool({ connectionString: urls.writeUrl, max: 3 }),
  };
}

export async function verifyCatalogConnections(pools: CatalogPools): Promise<{
  adminUser: string;
  readUser: string;
  writeUser: string;
}> {
  const [admin, reader, writer] = await Promise.all([
    pools.adminPool.query<{ current_user: string }>("SELECT current_user"),
    pools.readPool.query<{ current_user: string }>("SELECT current_user"),
    pools.writePool.query<{ current_user: string }>("SELECT current_user"),
  ]);

  const adminUser = admin.rows[0]?.current_user;
  const readUser = reader.rows[0]?.current_user;
  const writeUser = writer.rows[0]?.current_user;

  if (adminUser === undefined || readUser === undefined || writeUser === undefined) {
    throw new Error("PostgreSQL не повернув current_user для одного з пулів.");
  }

  return { adminUser, readUser, writeUser };
}

export async function closeCatalogPools(pools: CatalogPools): Promise<void> {
  await Promise.all([pools.adminPool.end(), pools.readPool.end(), pools.writePool.end()]);
}
