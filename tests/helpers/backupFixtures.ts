// Test helpers for backup tests: in-memory DB setup + a Node fs adapter
// implementing BackupFileAdapter over a temp directory.
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeSqlDb } from './nodeDb';
import { migrate } from '../../src/db/migrate';
import { seedPlan } from '../../src/db/seed';
import type { BackupFileAdapter } from '../../src/backup/backupFiles';
import type { PlanData } from '../../src/domain/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const bundledPlan = JSON.parse(
  readFileSync(join(ROOT, 'assets', 'plan', 'plan.json'), 'utf8'),
) as PlanData;

export async function freshBackupDb(): Promise<NodeSqlDb> {
  const db = new NodeSqlDb();
  await migrate(db);
  await seedPlan(db, bundledPlan);
  return db;
}

export class NodeBackupFileAdapter implements BackupFileAdapter {
  async ensureDir(dir: string): Promise<void> {
    await mkdir(dir, { recursive: true });
  }

  async exists(path: string): Promise<boolean> {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  }

  async size(path: string): Promise<number> {
    const info = await stat(path);
    return info.size;
  }

  async readText(path: string): Promise<string> {
    return readFile(path, 'utf8');
  }

  async writeText(path: string, text: string): Promise<void> {
    await writeFile(path, text, 'utf8');
  }

  async listFiles(dir: string): Promise<string[]> {
    try {
      return await readdir(dir);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return [];
      throw err;
    }
  }

  async remove(path: string): Promise<void> {
    await rm(path, { force: true });
  }
}

export async function makeTempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'lampstand-backup-'));
}

export async function removeTempDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}
