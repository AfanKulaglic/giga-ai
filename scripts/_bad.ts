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
  const all = ((await db.ref('giga_additional').get()).val() ?? {}) as Record<string, { fields?: unknown }>;
  let bad = 0;
  const badIds: string[] = [];
  for (const [id, value] of Object.entries(all)) {
    const raw = value?.fields;
    const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw as Record<string, unknown>) : [];
    const broken = (list as { fieldName?: unknown; value?: unknown; note?: unknown }[]).filter(
      (field) => field && (typeof field.fieldName !== 'string' || typeof field.value !== 'string'),
    );
    // Polja iz GigaHuba imaju note 'gigahub' i nama su uvijek string.
    const agentBroken = broken.filter((field) => field.note !== 'gigahub');
    if (agentBroken.length) {
      bad += 1;
      if (badIds.length < 5) badIds.push(`${id} (${agentBroken.length})`);
    }
  }
  console.log('zapisa sa neispravnim poljem:', bad, '| primjeri:', badIds.join(', ') || '-');
}
main().catch((e) => { console.error(e); process.exit(1); });
