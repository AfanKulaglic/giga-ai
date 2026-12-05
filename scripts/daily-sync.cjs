/**
 * Dnevna sinhronizacija: GigaHub (zalihe, težine, šifre, dolasci) + giga.ba katalog.
 *
 * Pokreće ga Windows Task Scheduler (vidi scripts/register-daily-task.cmd),
 * a može i ručno:  npm run daily
 *
 * Sve se piše u backups/daily-sync.log, tako da se vidi šta je urađeno i kad.
 */
const { spawn, spawnSync } = require('node:child_process');
const { appendFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');

const ROOT = process.cwd();
const LOG = join(ROOT, 'backups', 'daily-sync.log');
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PROFILE = process.env.GIGAHUB_PROFILE ?? join(process.env.USERPROFILE ?? '', '.gigahub-profile');
const CDP = process.env.GIGAHUB_CDP_URL ?? 'http://localhost:9222';

mkdirSync(join(ROOT, 'backups'), { recursive: true });

function log(line) {
  const stamped = `[${new Date().toISOString()}] ${line}`;
  console.log(stamped);
  appendFileSync(LOG, stamped + '\n', 'utf8');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function cdpReady() {
  try {
    const res = await fetch(`${CDP}/json/version`, { signal: AbortSignal.timeout(2500) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Chrome sa GigaHub profilom mora biti pokrenut — GigaHub traži prijavu. */
async function ensureChrome() {
  if (await cdpReady()) {
    log('Chrome (GigaHub) vec slusa na 9222');
    return true;
  }
  log(`Pokrecem Chrome sa profilom ${PROFILE}`);
  try {
    spawn(
      CHROME,
      [
        `--remote-debugging-port=9222`,
        `--user-data-dir=${PROFILE}`,
        '--no-first-run',
        '--no-default-browser-check',
        'https://gigahub.ba/admin/articles',
      ],
      { detached: true, stdio: 'ignore' },
    ).unref();
  } catch (error) {
    log(`Chrome nije pokrenut: ${String(error)}`);
    return false;
  }
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await sleep(2000);
    if (await cdpReady()) {
      log('Chrome je spreman');
      return true;
    }
  }
  log('Chrome se nije javio na 9222 — preskacem GigaHub dio');
  return false;
}

function run(title, command, args) {
  log(`--- ${title} ---`);
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '--max-old-space-size=4096' },
  });
  log(`--- ${title}: izlazni kod ${result.status ?? 'nepoznat'} ---`);
  return result.status === 0;
}

const quick = process.argv.includes('--quick');

(async () => {
  log(`========== Dnevna sinhronizacija: pocetak${quick ? ' (brza proba)' : ''} ==========`);
  const chrome = await ensureChrome();
  let ok = true;

  if (chrome) {
    const gigahubArgs = ['tsx', '--env-file=.env.local', 'scripts/gigahub-sync.ts', '--all'];
    if (quick) gigahubArgs.push('--limit', '3');
    ok = run('GigaHub (zalihe, tezine, sifre, dolasci)', 'npx', gigahubArgs) && ok;
  }

  ok =
    run('giga.ba katalog', 'npx', ['tsx', '--env-file=.env.local', 'worker/cli.ts', `--mode=${quick ? 'sync' : 'full'}`]) && ok;


  log(`========== Dnevna sinhronizacija: ${ok ? 'uspjesno' : 'sa greskama'} ==========`);
  process.exit(ok ? 0 : 1);
})().catch((error) => {
  log(`Neuspjeh: ${String(error)}`);
  process.exit(1);
});
