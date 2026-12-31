// Node test adapter over node:sqlite that satisfies the app's SqlDb surface.
// Lets repository/seed/migration tests run headless without React Native.
import { DatabaseSync } from 'node:sqlite';
import type { SqlDb, SqlParam, SqlRunResult } from '../../src/db/sql';

export class NodeSqlDb implements SqlDb {
  private readonly db: DatabaseSync;
  private inTransaction = false;

  constructor(path: string = ':memory:', options: { readOnly?: boolean } = {}) {
    this.db = options.readOnly
      ? new DatabaseSync(path, { readOnly: true })
      : new DatabaseSync(path);
    if (!options.readOnly) {
      // Mirror client.ts: foreign keys are enabled per connection.
      this.db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  async execAsync(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async runAsync(sql: string, ...params: SqlParam[]): Promise<SqlRunResult> {
    const stmt = this.db.prepare(sql);
    const result = stmt.run(...params);
    return {
      changes: Number(result.changes),
      lastInsertRowId: Number(result.lastInsertRowid),
    };
  }

  async getFirstAsync<T>(sql: string, ...params: SqlParam[]): Promise<T | null> {
    const stmt = this.db.prepare(sql);
    const row = stmt.get(...params);
    return (row as T | undefined) ?? null;
  }

  async getAllAsync<T>(sql: string, ...params: SqlParam[]): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    return stmt.all(...params) as T[];
  }

  async withTransactionAsync(task: () => Promise<void>): Promise<void> {
    if (this.inTransaction) {
      await task();
      return;
    }
    this.inTransaction = true;
    this.db.exec('BEGIN');
    try {
      await task();
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure; surface the original error
      }
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  close(): void {
    this.db.close();
  }
}
