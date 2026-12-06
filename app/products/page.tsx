'use client';

import * as React from 'react';
import { ArrowDownWideNarrow, Check, ChevronDown, Filter, ImageOff, Package, PackageX, RefreshCw, Search, Truck, X } from 'lucide-react';
import { apiFetch } from '@/lib/client/api';
import type { Product } from '@/lib/domain/types';
import { Badge, Button, EmptyState, Input, Spinner } from '@/components/ui/primitives';
import { ProductDetailDialog } from '@/components/products/product-detail-dialog';
import { SearchSelect } from '@/components/ui/search-select';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/toast';
import { formatMoney } from '@/lib/domain/money';

const PAGE_SIZE = 36;

type DeliveryInfo = {
  billableWeightKg: number;
  upToKg: number;
  amount: number;
  currency: string;
  usedFallback: boolean;
};

type ProductRow = Product & {
  weightKg?: number | null;
  delivery?: DeliveryInfo | null;
  views?: number;
};

const SORTS: { value: string; label: string }[] = [
  { value: 'views', label: 'Najčešće otvarano' },
  { value: 'price_asc', label: 'Cijena: rastuće' },
  { value: 'price_desc', label: 'Cijena: opadajuće' },
  { value: 'name', label: 'Naziv (A–Ž)' },
  { value: 'weight', label: 'Težina: lakše prvo' },
  { value: 'stock', label: 'Na stanju prvo' },
];

const THENS: { value: string; label: string }[] = [
  { value: '', label: 'bez drugog kriterija' },
  { value: 'price_asc', label: 'cijena rastuće' },
  { value: 'price_desc', label: 'cijena opadajuće' },
  { value: 'name', label: 'naziv' },
  { value: 'weight', label: 'težina' },
];

const stockOf = (product: Product) => {
  const status = product.availability?.status;
  if (status === 'in_stock') return { label: 'Na stanju', tone: 'green' as const };
  if (status === 'out_of_stock') return { label: 'Nema', tone: 'red' as const };
  return { label: 'Nije potvrđeno', tone: 'amber' as const };
};

