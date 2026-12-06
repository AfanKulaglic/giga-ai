import { findPostalCodesInText, lookupPostalCodes } from './postalCodes';
import { isUsableOrderPhone, normalizeOrderPhone } from './phone';

export interface ShipmentFields {
  /** Ime i prezime kupca. */
  name: string;
  /** Lokalni format bez razmaka: 062574122. */
  phone: string;
  /** Ulica i broj. */
  street: string;
  /** Grad / mjesto. */
  city: string;
  /** Poštanski broj, iz zvanične tabele — nikad izmišljen. */
  postalCode: string;
  /** Cijena dostave u KM (unosi agent). */
  delivery: string;
}

export interface ShipmentParseResult {
  fields: ShipmentFields;
  /** Polja koja parser nije mogao pouzdano da odredi. */
  missing: (keyof ShipmentFields)[];
  /** Grad prepoznat iz teksta, sa kodom iz tabele pošta. */
  postalCandidates: { code: string; place: string }[];
}

const STREET_HINTS =
  /\b(ulica|ul\.|bb|b\.b\.|naselje|put|bulevar|bul\.|trg|aleja|obala|cesta|magistrala|kralja|br\.)\b/i;

/** Riječi koje nikad nisu dio imena kupca. */
const NAME_STOP = new Set(['ulica', 'ul', 'bb', 'naselje', 'put', 'bulevar', 'trg', 'općina', 'opcina', 'grad']);

const cleanToken = (token: string) => token.replace(/^[,;.]+|[,;.]+$/g, '');

/** Bez dijaкritike i velikih slova — "Vogošća" i "Vogosca" su isto. */
const flat = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const isCapitalizedWord = (token: string) => /^[A-ZŠĐČĆŽ][a-zšđčćž]{1,}$/.test(cleanToken(token));

/**
 * Iz jednog reda teksta (npr. „Afan Kulaglic Brace Krso 15 Vogosca 062574122")
 * izvlači ime, telefon, ulicu, grad i poštanski broj. Telefon se svodi na
 * lokalni format bez razmaka i bez 387 (R41).
 *
 * Redoslijed je namjerno kao kod kupca: ime prvo, pa ulica sa brojem, pa grad.
 */
export function parseShipmentText(raw: string): ShipmentParseResult {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  const fields: ShipmentFields = { name: '', phone: '', street: '', city: '', postalCode: '', delivery: '' };
  if (!text) return { fields, missing: ['name', 'phone', 'street', 'city', 'postalCode'], postalCandidates: [] };

  // 1) Telefon: najduži niz cifara koji izgleda kao broj.
  const phoneMatch = text.match(/(\+?\d[\d\s\-/().]{6,}\d)/);
  let phoneRaw = '';
  if (phoneMatch) {
    const candidate = normalizeOrderPhone(phoneMatch[0]);
    if (isUsableOrderPhone(candidate)) {
      fields.phone = candidate;
      phoneRaw = phoneMatch[0];
    }
  }
  const withoutPhone = phoneRaw ? text.replace(phoneRaw, ' ') : text;

  // 2) Grad: iz zvanične tabele poštanskih brojeva (nikad izmišljen).
  const places = findPostalCodesInText(withoutPhone, 3);
  const postalCandidates = places.map((place) => ({ code: place.code, place: place.place }));
  const cityWords = new Set(places.flatMap((place) => place.place.split(/\s+/).map(flat)));
  if (places[0]) {
    fields.city = places[0].place;
    fields.postalCode = places[0].code;
  }

  const tokens = withoutPhone
    .replace(/\b\d{5}\b/g, ' ')
    .split(/\s+/)
    .map(cleanToken)
    .filter(Boolean);

  const used = new Set<number>();
  // 3) Ime i prezime: prve dvije capitalized riječi koje nisu grad/ulica/broj.
  const nameWords: string[] = [];
  for (let index = 0; index < tokens.length && nameWords.length < 2; index += 1) {
    const token = tokens[index]!;
    const lower = flat(token);
    if (NAME_STOP.has(lower) || STREET_HINTS.test(token) || cityWords.has(lower) || /\d/.test(token)) continue;
    if (!isCapitalizedWord(token)) continue;
    nameWords.push(token);
    used.add(index);
  }
  fields.name = nameWords.join(' ');

  // 4) Ulica: riječi neposredno prije kućnog broja (najviše dvije) + broj.
  let numberIndex = -1;
  for (let index = 0; index < tokens.length; index += 1) {
    if (used.has(index)) continue;
    if (/^\d{1,4}[a-zA-Z]?$/.test(tokens[index]!)) {
      numberIndex = index;
      break;
    }
  }
  if (numberIndex >= 0) {
    const streetWords: string[] = [];
    for (let index = numberIndex - 1; index >= 0 && streetWords.length < 2; index -= 1) {
      if (used.has(index)) break;
      const lower = flat(tokens[index]!);
      if (cityWords.has(lower) || NAME_STOP.has(lower) || /\d/.test(tokens[index]!)) break;
      streetWords.unshift(tokens[index]!);
      used.add(index);
    }
    fields.street = [...streetWords, tokens[numberIndex]!].join(' ');
  } else {
    // Bez kućnog broja: "ul. Ferhadija" ili "Ferhadija bb".
    const hintIndex = tokens.findIndex((token) => STREET_HINTS.test(token) && !used.has(tokens.indexOf(token)));
    if (hintIndex >= 0) {
      const skipHintWord = /^(ulica|ul\.?|bb|b\.b\.)$/i.test(tokens[hintIndex]!);
      const start = skipHintWord ? hintIndex + 1 : hintIndex;
      fields.street = tokens.slice(start, start + 2).join(' ');
    }
  }

  const missing: (keyof ShipmentFields)[] = [];
  if (!fields.name) missing.push('name');
  if (!fields.phone) missing.push('phone');
  if (!fields.street) missing.push('street');
  if (!fields.city) missing.push('city');
  if (!fields.postalCode) missing.push('postalCode');

  return { fields, missing, postalCandidates };
}

/** Dopuna iz AI odgovora: popunjava samo ono što parser nije našao. */
export function mergeShipmentAI(base: ShipmentFields, ai: Partial<ShipmentFields> | null): ShipmentFields {
  const merged: ShipmentFields = { ...base };
  if (!merged.name && ai?.name) merged.name = String(ai.name).trim();
  if (!merged.phone && ai?.phone) merged.phone = normalizeOrderPhone(String(ai.phone));
  if (!merged.street && ai?.street) merged.street = String(ai.street).trim();
  if (!merged.city && ai?.city) merged.city = String(ai.city).trim();
  if (!merged.postalCode && merged.city) {
    const found = lookupPostalCodes(merged.city, 1)[0];
    if (found) merged.postalCode = found.code;
  }
  if (!merged.postalCode && ai?.postalCode && /^\d{5}$/.test(String(ai.postalCode).trim())) {
    merged.postalCode = String(ai.postalCode).trim();
  }
  return merged;
}
