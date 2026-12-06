import { lookupPostalCodes, matchPlaceWord } from './postalCodes';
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
  /**
   * Moguće podjele na ime i ulicu, od najvjerovatnije. Provjerom ulice u gradu
   * (OSM) bira se varijanta koja stvarno postoji — tako se ne pomiješa ime kupca
   * sa ulicom.
   */
  variants: { name: string; street: string }[];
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
  // Natpisi tipa „Ime:", „Ulica:", „Grad:" se uklanjaju prije svega.
  const cleaned = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .replace(
      /\b(ime(s+is+prezime)?|prezime|kupac|ulica(s+is+broj)?|adresa|grad|mjesto|naselje|op[cć]ina|telefon|tel|mob|mobitel|po[sš]tanski(s+broj)?|po[sš]ta|dostava)s*[:-]s*/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();

  const text = cleaned;
  const fields: ShipmentFields = { name: '', phone: '', street: '', city: '', postalCode: '', delivery: '' };
  if (!text) {
    return { fields, missing: ['name', 'phone', 'street', 'city', 'postalCode'], postalCandidates: [], variants: [] };
  }

  // 1) Telefon: probaj sve nizove cifara i uzmi onaj koji je stvarno broj.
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

  // 3) Grad: samo CIJELA riječ iz tabele pošta, nikad komad ulice.
  const words = rest.split(/\s+/).map(cleanToken).filter(Boolean);
  const houseNumberNext = (index: number) => /^\d{1,4}(\/\d{1,3})?[a-zA-Z]?$/.test(words[index + 1] ?? '');
  const postalCandidates: { code: string; place: string }[] = [];
  let cityIndex = -1;
  for (let index = 0; index < words.length; index += 1) {
    const token = words[index]!;
    if (!/^[A-Za-zŠĐČĆŽšđčćž.']{3,}$/.test(token)) continue;
    // Riječ ispred kućnog broja je dio ulice, ne grad.
    if (houseNumberNext(index)) continue;
    const match = matchPlaceWord(token);
    if (!match) continue;
    if (!postalCandidates.some((entry) => entry.code === match.code)) {
      postalCandidates.push({ code: match.code, place: match.place });
    }
    cityIndex = index;
  }
  const cityWords = new Set(
    (cityIndex >= 0 ? [words[cityIndex]!] : []).map(flat),
  );
  if (!fields.city && cityIndex >= 0) {
    const token = words[cityIndex]!;
    const match = matchPlaceWord(token)!;
    fields.city = match.place;
    fields.postalCode = match.code;
    rest = words.filter((_, index) => index !== cityIndex).join(' ');
  }

  const tokens = rest
    .replace(/\b\d{5}\b/g, ' ')
    .split(/\s+/)
    .map(cleanToken)
    .filter(Boolean);

  const isWord = (token: string) => /^[A-Za-zŠĐČĆŽšđčćž.']+$/.test(token);
  const isHouseNumber = (token: string) => /^\d{1,4}(\/\d{1,3})?[a-zA-Z]?$/.test(token) || /^bb$/i.test(token);
  const isNameCandidate = (token: string) =>
    isWord(token) &&
    !NAME_STOP.has(flat(token)) &&
    !cityWords.has(flat(token)) &&
    !/^(ulica|ul.?|bb|b.b.)$/i.test(token);

  // 4) Kućni broj (15, 15a, 15/2, bb) dijeli ime od ulice.
  const numberIndex = tokens.findIndex(isHouseNumber);

  // 5) Ime i prezime: prve dvije riječi koje nisu grad, ulica ni broj.
  const nameIndexes: number[] = [];
  for (let index = 0; index < tokens.length && nameIndexes.length < 2; index += 1) {
    const token = tokens[index]!;
    if (isHouseNumber(token)) break;
    if (!isNameCandidate(token)) continue;
    nameIndexes.push(index);
  }
  // Ime napisano dva puta („Afan Kulaglic Afan Kulaglic …") — uzima se jednom.
  if (nameIndexes.length === 2) {
    const [first, second] = nameIndexes;
    if (
      tokens[second! + 1] &&
      tokens[second! + 2] &&
      flat(tokens[first!]!) === flat(tokens[second! + 1]!) &&
      flat(tokens[second!]!) === flat(tokens[second! + 2]!)
    ) {
      // preskačemo ponovljeno ime pri traženju ulice
      nameIndexes.push(second! + 1, second! + 2);
    }
  }
  const nameTokens = nameIndexes.filter((index) => index === nameIndexes[0] || index === nameIndexes[1]);
  fields.name = nameTokens
    .map((index) => tokens[index]!)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

  const nameSet = new Set(nameIndexes);
  const skip = new Set<number>(nameIndexes);

  // 6) Ulica: riječi između imena i kućnog broja (najviše tri).
  if (numberIndex >= 0) {
    const streetWords: string[] = [];
    let from = Math.max(0, numberIndex - 3);
    for (let index = from; index < numberIndex; index += 1) {
      if (skip.has(index) || nameSet.has(index)) continue;
      const token = tokens[index]!;
      if (cityWords.has(flat(token)) || NAME_STOP.has(flat(token))) continue;
      streetWords.push(token);
    }
    const streetPart = streetWords
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
    const numberPart = tokens[numberIndex]!.toUpperCase() === 'BB' ? 'bb' : tokens[numberIndex]!;
    fields.street = [streetPart, numberPart].filter(Boolean).join(' ').trim();
  } else {
    // Bez kućnog broja: „ul. Ferhadija".
    const hintIndex = tokens.findIndex((token) => /^(ulica|ul.?)$/i.test(token));
    if (hintIndex >= 0) fields.street = tokens.slice(hintIndex + 1, hintIndex + 3).join(' ');
  }

  // Varijante za provjeru: ulica može uzeti 1, 2 ili 3 zadnje riječi prije broja
  // (ili prije grada kad broja nema). Provjerom preko OSM-a bira se ona koja
  // stvarno postoji u tom gradu.
  const variants: { name: string; street: string }[] = [{ name: fields.name, street: fields.street }];
  const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
  const boundary = numberIndex >= 0 ? numberIndex : tokens.length;
  const usable: number[] = [];
  for (let index = 0; index < boundary; index += 1) {
    if (skip.has(index) || nameSet.has(index)) continue;
    const token = tokens[index]!;
    if (cityWords.has(flat(token)) || NAME_STOP.has(flat(token))) continue;
    if (!isNameCandidate(token)) continue;
    usable.push(index);
  }
  const numberPart = numberIndex >= 0 ? tokens[numberIndex]! : null;
  for (let width = Math.min(3, usable.length); width >= 1; width -= 1) {
    const picked = usable.slice(usable.length - width);
    const street = [...picked.map((index) => cap(tokens[index]!)), numberPart ?? '']
      .filter(Boolean)
      .join(' ')
      .trim();
    if (!street || variants.some((variant) => variant.street.toLowerCase() === street.toLowerCase())) continue;
    const firstUsable = usable.slice(0, Math.max(0, usable.length - width));
    const nameWords = tokens
      .slice(0, picked[0] ?? boundary)
      .filter((token) => isNameCandidate(token))
      .slice(0, 2)
      .map(cap);
    variants.push({ name: nameWords.join(' ') || fields.name, street });
    void firstUsable;
  }

  const missing: (keyof ShipmentFields)[] = [];
  if (!fields.name) missing.push('name');
  if (!fields.phone) missing.push('phone');
  if (!fields.street) missing.push('street');
  if (!fields.city) missing.push('city');
  if (!fields.postalCode) missing.push('postalCode');

  return { fields, missing, postalCandidates, variants };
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
