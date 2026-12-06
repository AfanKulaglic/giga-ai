/**
 * Provjera ulice u gradu — bez AI i bez trošenja tokena.
 *
 * Koristi javni OpenStreetMap servis (Nominatim) i pamti odgovor 6 sati, pa se
 * isti upit ne šalje ponovo. Ako servis ne odgovori, vraća `unknown` i parser
 * rezultat ostaje kakav jeste (nikad se ne izmišlja ulica).
 */
export type StreetCheck = 'yes' | 'no' | 'unknown';

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
/** Nominatim traži najviše jedan zahtjev u sekundi. */
const MIN_GAP_MS = 1100;

const cache = new Map<string, { at: number; result: StreetCheck }>();
let lastCallAt = 0;

const keyOf = (street: string, city: string) => `${street.toLowerCase()}|${city.toLowerCase()}`;

/** Bez dijakritike i velikih slova — za poređenje naziva ulica. */
const flat = (value: string) =>
  String(value)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

export async function verifyStreetInCity(street: string, city: string): Promise<StreetCheck> {
  const cleanStreet = String(street ?? '').trim();
  const cleanCity = String(city ?? '').trim();
  if (!cleanStreet || !cleanCity) return 'unknown';

  const key = keyOf(cleanStreet, cleanCity);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.result;

  const wait = MIN_GAP_MS - (Date.now() - lastCallAt);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));

  try {
    lastCallAt = Date.now();
    const url =
      'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ba&q=' +
      encodeURIComponent(`${cleanStreet}, ${cleanCity}`);
    const res = await fetch(url, {
      headers: { 'User-Agent': 'GIGA.ai-asistent/1.0 (interna provjera adrese)' },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return 'unknown';
    const rows = (await res.json()) as {
      display_name?: string;
      address?: Record<string, string>;
    }[];
    const first = Array.isArray(rows) ? rows[0] : undefined;
    let result: StreetCheck = 'no';
    if (first) {
      // Nominatim zna vratiti približan rezultat — provjeravamo da odgovor
      // stvarno sadrži riječi ulice i grada, inače je "nije potvrđeno".
      const haystack = flat(
        [first.display_name ?? '', Object.values(first.address ?? {}).join(' ')].join(' '),
      );
      const streetFlat = flat(cleanStreet.replace(/\d+.*$/, ' '));
      const streetWords = streetFlat.split(/[^a-z0-9šđčćž]+/i).filter((word) => word.length >= 3);
      const cityFlat = flat(cleanCity);
      const cityWords = cityFlat.split(/[^a-z0-9šđčćž]+/i).filter((word) => word.length >= 3);
      const streetOk = streetWords.length ? streetWords.every((word) => haystack.includes(word)) : false;
      const cityOk = cityWords.length ? cityWords.some((word) => haystack.includes(word)) : false;
      result = streetOk && cityOk ? 'yes' : 'no';
    }
    cache.set(key, { at: Date.now(), result });
    if (cache.size > 500) cache.delete(cache.keys().next().value as string);
    return result;
  } catch {
    return 'unknown';
  }
}

/** Grad iz poštanskog broja — za slučaj da je naveden samo broj. */
export function postalDesignHint(hasPostal: boolean, hasCity: boolean): string | null {
  if (hasPostal && !hasCity) return 'Poštanski broj je naveden, ali grad nije prepoznat u tabeli pošta.';
  if (!hasPostal && hasCity) return 'Grad je prepoznat, poštanski broj nije u tabeli — provjeri.';
  return null;
}
