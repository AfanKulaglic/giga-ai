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
    !/^(ulica|ul\.?|bb|b\.b\.)$/i.test(token);

  // 5) Kućni broj (15, 15a, 15/2, bb) je granica između imena i ulice.
  const numberIndex = tokens.findIndex(isHouseNumber);
  const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

  const wordIndexes: number[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (index === numberIndex) continue;
    if (!isNameCandidate(tokens[index]!)) continue;
    wordIndexes.push(index);
  }
  const beforeAll = wordIndexes.filter((index) => numberIndex < 0 || index < numberIndex);
  const afterAll = numberIndex >= 0 ? wordIndexes.filter((index) => index > numberIndex) : [];

  // 6) Dva moguća rasporeda:
  //    - „ime pa ulica": Afan Kulaglic Brace Krso 15
  //    - „ulica pa ime": Brace Krso 16 Afan Salihodzic
  //    Ako poslije broja ima dvije ili više riječi, a prije njega najviše tri,
  //    ulica je prva. Ulica nikad nije samo broj.
  const streetFirst = numberIndex >= 0 && afterAll.length >= 2 && beforeAll.length <= 3;

  const nameIdx = streetFirst ? afterAll.slice(0, 2) : beforeAll.slice(0, 2);
  // Ponovljeno ime („Afan Kulaglic Afan Kulaglic …") ne ulazi u ulicu.
  let beforePool = beforeAll.filter((index) => !nameIdx.includes(index));
  if (!streetFirst && nameIdx.length) {
    const first = flat(tokens[nameIdx[0]!]!);
    const second = nameIdx[1] !== undefined ? flat(tokens[nameIdx[1]]!) : null;
    if (second) {
      while (beforePool.length >= 2 && flat(tokens[beforePool[0]!]!) === first && flat(tokens[beforePool[1]!]!) === second) {
        beforePool = beforePool.slice(2);
      }
    }
    while (beforePool.length && flat(tokens[beforePool[0]!]!) === first) beforePool = beforePool.slice(1);
  }
  const streetIdx = streetFirst ? beforeAll.slice(-3) : beforePool.slice(-3);

  const nameText = (indexes: number[]) => indexes.map((index) => cap(tokens[index]!)).join(' ');
  const streetText = (indexes: number[], withNumber: boolean) =>
    [...indexes.map((index) => cap(tokens[index]!)), withNumber && numberIndex >= 0 ? numberToken() : '']
      .filter(Boolean)
      .join(' ')
      .trim();
  const numberToken = () => (/^bb$/i.test(tokens[numberIndex]!) ? 'bb' : tokens[numberIndex]!);

  fields.name = nameText(nameIdx);
  if (numberIndex >= 0) {
    fields.street = streetText(streetIdx, true);
  } else {
    const hintIndex = tokens.findIndex((token) => /^(ulica|ul\.?)$/i.test(token));
    if (hintIndex >= 0) {
      // „Ul. Salke Bajrića Adnan Hodzic" — riječi iza oznake ulice su ADRESA,
      // a ime kupca je ono što dolazi poslije ulice.
      const streetPart = tokens.slice(hintIndex + 1, hintIndex + 3).map(cap);
      fields.street = streetPart.join(' ');
      const usedByStreet = new Set(streetPart.map(flat));
      const afterStreet = tokens
        .slice(hintIndex + 3)
        .filter((token) => isNameCandidate(token) && !usedByStreet.has(flat(token)))
        .slice(0, 2)
        .map(cap);
      const beforeStreet = tokens
        .slice(0, hintIndex)
        .filter((token) => isNameCandidate(token) && !usedByStreet.has(flat(token)))
        .slice(0, 2)
        .map(cap);
      if (afterStreet.length === 2) fields.name = afterStreet.join(' ');
      else if (beforeStreet.length === 2) fields.name = beforeStreet.join(' ');
    } else if (beforeAll.length > 2) {
      fields.street = streetText(beforeAll.slice(-2), false);
      fields.name = nameText(beforeAll.slice(0, 2));
    }
  }

  // 8) Ime i adresa nikad ne smiju biti iste riječi (R45).
  const streetSet = new Set(fields.street ? fields.street.split(/\s+/).map(flat) : []);
  const nameWords = fields.name ? fields.name.split(/\s+/) : [];
  const cleanName = nameWords.filter((word) => !streetSet.has(flat(word)));
  if (cleanName.length < nameWords.length) {
    // Uzmi ime iz riječi koje nisu u ulici.
    const fallback = tokens
      .filter((token) => isNameCandidate(token) && !streetSet.has(flat(token)))
      .slice(0, 2)
      .map(cap);
    fields.name = (cleanName.length >= 2 ? cleanName : fallback).join(' ');
  }

  // 7) Varijante za provjeru preko OSM-a: ulica od 1, 2 ili 3 riječi, u oba
  //    rasporeda; provjerom se potvrdi koja ulica stvarno postoji u gradu.
  const variants: { name: string; street: string }[] = [{ name: fields.name, street: fields.street }];
  const pushVariant = (name: string, street: string) => {
    if (!street || /^\d+$/.test(street)) return;
    if (variants.some((variant) => variant.street.toLowerCase() === street.toLowerCase())) return;
    variants.push({ name: name || fields.name, street });
  };

  if (numberIndex >= 0) {
    const nameBefore = nameText(nameIdx.length ? nameIdx : beforeAll.slice(0, 2));
    const nameAfter = nameText(afterAll.slice(0, 2));
    const variantPool = streetFirst ? beforeAll : beforePool;
    for (let width = Math.min(3, variantPool.length); width >= 1; width -= 1) {
      const street = streetText(variantPool.slice(-width), true);
      pushVariant(streetFirst ? nameAfter : nameBefore, street);
    }
    for (let width = Math.min(2, afterAll.length); width >= 1; width -= 1) {
      const street = streetText(afterAll.slice(0, width), true);
      pushVariant(nameBefore, street);
    }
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
