// Minimal async SQLite surface used by migrations, seeding and repositories.
// expo-sqlite's SQLiteDatabase satisfies it, and tests substitute a Node
// adapter backed by node:sqlite (see tests/helpers/nodeDb.ts).

export type SqlParam = string | number | null;

export interface SqlRunResult {
  changes: number;
  lastInsertRowId: number;
}

export interface SqlDb {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: SqlParam[]): Promise<SqlRunResult>;
  getFirstAsync<T>(sql: string, ...params: SqlParam[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: SqlParam[]): Promise<T[]>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
}
