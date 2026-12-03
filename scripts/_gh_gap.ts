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
  const dump = JSON.parse(readFileSync('backups/gigahub-articles.json', 'utf8')) as {
    articles: { sku: string; name: string; stock: number | null; mpc: number | null; category: string | null }[];
  };
  const snap = await getDatabase().ref('giga_products').get();
  const products = Object.values((snap.val() ?? {}) as Record<string, { sku?: string | null }>);
  const ourSkus = new Set(products.map((p) => p.sku).filter((sku): sku is string => Boolean(sku)));
  const missing = dump.articles.filter((row) => !ourSkus.has(row.sku));
  const withStock = missing.filter((row) => (row.stock ?? 0) > 0);
  console.log(`GigaHub artikala: ${dump.articles.length} | naš katalog: ${products.length} (sa SKU ${ourSkus.size})`);
  console.log(`Nedostaje u katalogu: ${missing.length} (od toga na stanju ${withStock.length})`);
  console.log('primjeri koji nedostaju:');
  for (const row of missing.filter((r) => (r.stock ?? 0) > 0).slice(0, 8)) {
    console.log(`  #${row.sku} ${row.name.slice(0, 56)} | ${row.mpc} KM | lager ${row.stock} | ${row.category ?? ''}`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
