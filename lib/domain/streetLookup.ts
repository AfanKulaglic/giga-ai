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
      'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=ba&q=' +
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
      // Ulica iz odgovora (bez broja) mora odgovarati onome što je uneseno.
      // Time se sprječava da „Kovačića 15" prođe kao ulica „Adema Kovačića 15".
      const address = first.address ?? {};
      const road = address.road ?? address.pedestrian ?? address.footway ?? address.residential ?? '';
      const streetOnly = flat(cleanStreet.replace(/\d+\s*[a-zA-Z]?\s*$/, ''));
      const normalizeStreet = (value: string) => flat(value).replace(/[^a-z0-9šđčćž]+/g, '');
      const wanted = normalizeStreet(streetOnly);
      const streetFlat = streetOnly;
      const streetWords = streetFlat.split(/[^a-z0-9šđčćž]+/i).filter((word) => word.length >= 3);
      const cityWords = flat(cleanCity)
        .split(/[^a-z0-9šđčćž]+/i)
        .filter((word) => word.length >= 3);

      const containsAll = (haystack: string) => streetWords.every((word) => haystack.includes(word));
      const haystack = flat([first.display_name ?? '', Object.values(address).join(' ')].join(' '));
      const roadNormalized = normalizeStreet(road);
      const cityOk = cityWords.length ? cityWords.some((word) => haystack.includes(word)) : false;

      if (roadNormalized && wanted) {
        // Ista ulica (do razmaka i dijakritike) ili je ulica dio dužeg naziva.
        const roadOk =
          roadNormalized === wanted ||
          roadNormalized.startsWith(wanted) ||
          wanted.startsWith(roadNormalized);
        result = roadOk && cityOk ? 'yes' : 'no';
      } else {
        result = containsAll(haystack) && cityOk ? 'yes' : 'no';
      }
    }    cache.set(key, { at: Date.now(), result });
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
