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
initializeApp({
  credential: cert(JSON.parse(readFileSync((env.FIREBASE_SERVICE_ACCOUNT_PATH ?? '').replace(/^~/, homedir()), 'utf8'))),
  databaseURL: env.FIREBASE_DB_URL,
});

async function main() {
  const snap = await getDatabase().ref('giga_products').get();
  const all = Object.values((snap.val() ?? {}) as Record<string, { name: string; sku?: string | null; category?: string; price?: number }>);
  for (const term of ['PULSAR', 'THALIA', 'AURA', 'STRIDE']) {
    const hits = all.filter((p) => (p.name ?? '').toUpperCase().includes(term));
    console.log(`${term}: ${hits.length} u bazi`);
    if (term === 'PULSAR') {
      for (const p of hits.slice(0, 12)) console.log(`   - ${p.name} | ${p.price} KM | sku ${p.sku ?? 'NEMA'} | ${p.category ?? ''}`);
    }
  }
  const withoutSku = all.filter((p) => !p.sku).length;
  console.log('ukupno:', all.length, '| bez SKU:', withoutSku);
}
main().catch((e) => { console.error(e); process.exit(1); });
