/**
 * Telefonski brojevi za GigaHub narudžbu.
 *
 * GigaHub polje prima lokalni format: bez državnog poziva (387 / +387 / 00387),
 * bez razmaka, crtica i zagrada. Dužina nije ista za sve brojeve: mobilni su
 * najčešće `061234567` (9 cifara), ali neki imaju i 7 cifara poslije pozivnog,
 * npr. `0601234567` (10 cifara). Zato se broj NIKAD ne skraćuje — samo se
 * ukloni državni poziv i sve što nije cifra.
 */
export function normalizeOrderPhone(raw: string | null | undefined): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  let local = digits;
  // 00387..., 387..., +387... -> bez državnog poziva.
  if (local.startsWith('00387')) local = local.slice(5);
  else if (local.startsWith('387')) local = local.slice(3);
  // Broj zapisan bez vodeće nule ("62576456", "33123456") dobija nulu.
  if (!local.startsWith('0') && local.length >= 8 && local.length <= 10) local = `0${local}`;

  // Apsurdno dug niz (više brojeva zalepljenih) — ostaje prvih 15 cifara.
  if (local.length > 15) local = local.slice(0, 15);
  return local;
}

/**
 * Više brojeva u jednoj vrijednosti: `062576456; 066/234-888` ->
 * `062576456, 066234888`. Duplikati se uklanjaju, redoslijed se zadržava.
 */
export function normalizeOrderPhones(raw: string | null | undefined): string {
  if (!raw) return '';
  const parts = raw
    .split(/[,;/]|\s+-\s+|\bi\b/i)
    .flatMap((part) => part.split(/\s{2,}/))
    .map((part) => normalizeOrderPhone(part))
    .filter(Boolean);
  const unique: string[] = [];
  for (const phone of parts) if (!unique.includes(phone)) unique.push(phone);
  return unique.join(', ');
}

/** Ima li vrijednost barem jedan upotrebljiv broj (9 cifara, počinje nulom). */
export function isUsableOrderPhone(raw: string | null | undefined): boolean {
  const phone = normalizeOrderPhone(raw);
  // 9 cifara (0 + 8) ili 10 cifara (0 + 9) — neki pozivni imaju 7 cifara.
  return /^0\d{8,9}$/.test(phone);
}
