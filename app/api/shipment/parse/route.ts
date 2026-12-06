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
    const streetCheck =
      fields.street && fields.city ? await verifyStreetInCity(fields.street, fields.city) : 'unknown';

    return ok({ fields, missing, usedAI, streetCheck, postalCandidates: parsed.postalCandidates });
  } catch (err) {
    return jsonError(err);
  }
}
