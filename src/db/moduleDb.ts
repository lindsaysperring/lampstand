// Device read-only opener for app-private Bible module SQLite files.
import type { SqlDb } from './sql';

export interface OpenedBibleModule {
  db: SqlDb;
  close: () => Promise<void>;
}

/** file:///data/... -> /data/... ; plain paths pass through unchanged. */
export function modulePathToFsPath(uriOrPath: string): string {
  if (!uriOrPath.startsWith('file://')) return uriOrPath;
  const raw = uriOrPath.slice(7);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function firstValue(row: Record<string, unknown> | null): unknown {
  if (!row) return undefined;
  const keys = Object.keys(row);
  return keys.length ? row[keys[0]] : undefined;
}

/** Open an app-private Bible module for reading only (device). */
export async function openBibleModuleDb(storedPath: string): Promise<OpenedBibleModule> {
  // Dynamic import keeps this module importable in Node tests without native code.
  const SQLite = await import('expo-sqlite');
  const fsPath = modulePathToFsPath(storedPath);
  const slash = fsPath.lastIndexOf('/');
  const dir = slash > 0 ? fsPath.slice(0, slash) : '/';
  const base = slash >= 0 ? fsPath.slice(slash + 1) : fsPath;
  let raw: Awaited<ReturnType<typeof SQLite.openDatabaseAsync>> | null = null;
  try {
    raw = await SQLite.openDatabaseAsync(base, undefined, dir);
    const db = raw as unknown as SqlDb;
    await db.execAsync('PRAGMA trusted_schema = OFF;');
    await db.execAsync('PRAGMA query_only = ON;');
    const trustedRow = await db.getFirstAsync<Record<string, unknown>>('PRAGMA trusted_schema');
    const queryOnlyRow = await db.getFirstAsync<Record<string, unknown>>('PRAGMA query_only');
    const trusted = Number(firstValue(trustedRow));
    const queryOnly = Number(firstValue(queryOnlyRow));
    if (trusted !== 0 || queryOnly !== 1) {
      throw new Error('Bible module could not be opened read-only.');
    }
    const handle = raw;
    return {
      db,
      close: async () => {
        await handle.closeAsync();
      },
    };
  } catch (err) {
    if (raw) {
      try {
        await raw.closeAsync();
      } catch {
        // ignore close failure while propagating the original error
      }
    }
    throw err;
  }
}
