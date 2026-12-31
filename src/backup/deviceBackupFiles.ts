// Device filesystem helpers for backup export/import (new expo-file-system
// object API + expo-document-picker + expo-sharing). All Expo imports are
// dynamic so the backup core modules stay Node-testable without Expo.
import { BACKUP_MAX_FILE_BYTES } from './types';
import type { BackupFileAdapter } from './backupFiles';

function stripTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, '');
}

export function createDeviceBackupFileAdapter(): Promise<BackupFileAdapter> {
  return Promise.resolve().then(async () => {
    const fs = await import('expo-file-system');
    const { File, Directory } = fs;
    const adapter: BackupFileAdapter = {
      ensureDir: async (dir) => {
        const d = new Directory(dir);
        if (!d.exists) d.create({ intermediates: true, idempotent: true });
      },
      exists: async (path) => new File(path).exists,
      size: async (path) => {
        const f = new File(path);
        if (!f.exists) throw new Error('File not found: ' + path);
        return f.size;
      },
      readText: async (path) => new File(path).text(),
      writeText: async (path, text) => {
        const f = new File(path);
        if (f.exists) f.delete();
        f.create({ intermediates: true, overwrite: true });
        await f.write(text);
      },
      listFiles: async (dir) => {
        const d = new Directory(dir);
        if (!d.exists) return [];
        return d
          .list()
          .filter((entry) => entry instanceof File)
          .map((entry) => entry.name);
      },
      remove: async (path) => {
        const f = new File(path);
        if (f.exists) f.delete();
      },
    };
    return adapter;
  });
}

export async function deviceDocumentBaseDir(): Promise<string> {
  const fs = await import('expo-file-system');
  return stripTrailingSlashes(fs.Paths.document.uri);
}

export interface PickedBackupFile {
  uri: string;
  name: string;
  size?: number;
}

export async function pickBackupFile(): Promise<PickedBackupFile | null> {
  const DocumentPicker = await import('expo-document-picker');
  const res = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || !res.assets || res.assets.length === 0) return null;
  const asset = res.assets[0];
  return { uri: asset.uri, name: asset.name, size: asset.size };
}

/** Read a picked backup file, enforcing the 5 MB cap before reading its text. */
export async function readPickedBackupFile(
  uri: string,
): Promise<{ text: string; byteSize: number }> {
  const fs = await import('expo-file-system');
  const file = new fs.File(uri);
  if (!file.exists) throw new Error('The selected file could not be read.');
  const size = file.size;
  if (size > BACKUP_MAX_FILE_BYTES) {
    return { text: '', byteSize: size };
  }
  const text = await file.text();
  return { text, byteSize: size };
}

/** Write an exported backup into the cache directory and return its file URI. */
export async function writeBackupToCache(text: string, fileName: string): Promise<string> {
  const fs = await import('expo-file-system');
  const file = new fs.File(fs.Paths.cache, fileName);
  if (file.exists) file.delete();
  file.create({ intermediates: true, overwrite: true });
  await file.write(text);
  return file.uri;
}

export interface ShareOutcome {
  shared: boolean;
  reason?: string;
}

/** Open the system share sheet for a local file; reports when sharing is unavailable. */
export async function shareBackupFile(uri: string, dialogTitle: string): Promise<ShareOutcome> {
  const Sharing = await import('expo-sharing');
  const available = await Sharing.isAvailableAsync();
  if (!available) {
    return { shared: false, reason: 'Sharing is not available on this device.' };
  }
  await Sharing.shareAsync(uri, {
    mimeType: 'application/json',
    UTI: 'public.json',
    dialogTitle,
  });
  return { shared: true };
}
