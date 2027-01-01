import { join } from 'node:path';

/**
 * Directory holding the golden fixtures: the NIV MyBible module
 * (NIV_11_1_.SQLite3) and the six EGW EPUBs (en_PP, en_PK, en_SC, en_DA,
 * en_MB, en_COL). They are copyrighted and not stored in this repo; CI
 * decrypts them (see .github/workflows/ci.yml) and sets
 * LAMPSTAND_FIXTURES_DIR. Locally the build-host path is the default.
 */
export const FIXTURES_DIR =
  process.env.LAMPSTAND_FIXTURES_DIR ?? '/home/ubuntu/.hermes/webui/attachments/bc631f0ae413';

export function fixturePath(...parts: string[]): string {
  return join(FIXTURES_DIR, ...parts);
}
