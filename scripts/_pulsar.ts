import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { extractColor, extractSize, familySizes, isAvailable, modelKey } from '@/lib/domain/productVariants';
import { normalizeText } from '@/lib/domain/productSearch';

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
  const db = getDatabase();
  const raw = (await db.ref('giga_products').get()).val() as Record<string, any>;
  const products = Object.values(raw).map((p: any) => ({
    ...p,
    variants: p.variants ? Object.values(p.variants) : [],
    images: p.images ? Object.values(p.images) : [],
  })) as any[];
  console.log('proizvoda u bazi:', products.length);

  const pulsar = products.filter((p) => /pulsar/i.test(p.name));
  console.log('PULSAR artikala:', pulsar.length);
  const keys = new Map<string, number>();
  for (const p of pulsar) {
    if (!extractSize(p.name)) continue;
    const k = modelKey(p.name);
    keys.set(k, (keys.get(k) ?? 0) + 1);
  }
  console.log('familije (modelKey -> broj):');
  for (const [k, n] of [...keys.entries()].sort((a, b) => b[1] - a[1])) console.log('  ', n, '|', JSON.stringify(k));

  const biggest = [...keys.entries()].sort((a, b) => b[1] - a[1])[0]!;
  const base = pulsar.find((p) => modelKey(p.name) === biggest[0] && extractSize(p.name))!;
  const catalogue = pulsar.filter((p) => modelKey(p.name) === biggest[0]);
  const sizes = familySizes(base, catalogue, 60);
  console.log('\npolazni:', base.name);
  console.log('dimenzija (maxSizes=60):', sizes.length);
  for (const s of sizes) console.log('  ', s.label, '->', s.variants.map((v) => `${v.color || '-'}:${v.price}${v.available ? '' : '(ne)'}`).join('; '));
  console.log('\nSA LIMITOM IZ KODA (maxSizes=12):', familySizes(base, catalogue).length, 'dimenzija');

  // isto, ali katalog ogranicen na 20 kao u reply.ts
  const norm = (s: string) => normalizeText(s);
  const q = modelKey(base.name);
  const twenty = pulsar.filter((p) => norm(p.name).includes(q.split(' ')[0] ?? '')).slice(0, 20);
  console.log('katalog od 20 (kao u reply.ts):', familySizes(base, twenty).length, 'dimenzija');
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
