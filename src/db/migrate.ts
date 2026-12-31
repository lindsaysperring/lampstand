// PRAGMA user_version migration runner. Idempotent: already-applied versions
// are skipped; each migration and its version bump run in one transaction.
import { MIGRATIONS } from './migrations.generated';
import type { SqlDb } from './sql';

export async function getSchemaVersion(db: SqlDb): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const version = row?.user_version ?? 0;
  return typeof version === 'number' && Number.isFinite(version) ? version : 0;
}

export async function migrate(db: SqlDb): Promise<number> {
  let current = await getSchemaVersion(db);
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    await db.withTransactionAsync(async () => {
      await db.execAsync(migration.sql);
      await db.execAsync(`PRAGMA user_version = ${migration.version}`);
    });
    current = migration.version;
  }
  return current;
}