export default function ProductsPage() {
  const { toast } = useToast();
  const router = useRouter();
  const [query, setQuery] = React.useState(() =>
    typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('q') ?? ''),
  );
  const [debounced, setDebounced] = React.useState('');
  const [category, setCategory] = React.useState('');
  const [sort, setSort] = React.useState('views');
  const [then, setThen] = React.useState('');
  const [inStockOnly, setInStockOnly] = React.useState(false);
  const [minPrice, setMinPrice] = React.useState('');
  const [maxPrice, setMaxPrice] = React.useState('');

  const [items, setItems] = React.useState<ProductRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [hasMore, setHasMore] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [categories, setCategories] = React.useState<{ name: string; count: number }[]>([]);
  const [reloadKey, setReloadKey] = React.useState(0);

  const sentinel = React.useRef<HTMLDivElement | null>(null);
  /** Sprječava dvostruko učitavanje iste stranice. */
  const loadingRef = React.useRef(false);

  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  React.useEffect(() => {
    void (async () => {
      try {
        const data = await apiFetch<{ categories: { name: string; count: number }[] }>('/api/products/facets');
        setCategories(data.categories ?? []);
      } catch {
        setCategories([]);
      }
    })();
  }, []);

  const buildUrl = React.useCallback(
    (offset: number) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset), sort });
      if (debounced) params.set('q', debounced);
      if (category) params.set('category', category);
      if (then) params.set('then', then);
      if (inStockOnly) params.set('inStock', '1');
      const from = minPrice.replace(',', '.').trim();
      const to = maxPrice.replace(',', '.').trim();
      if (from && Number(from) > 0) params.set('minPrice', from);
      if (to && Number(to) > 0) params.set('maxPrice', to);
      return `/api/products?${params.toString()}`;
    },
    [debounced, category, then, inStockOnly, sort, minPrice, maxPrice],
  );

  // Prva stranica (i svaka promjena filtera) — uvijek od nule.
  React.useEffect(() => {
    let cancelled = false;
    loadingRef.current = true;
    setLoading(true);
    apiFetch<{ products: ProductRow[]; total: number; hasMore: boolean }>(buildUrl(0))
      .then((data) => {
        if (cancelled) return;
        setItems(data.products ?? []);
        setTotal(data.total ?? 0);
        setHasMore(Boolean(data.hasMore));
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        loadingRef.current = false;
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [buildUrl, reloadKey]);

  // Beskonačno učitavanje: kad se stigne do dna, dodaje se još proizvoda.
  React.useEffect(() => {
    const node = sentinel.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting || loadingRef.current || !hasMore) return;
        loadingRef.current = true;
        setLoadingMore(true);
        apiFetch<{ products: ProductRow[]; hasMore: boolean; total: number }>(buildUrl(items.length))
          .then((data) => {
            setItems((prev) => {
              const seen = new Set(prev.map((item) => item.id));
              return [...prev, ...(data.products ?? []).filter((item) => !seen.has(item.id))];
            });
            setHasMore(Boolean(data.hasMore));
            setTotal(data.total ?? 0);
          })
          .catch(() => setHasMore(false))
          .finally(() => {
            loadingRef.current = false;
            setLoadingMore(false);
          });
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [buildUrl, hasMore, items.length]);

  const openProduct = React.useCallback((id: string) => {
    setSelectedId(id);
    // Otvaranje se broji — po tome radi podrazumijevani redoslijed.
    void apiFetch(`/api/products/${id}/view`, { method: 'POST' }).catch(() => {});
  }, []);

  const priceFilter = minPrice.trim() || maxPrice.trim();
  const priceLabel = priceFilter
    ? `${minPrice.trim() ? `od ${minPrice.trim()}` : ''}${minPrice.trim() && maxPrice.trim() ? ' ' : ''}${
        maxPrice.trim() ? `do ${maxPrice.trim()}` : ''
      } KM`
    : '';
  const activeFilters = [debounced, category, inStockOnly ? 'samo na stanju' : '', priceLabel].filter(Boolean).length;

  return (
    <div className="mx-auto w-full max-w-[1600px] px-3 py-4 sm:px-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Proizvodi</h1>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            Katalog sa sajta GIGA.ba — {total.toLocaleString('bs-BA')} proizvoda. Artikli koji postoje samo u
            GigaHubu (nisu objavljeni na sajtu) nisu u ovom prikazu.
          </p>
        </div>
        {activeFilters ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery('');
              setCategory('');
              setInStockOnly(false);
              setMinPrice('');
              setMaxPrice('');
            }}
          >
            <X className="h-3.5 w-3.5" /> Očisti filtere ({activeFilters})
          </Button>
        ) : null}
      </div>

      {/* --- traka: pretraga + filteri + sortiranje (kombinovanje kriterija) --- */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Traži po nazivu, SKU ili kategoriji…"
            className="pl-8"
            aria-label="Pretraga proizvoda"
          />
          {query ? (
            <button
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted"
              aria-label="Očisti pretragu"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        <SearchSelect
          value={category}
          onChange={setCategory}
          placeholder="Sve kategorije"
          searchPlaceholder="Traži kategoriju (npr. komod)…"
          icon={<Package className="h-3.5 w-3.5" />}
          options={[
            { value: '', label: 'Sve kategorije', hint: String(total) },
            ...categories.map((entry) => ({ value: entry.name, label: entry.name, hint: String(entry.count) })),
          ]}
          className="w-[190px] shrink-0"
        />

        <SearchSelect
          value={sort}
          onChange={setSort}
          searchPlaceholder="Traži način sortiranja…"
          icon={<ArrowDownWideNarrow className="h-3.5 w-3.5" />}
          options={SORTS}
          className="w-[180px] shrink-0"
        />

        <SearchSelect
          value={then}
          onChange={setThen}
          searchPlaceholder="Traži drugi kriterij…"
          icon={<Filter className="h-3.5 w-3.5" />}
          options={THENS.map((option) => ({ value: option.value, label: option.label || 'bez drugog kriterija' }))}
          className="w-[172px] shrink-0"
        />

        <div className="flex h-9 shrink-0 items-center gap-1 rounded-lg border bg-background pl-2 pr-1.5">
          <span className="text-[11px] font-medium text-muted-foreground">Cijena</span>
          <input
            inputMode="decimal"
            value={minPrice}
            onChange={(event) => setMinPrice(event.target.value)}
            placeholder="od"
            aria-label="Cijena od (KM)"
            className="w-[52px] rounded border-0 bg-transparent px-1 py-0.5 text-[12px] tabular-nums outline-none placeholder:text-muted-foreground/70 focus:bg-muted/50"
          />
          <span className="text-[10.5px] text-muted-foreground">–</span>
          <input
            inputMode="decimal"
            value={maxPrice}
            onChange={(event) => setMaxPrice(event.target.value)}
            placeholder="do"
            aria-label="Cijena do (KM)"
            className="w-[52px] rounded border-0 bg-transparent px-1 py-0.5 text-[12px] tabular-nums outline-none placeholder:text-muted-foreground/70 focus:bg-muted/50"
          />
          <span className="text-[10.5px] text-muted-foreground">KM</span>
          {priceFilter ? (
            <button
              onClick={() => {
                setMinPrice('');
                setMaxPrice('');
              }}
              className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="Očisti cijenu"
            >
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>

        <button
          onClick={() => setInStockOnly((value) => !value)}
          className={
            'inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] transition-colors ' +
            (inStockOnly ? 'border-primary/50 bg-primary/10 font-medium' : 'bg-background hover:bg-muted/60')
          }
          aria-pressed={inStockOnly}
        >
          {inStockOnly ? <Check className="h-3.5 w-3.5" /> : <Package className="h-3.5 w-3.5" />} Samo na stanju
        </button>

        <Button variant="ghost" size="icon" aria-label="Osvježi" onClick={() => setReloadKey((value) => value + 1)}>
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
      </div>

      {debounced || category || priceLabel ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {debounced ? <Badge tone="blue">„{debounced}"</Badge> : null}
          {category ? <Badge tone="neutral">{category}</Badge> : null}
          {priceLabel ? <Badge tone="neutral">{priceLabel}</Badge> : null}
          {loading ? (
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <Spinner className="h-3 w-3" /> tražim…
            </span>
          ) : null}
        </div>
      ) : null}

      {/* --- grid: više proizvoda, veće slike --- */}
      <div className="mt-3">
        {error ? (
          <div className="rounded-xl border px-4 py-10 text-center text-[13px] text-danger">{error}</div>
        ) : loading && !items.length ? (
          <div className="flex items-center justify-center py-20">
            <Spinner className="h-5 w-5" />
          </div>
        ) : !items.length ? (
          <EmptyState
            icon={<Package className="h-5 w-5" />}
            title="Nema rezultata"
            description="Probaj drugi naziv, kategoriju ili isključi filter „samo na stanju”."
          />
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {items.map((product) => {
              const stock = stockOf(product);
              const totalPrice =
                typeof product.price === 'number' && product.delivery
                  ? product.price + product.delivery.amount
                  : null;
              return (
                <li key={product.id}>
                  <button
                    onClick={() => openProduct(product.id)}
                    className="group flex h-full w-full flex-col overflow-hidden rounded-xl border bg-background text-left transition-colors hover:border-primary/40 hover:shadow-sm"
                  >
                    <span className="relative grid h-[150px] w-full place-items-center overflow-hidden bg-surface">
                      {product.images?.[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={product.images[0]}
                          alt=""
                          className="max-h-full max-w-full object-contain p-1"
                          loading="lazy"
                        />
                      ) : (
                        <ImageOff className="h-5 w-5 text-muted-foreground" />
                      )}
                      <span className="absolute left-1.5 top-1.5">
                        <Badge tone={stock.tone}>
                          {stock.tone === 'green' ? <Check className="h-3 w-3" /> : <PackageX className="h-3 w-3" />}
                          {stock.label}
                        </Badge>
                      </span>
                      {(product as ProductRow).delivery ? null : (
                        <span className="absolute right-1.5 top-1.5">
                          <Badge tone="amber" title="Težina nije unesena — koristi se podrazumijevana">
                            bez tež.
                          </Badge>
                        </span>
                      )}
                      <span
                        role="button"
                        tabIndex={0}
                        title="Nova pošiljka"
                        aria-label={`Nova pošiljka za ${product.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          router.push(`/posiljke?nova=1&proizvod=${encodeURIComponent(product.name)}`);
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter' && event.key !== ' ') return;
                          event.preventDefault();
                          event.stopPropagation();
                          router.push(`/posiljke?nova=1&proizvod=${encodeURIComponent(product.name)}`);
                        }}
                        className="absolute bottom-1.5 right-1.5 grid h-7 w-7 place-items-center rounded-lg border border-amber-400 bg-amber-400 text-blue-900 opacity-0 shadow-sm transition-opacity hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Truck className="h-3.5 w-3.5" />
                      </span>
                    </span>

                    <span className="flex min-h-0 flex-1 flex-col gap-0.5 p-2">
                      <span className="line-clamp-2 text-[12px] font-medium leading-[1.25]">{product.name}</span>
                      <span className="mt-auto block text-[13px] font-semibold tabular-nums">
                        {formatMoney(product.price)}
                        {(product as ProductRow).delivery ? (
                          <span className="ml-1 text-[10.5px] font-normal text-muted-foreground">
                            + dov. {formatMoney((product as ProductRow).delivery!.amount)}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex items-center justify-between text-[10px] text-muted-foreground">
                        <span className="tabular-nums">
                          {(product as ProductRow).weightKg
                            ? `${(product as ProductRow).weightKg} kg`
                            : (product as ProductRow).delivery
                              ? `≈${(product as ProductRow).delivery!.billableWeightKg} kg`
                              : '—'}
                        </span>
                        <span className="truncate font-mono">{product.sku ?? '—'}</span>
                      </span>
                      {totalPrice !== null ? (
                        <span className="block text-[10px] text-muted-foreground tabular-nums">
                          ukupno {formatMoney(totalPrice)}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* senzor za beskonačno učitavanje */}
      <div ref={sentinel} className="h-10" />
      {loadingMore ? (
        <div className="flex items-center justify-center py-3 text-[11.5px] text-muted-foreground">
          <Spinner className="mr-1.5 h-3.5 w-3.5" /> učitavam još…
        </div>
      ) : null}
      {!hasMore && items.length ? (
        <p className="py-3 text-center text-[11px] text-muted-foreground">
          To je sve — {items.length.toLocaleString('bs-BA')} prikazanih.
        </p>
      ) : null}

      <ProductDetailDialog
        productId={selectedId}
        onClose={() => setSelectedId(null)}
        onSaved={() => setReloadKey((value) => value + 1)}
        onOpenProduct={(id) => openProduct(id)}
      />
    </div>
  );
}
