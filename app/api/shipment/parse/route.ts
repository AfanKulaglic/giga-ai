import { requireAuth } from '@/lib/api/auth';
import { jsonError, ok } from '@/lib/api/errors';
import { isAIAvailable, chatJson } from '@/lib/ai/client';
import { mergeShipmentAI, parseShipmentText, type ShipmentFields } from '@/lib/domain/shipmentParse';
import { verifyStreetInCity } from '@/lib/domain/streetLookup';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * Priprema podataka za „Novu pošiljku". Ništa se ne upisuje u GigaHub —
 * GigaHub je tuđi sistem i samo ga čitamo. Ovaj alat samo razumije zalijepljeni
 * tekst i vrati polja spremna za kopiranje.
 *
 * Parser radi prvo; AI se zove samo ako neko polje ostane nepoznato, sa kratkim
 * odgovorom (minimalno trošenje kvote).
 */
export async function POST(req: Request) {
  try {
    await requireAuth(req);
    const body = (await req.json().catch(() => ({}))) as { text?: string };
    const text = String(body.text ?? '').slice(0, 600);
    const parsed = parseShipmentText(text);

    let fields: ShipmentFields = parsed.fields;
    let usedAI = false;

    // AI je isključen po defaultu: parser pokriva skoro sve, a ovako pošiljke
    // ne troše kvotu tokom cijelog dana rada. Uključi sa SHIPMENT_AI=on.
    const aiEnabled = (process.env.SHIPMENT_AI ?? 'off').toLowerCase() === 'on';
    const needsAI = parsed.missing.includes('name') || parsed.missing.includes('street');
    if (aiEnabled && needsAI && isAIAvailable()) {
      try {
        const result = await chatJson<Partial<ShipmentFields>>({
          messages: [
            {
              role: 'system',
              content:
                'Iz teksta kupca izvuci podatke za pošiljku. Vrati SAMO JSON sa ključevima: ' +
                'name (ime i prezime), phone (broj telefona), street (ulica i broj), city (grad), postalCode (5 cifara, samo ako je naveden). ' +
                'Nedostajuće polje ostavi prazno. Ne izmišljaj podatke. Grad i ulicu piši bez padeža.',
            },
            { role: 'user', content: text },
          ],
          maxTokens: 160,
        });
        const aiFields = mergeShipmentAI(fields, result.data);
        usedAI = JSON.stringify(aiFields) !== JSON.stringify(fields);
        fields = aiFields;
      } catch {
        // AI nije dostupan — ostaje ono što je parser našao.
      }
    }

    const missing = (['name', 'phone', 'street', 'city', 'postalCode'] as (keyof ShipmentFields)[]).filter(
      (key) => !fields[key],
    );

    // Provjera da ulica pripada tom gradu — OSM, bez AI i bez tokena.
    // Ako prva podjela ne prođe, probaju se varijante (ime ↔ ulica) i uzima
    // ona ulica koja stvarno postoji u tom gradu.
    let streetCheck: 'yes' | 'no' | 'unknown' = 'unknown';
    let variantUsed: { name: string; street: string } | null = null;
    if (fields.city) {
      const candidates = (parsed.variants.length ? parsed.variants : [{ name: fields.name, street: fields.street }])
        .filter((variant) => variant.street)
        // Duže (potpunije) ulice prve: „Braće Kršo 15" prije „Kršo 15".
        .sort((a, b) => b.street.split(/\s+/).length - a.street.split(/\s+/).length);
      let attempts = 0;
      for (const variant of candidates) {
        if (attempts >= 3) break;
        attempts += 1;
        const check = await verifyStreetInCity(variant.street, fields.city);
        if (check === 'yes') {
          streetCheck = 'yes';
          variantUsed = variant;
          break;
        }
        if (check === 'unknown' && streetCheck === 'unknown') streetCheck = 'unknown';
        else if (check === 'no' && streetCheck === 'unknown') streetCheck = 'no';
      }
      if (variantUsed && variantUsed.street !== fields.street) {
        fields = { ...fields, street: variantUsed.street, name: variantUsed.name || fields.name };
      }
    }

    return ok({
      fields,
      missing: (['name', 'phone', 'street', 'city', 'postalCode'] as (keyof ShipmentFields)[]).filter(
        (key) => !fields[key],
      ),
      usedAI,
      streetCheck,
      postalCandidates: parsed.postalCandidates,
    });
  } catch (err) {
    return jsonError(err);
  }
}
