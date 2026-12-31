// App database bootstrap (expo-sqlite): open lampstand.db, enable foreign keys,
// run migrations, seed the bundled plan. The app DB is read-write.
import * as SQLite from 'expo-sqlite';
import bundledPlan from '../../assets/plan/plan.json';
import type { PlanData } from '../domain/types';
import { migrate } from './migrate';
import { seedPlan } from './seed';
import type { SqlDb } from './sql';

export const DB_NAME = 'lampstand.db';
export const PLAN_DATA = bundledPlan as unknown as PlanData;

export interface InitResult {
  db: SqlDb;
  rawDb: SQLite.SQLiteDatabase;
  plan: PlanData;
  schemaVersion: number;
  seeded: boolean;
}

export async function initAppDatabase(): Promise<InitResult> {
  const rawDb = await SQLite.openDatabaseAsync(DB_NAME);
  // Foreign keys are per-connection and must be enabled outside a transaction.
  await rawDb.execAsync('PRAGMA journal_mode = WAL;');
  await rawDb.execAsync('PRAGMA foreign_keys = ON;');

  const db = rawDb as unknown as SqlDb;
  const schemaVersion = await migrate(db);
  const seed = await seedPlan(db, PLAN_DATA);

  return {
    db,
    rawDb,
    plan: PLAN_DATA,
    schemaVersion,
    seeded: seed.seeded,
  };
}
