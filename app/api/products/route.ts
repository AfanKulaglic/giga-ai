import { requireAuth } from '@/lib/api/auth';
import { jsonError, ok } from '@/lib/api/errors';
import { getStore } from '@/lib/store';
import { deliveryForWeight } from '@/lib/domain/weightDelivery';
import { normalizeText, searchProductCatalog } from '@/lib/domain/productSearch';
import type { Product, ProductAdditionalData } from '@/lib/domain/types';

export const dynamic = 'force-dynamic';

type SortKey = 'views' | 'price_asc' | 'price_desc' | 'name' | 'weight' | 'stock';

interface Row {
  product: Product;
  additional: ProductAdditionalData | null;
  views: number;
  weightKg: number | null;
  price: number | null;
  inStock: boolean;
  /** Koliko dobro naziv odgovara upitu (samo kod pretrage). */
  relevance: number;
}

function compare(a: Row, b: Row, key: SortKey): number {
  switch (key) {
    case 'price_asc':
      return (a.price ?? Number.MAX_SAFE_INTEGER) - (b.price ?? Number.MAX_SAFE_INTEGER);
    case 'price_desc':
      return (b.price ?? -1) - (a.price ?? -1);
    case 'weight':
      return (a.weightKg ?? Number.MAX_SAFE_INTEGER) - (b.weightKg ?? Number.MAX_SAFE_INTEGER);
    case 'stock':
      return Number(b.inStock) - Number(a.inStock);
    case 'views':
      return b.views - a.views;
    case 'name':
    default:
      return (a.product.name ?? '').localeCompare(b.product.name ?? '', 'bs');
  }
}

/** Sortirana lista se pamti 60 s — listanje i "još" su tada trenutni. */
const resultCache = new Map<string, { at: number; rows: Row[] }>();
const RESULT_TTL_MS = 60_000;

