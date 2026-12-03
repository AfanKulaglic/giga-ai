import { requireAuth } from '@/lib/api/auth';
import { jsonError, ok } from '@/lib/api/errors';
import { getStore } from '@/lib/store';

export const dynamic = 'force-dynamic';

let cache: { at: number; categories: { name: string; count: number }[] } | null = null;
const TTL_MS = 10 * 60_000;

/**
 * Kategorije za filter u tabu Proizvodi, sa brojem artikala. Jedan prolaz kroz
 * katalog, pa 10 minuta iz keša — da otvaranje taba bude trenutno.
 */
export async function GET(req: Request) {
  try {
    await requireAuth(req);
    if (cache && Date.now() - cache.at < TTL_MS) return ok({ categories: cache.categories });

    const store = getStore();
    const products = await store.listProducts(5000);
    const counts = new Map<string, number>();
    for (const product of products) {
      const name = (product.category ?? '').trim();
      if (!name) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const categories = [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'bs'));
    cache = { at: Date.now(), categories };
    return ok({ categories });
  } catch (err) {
    return jsonError(err);
  }
}
