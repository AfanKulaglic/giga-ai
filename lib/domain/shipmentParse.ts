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

/**
 * Pronalazi broj telefona u tekstu. Za svaki niz cifara proba i njegove
 * završetke (bez kućnog i poštanskog broja ispred) i vraća prvi koji je
 * upotrebljiv, sa originalnim tekstom da bi se mogao ukloniti iz upita.
 */
function findPhoneInText(text: string): { raw: string; phone: string } | null {
  const matches = [...text.matchAll(/\+?\d[\d\s\-/().]{4,}\d/g)];
  for (const match of matches) {
    const raw = match[0];
    const groups = raw.split(/\s+/).filter(Boolean);
    for (let from = 0; from < groups.length; from += 1) {
      const piece = groups.slice(from).join(' ');
      const phone = normalizeOrderPhone(piece);
      if (isUsableOrderPhone(phone)) return { raw: piece, phone };
    }
    const whole = normalizeOrderPhone(raw);
    if (isUsableOrderPhone(whole)) return { raw, phone: whole };
  }
  return null;
}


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

  // 1) Telefon: probaj sve nizove cifara i uzmi onaj koji je stvarno broj.
  //    („15 71320 062574122" ne smije pojesti kućni broj i poštanski broj.)
  const phone = findPhoneInText(text);
  if (phone) fields.phone = phone.phone;
  let rest = phone ? text.replace(phone.raw, ' ') : text;

  // 2) Poštanski broj: ako je napisan, iz njega se zna grad (zvanična tabela).
  const explicitPostal = /\b(\d{5})\b/.exec(rest)?.[1] ?? '';
  const postalByCode = explicitPostal ? lookupPostalCodes(explicitPostal, 1)[0] : undefined;
  if (postalByCode) {
    fields.postalCode = postalByCode.code;
    fields.city = postalByCode.place;
    rest = rest.replace(explicitPostal, ' ');
  }

  // 3) Grad iz naziva mjesta (i u padežu, npr. „u Vogošći").
  const places = findPostalCodesInText(rest, 3);
  const postalCandidates = places.map((place) => ({ code: place.code, place: place.place }));
  const cityWords = new Set(places.flatMap((place) => place.place.split(/\s+/).map(flat)));
  if (!fields.city && places[0]) {
    fields.city = places[0].place;
    fields.postalCode = places[0].code;
  }
  // Grad iz teksta se sklanja da se ne bi pomiješao sa imenom ili ulicom.
  for (const place of places) {
    rest = rest.replace(new RegExp(place.mentioned, 'gi'), ' ');
  }

  const tokens = rest
    .replace(/\b\d{5}\b/g, ' ')
    .split(/\s+/)
    .map(cleanToken)
    .filter(Boolean);

  const isNameCandidate = (token: string) =>
    !/\d/.test(token) && isCapitalizedWord(token) && !NAME_STOP.has(flat(token)) && !cityWords.has(flat(token));

  // 4) Kućni broj je granica između imena i ulice.
  const numberIndex = tokens.findIndex((token) => /^\d{1,4}[a-zA-Z]?$/.test(token));

  // 5) Ime i prezime: najviše tri riječi sa početka, bez ponavljanja.
  const startRun: number[] = [];
  const limit = numberIndex >= 0 ? numberIndex : tokens.length;
  for (let index = 0; index < limit && startRun.length < 3; index += 1) {
    if (!isNameCandidate(tokens[index]!)) break;
    startRun.push(index);
  }
  let nameIndexes = startRun.slice(0, 2);
  // „Afan Kulaglic Afan Kulaglic …" — ime je napisano dva puta, uzima se jednom.
  while (
    nameIndexes.length === 2 &&
    startRun.includes(nameIndexes[1]! + 1) &&
    startRun.includes(nameIndexes[1]! + 2) &&
    flat(tokens[nameIndexes[0]!]!) === flat(tokens[nameIndexes[1]! + 1]!) &&
    flat(tokens[nameIndexes[1]!]!) === flat(tokens[nameIndexes[1]! + 2]!)
  ) {
    nameIndexes = [nameIndexes[0]!, nameIndexes[1]!];
    break;
  }
  // Isto ime dva puta zaredom („Afan Afan Kulaglic").
  if (
    startRun.length >= 2 &&
    flat(tokens[startRun[0]!]!) === flat(tokens[startRun[1]!]!) &&
    startRun.length >= 3
  ) {
    nameIndexes = [startRun[0]!, startRun[2]!];
  }
  fields.name = nameIndexes.map((index) => tokens[index]!).join(' ');

  // 6) Ulica: riječi između imena i kućnog broja (najviše tri).
  if (numberIndex >= 0) {
    const ignore = new Set(nameIndexes);
    // Preskoči ponovljeno ime prije ulice.
    let cursor = Math.max(...nameIndexes) + 1;
    while (
      cursor + 1 < numberIndex &&
      ignore.size >= 2 &&
      flat(tokens[cursor]!) === flat(tokens[nameIndexes[0]!]!) &&
      flat(tokens[cursor + 1]!) === flat(tokens[nameIndexes[1]!] ?? '')
    ) {
      cursor += 2;
    }
    const streetWords: string[] = [];
    for (let index = Math.max(cursor, numberIndex - 3); index < numberIndex; index += 1) {
      if (ignore.has(index)) continue;
      if (cityWords.has(flat(tokens[index]!)) || NAME_STOP.has(flat(tokens[index]!))) continue;
      streetWords.push(tokens[index]!);
    }
    fields.street = [...streetWords, tokens[numberIndex]!].join(' ').trim();
  } else {
    // Bez kućnog broja: „ul. Ferhadija" ili „Ferhadija bb".
    const hintIndex = tokens.findIndex((token) => STREET_HINTS.test(token));
    if (hintIndex >= 0) {
      const skipHintWord = /^(ulica|ul\.?|bb|b\.b\.)$/i.test(tokens[hintIndex]!);
      const from = skipHintWord ? hintIndex + 1 : hintIndex;
      fields.street = tokens.slice(from, from + 2).join(' ');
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