export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    const url = new URL(req.url);
    const q = (url.searchParams.get('q') ?? '').trim();
    const category = (url.searchParams.get('category') ?? '').trim();
    const inStockOnly = url.searchParams.get('inStock') === '1';
    const minPriceRaw = Number(url.searchParams.get('minPrice') ?? '');
    const maxPriceRaw = Number(url.searchParams.get('maxPrice') ?? '');
    const minPrice = Number.isFinite(minPriceRaw) && minPriceRaw > 0 ? minPriceRaw : null;
    const maxPrice = Number.isFinite(maxPriceRaw) && maxPriceRaw > 0 ? maxPriceRaw : null;
    const limit = Math.min(60, Math.max(1, Number(url.searchParams.get('limit') ?? '24')));
    const offset = Math.max(0, Number(url.searchParams.get('offset') ?? '0'));
    const primary = (url.searchParams.get('sort') ?? 'views') as SortKey;
    const secondParam = url.searchParams.get('then') ?? '';
    const second = (['price_asc', 'price_desc', 'name', 'weight'].includes(secondParam)
      ? secondParam
      : null) as SortKey | null;

    const cacheKey = [
      q,
      category,
      inStockOnly ? '1' : '0',
      primary,
      second ?? '',
      minPrice === null ? '' : String(minPrice),
      maxPrice === null ? '' : String(maxPrice),
    ].join('|');
    const cached = resultCache.get(cacheKey);
    const store = getStore();
    // Dostava se računa odmah, da se uz cijenu vidi i njen iznos (R34).
    const settings = await store.getSettings(auth.userId);
    const calculator = settings.calculator;
    if (cached && Date.now() - cached.at < RESULT_TTL_MS) {
      const page = cached.rows.slice(offset, offset + limit);
      return ok({
        products: page.map((row) => ({
          ...row.product,
          additionalFields: row.additional?.fields ?? [],
          weightKg: row.weightKg,
          dimensionsCm: row.additional?.dimensionsCm ?? null,
          delivery: deliveryForWeight(row.weightKg, calculator),
          views: row.views,
        })),
        total: cached.rows.length,
        offset,
        limit,
        hasMore: offset + page.length < cached.rows.length,
      });
    }

    const [views, additionalMap] = await Promise.all([store.getProductViews(), store.additionalSnapshot()]);

    // Osnova: ili pretraga ili cijeli katalog.
    const queryTokens = normalizeText(q)
      .split(/\s+/)
      .filter((token) => token.length >= 4);
    const relevanceById = new Map<string, number>();
    let base: Product[];
    if (q) {
      const catalogue = await store.listProducts(5000);
      const hits = searchProductCatalog(catalogue, q, 3000);
      const haystack = (product: Product) =>
        normalizeText(
          [product.name, product.brand ?? '', product.category ?? '', product.sku ?? ''].filter(Boolean).join(' '),
        );
      const filtered = hits.filter((hit) => {
        // Sve riječi upita moraju biti u proizvodu: "pulsar komoda" ne smije
        // vraćati AURA komode.
        if (queryTokens.length < 2) return true;
        const text = haystack(hit.product);
        return queryTokens.every((token) => text.includes(token));
      });
      for (const hit of filtered) relevanceById.set(hit.product.id, hit.score);
      const matched = new Map<string, Product>(filtered.map((hit) => [hit.product.id, hit.product]));

      // Pretraga po šifri: SKU, šifra u kasi, P/N, barkod i sva interna polja.
      // Upit mora imati brojku i biti bez razmaka ("59277", "00167003").
      const needle = normalizeText(q).replace(/\s+/g, '');
      if (needle.length >= 3 && /\d/.test(needle)) {
        for (const product of catalogue) {
          const additional = additionalMap[product.id] as
            | (ProductAdditionalData & { gigahub?: { fiscalCode?: string | null } })
            | undefined;
          const fields = additional?.fields ?? [];
          const codes = [
            product.sku ?? '',
            additional?.gigahub?.fiscalCode ?? '',
            ...fields.map((field) => String(field?.value ?? '')),
          ];
          const hitByCode = codes.some((code) => normalizeText(code).replace(/\s+/g, '').includes(needle));
          if (!hitByCode) continue;
          matched.set(product.id, product);
          relevanceById.set(product.id, Math.max(relevanceById.get(product.id) ?? 0, 5000));
        }
      }

      base = [...matched.values()];
    } else {
      base = await store.listProducts(5000);
    }

    const rows: Row[] = [];
    for (const product of base) {
      const additional = additionalMap[product.id] ?? null;
      if (category && (product.category ?? '') !== category) continue;
      const inStock = product.availability?.status === 'in_stock';
      if (inStockOnly && !inStock) continue;
      // Raspon cijene: "od" i "do"; ako je upisan samo jedan, drugi je otvoren.
      const price = typeof product.price === 'number' ? product.price : null;
      if (minPrice !== null && (price === null || price < minPrice)) continue;
      if (maxPrice !== null && (price === null || price > maxPrice)) continue;
      rows.push({
        product,
        additional,
        views: views[product.id] ?? 0,
        weightKg: typeof additional?.weightKg === 'number' && additional.weightKg > 0 ? additional.weightKg : null,
        price: typeof product.price === 'number' ? product.price : null,
        inStock,
        relevance: relevanceById.get(product.id) ?? 0,
      });
    }

    rows.sort((a, b) => {
      if (q) {
        const byRelevance = b.relevance - a.relevance;
        if (byRelevance !== 0) return byRelevance;
      }
      return compare(a, b, primary) || (second ? compare(a, b, second) : 0) || compare(a, b, 'name');
    });

    resultCache.set(cacheKey, { at: Date.now(), rows });
    if (resultCache.size > 40) {
      const oldest = [...resultCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) resultCache.delete(oldest[0]);
    }

    const total = rows.length;
    const page = rows.slice(offset, offset + limit);

    return ok({
      products: page.map((row) => ({
        ...row.product,
        additionalFields: row.additional?.fields ?? [],
        weightKg: row.weightKg,
        dimensionsCm: row.additional?.dimensionsCm ?? null,
        delivery: deliveryForWeight(row.weightKg, calculator),
        views: row.views,
      })),
      total,
      offset,
      limit,
      hasMore: offset + page.length < total,
    });
  } catch (err) {
    return jsonError(err);
  }
}
