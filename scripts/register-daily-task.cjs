/**
 * Registruje dnevnu sinhronizaciju u Windows Task Scheduler (bez .cmd fajla).
 *
 *   npm run daily:register            -> svaki dan u 05:00
 *   npm run daily:register -- 07:30   -> svaki dan u 07:30
 *   npm run daily:unregister          -> uklanja zadatak
 */
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

const TASK = 'GIGA AI dnevna sinhronizacija';
const root = resolve(__dirname, '..');
const args = process.argv.slice(2);

if (args[0] === '--remove') {
  const result = spawnSync('schtasks', ['/Delete', '/F', '/TN', TASK], { stdio: 'inherit' });
  console.log(result.status === 0 ? `Zadatak "${TASK}" je uklonjen.` : 'Zadatak nije uklonjen.');
  process.exit(result.status ?? 1);
}

const time = /^\d{1,2}:\d{2}$/.test(args[0] ?? '') ? args[0] : '05:00';
const command = `cmd /c cd /d "${root}" && node scripts\\daily-sync.cjs >> backups\\daily-task.log 2>&1`;

const result = spawnSync(
  'schtasks',
  ['/Create', '/F', '/SC', 'DAILY', '/ST', time, '/TN', TASK, '/TR', command],
  { stdio: 'inherit' },
);

if (result.status === 0) {
  console.log('');
  console.log(`Zakazano: "${TASK}" — svaki dan u ${time}.`);
  console.log('Logovi: backups\\daily-sync.log i backups\\daily-task.log');
  console.log('Uklanjanje: npm run daily:unregister');
} else {
  console.log('');
  console.log('Zadatak nije zakazan. Pokreni terminal kao administrator pa probaj opet.');
}
process.exit(result.status ?? 1);
