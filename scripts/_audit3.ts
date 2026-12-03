import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
const env: Record<string, string> = {};
for (const line of readFileSync(join(process.cwd(), '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) env[m[1]!] = m[2]!.replace(/^"|"$/g, '');
}
initializeApp({ credential: cert(JSON.parse(readFileSync((env.FIREBASE_SERVICE_ACCOUNT_PATH ?? '').replace(/^~/, homedir()), 'utf8'))), databaseURL: env.FIREBASE_DB_URL });
async function main() {
  const db = getDatabase();
  const products = Object.values((await db.ref('giga_products').get()).val() as Record<string, { id: string; sku?: string; availability?: { status: string } }>);
  const additional = ((await db.ref('giga_additional').get()).val() ?? {}) as Record<string, { weightKg?: number | null; gigahub?: unknown }>;
  const withSku = products.filter((p) => p.sku);
  const synced = withSku.filter((p) => additional[p.id]?.gigahub);
  const withWeight = products.filter((p) => typeof additional[p.id]?.weightKg === 'number' && additional[p.id]!.weightKg! > 0);
  console.log('ukupno:', products.length, '| sa SKU:', withSku.length, '| sinhronizovano:', synced.length, '| jos za sync:', withSku.length - synced.length);
  console.log('sa tezinom:', withWeight.length, '| na stanju:', products.filter((p) => p.availability?.status === 'in_stock').length);
}
main().catch((e) => { console.error(e); process.exit(1); });
