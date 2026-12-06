'use client';

import * as React from 'react';
import { ArrowDownWideNarrow, Calculator, Check, Eye, ChevronDown, Filter, ImageOff, Package, PackageX, RefreshCw, Search, Truck, X } from 'lucide-react';
import { apiFetch } from '@/lib/client/api';
import type { CalculatorConfig, Product } from '@/lib/domain/types';
import { Badge, Button, EmptyState, Input, Spinner } from '@/components/ui/primitives';
import { ProductDetailDialog } from '@/components/products/product-detail-dialog';
import { AddToQuoteDialog } from '@/components/products/add-to-quote-dialog';
import { QuoteDock } from '@/components/products/quote-dock';
import { loadQuote, saveQuote, type QuoteItem } from '@/lib/client/quoteSelection';
import { SearchSelect } from '@/components/ui/search-select';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/toast';
import { formatMoney } from '@/lib/domain/money';
import { cn } from '@/lib/utils';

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
  const quantity = product.availability?.quantity;
  const kom = typeof quantity === 'number' && quantity > 0 ? ` · ${quantity} kom` : '';
  if (status === 'in_stock') return { label: `Na stanju${kom}`, tone: 'green' as const };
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

  // ——— Obračun: više proizvoda, svaki sa svojom količinom i popustom ———
  const [quote, setQuote] = React.useState<QuoteItem[]>(() => loadQuote());
  const [quoteProduct, setQuoteProduct] = React.useState<ProductRow | null>(null);
  // Pragovi popusta dolaze iz Postavki (kalkulator → pravila količine).
  const [discountRules, setDiscountRules] = React.useState<{ minQuantity: number; percent: number }[]>([]);
  const [calculator, setCalculator] = React.useState<CalculatorConfig | null>(null);
  React.useEffect(() => {
    apiFetch<{ settings: { calculator: CalculatorConfig } }>('/api/settings')
      .then((data) => {
        setCalculator(data.settings?.calculator ?? null);
        const rules = (data.settings?.calculator?.discountRules ?? [])
          .filter((rule) => rule.enabled && rule.type === 'quantity' && (rule.percent ?? 0) > 0)
          .map((rule) => ({ minQuantity: rule.minQuantity ?? 2, percent: rule.percent ?? 0 }));
        setDiscountRules(rules);
      })
      .catch(() => setDiscountRules([]));
  }, []);

  React.useEffect(() => {
    saveQuote(quote);
  }, [quote]);

  const addToQuote = React.useCallback((item: QuoteItem) => {
    setQuote((prev) => {
      const rest = prev.filter((entry) => entry.productId !== item.productId);
      return [...rest, item];
    });
  }, []);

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
          <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7 2xl:grid-cols-8">
            {items.map((product) => {
              const stock = stockOf(product);
              const selected = quote.some((item) => item.productId === product.id);
              const totalPrice =
                typeof product.price === 'number' && product.delivery
                  ? product.price + product.delivery.amount
                  : null;
              return (
                <li key={product.id} className="h-full">
                  <div className="group flex h-full w-full flex-col overflow-hidden rounded-xl border bg-background transition-colors hover:border-primary/40 hover:shadow-sm">
                  <button
                    onClick={() => openProduct(product.id)}
                    className="flex min-h-0 flex-1 flex-col text-left"
                    title="Otvori detalje proizvoda"
                  >
                    <span className="relative grid aspect-square w-full place-items-center overflow-hidden bg-surface">
                      {product.images?.[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={product.images[0]}
                          alt=""
                          className="absolute inset-0 h-full w-full object-contain p-1"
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
                    </span>

                    <span className="flex min-h-0 flex-1 flex-col gap-0.5 p-1.5">
                      <span className="line-clamp-2 text-[11px] font-medium leading-[1.2]">{product.name}</span>
                      <span className="mt-auto block text-[12px] font-semibold tabular-nums">
                        {formatMoney(product.price)}
                        {(product as ProductRow).delivery ? (
                          <span className="ml-1 text-[10px] font-normal text-muted-foreground">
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
                  <div className="flex gap-1 px-1.5 pb-1.5">
                    <button
                      type="button"
                      onClick={() => setQuoteProduct(product)}
                      className={cn(
                        'flex h-6 flex-1 items-center justify-center gap-1 rounded-md border text-[10px] font-medium transition-colors',
                        selected
                          ? 'border-[hsl(var(--success)/0.5)] bg-[hsl(var(--success)/0.12)] text-[hsl(var(--success))]'
                          : 'border-border bg-muted/40 hover:border-primary/50 hover:bg-primary/10 hover:text-foreground',
                      )}
                      title="Dodaj u obračun (količina i popust)"
                    >
                      <Calculator className="h-3 w-3" />
                      {selected ? 'U obračunu' : 'U obračun'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openProduct(product.id)}
                      className="flex h-6 flex-1 items-center justify-center gap-1 rounded-md border border-border bg-background text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
                      title="Otvori detalje, opis i specifikacije"
                    >
                      <Eye className="h-3 w-3" /> Detalji
                    </button>
                  </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* senzor za beskonačno učitavanje; donji razmak čuva zadnji red od obrачun-doka */}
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

      <AddToQuoteDialog
        product={
          quoteProduct && typeof quoteProduct.price === 'number'
            ? {
                productId: quoteProduct.id,
                name: quoteProduct.name,
                sku: quoteProduct.sku ?? null,
                unitPrice: quoteProduct.price,
                currency: quoteProduct.currency,
                weightKg: (quoteProduct as ProductRow).weightKg ?? null,
                imageUrl: quoteProduct.images?.[0] ?? null,
              }
            : null
        }
        existing={quote.find((item) => item.productId === quoteProduct?.id) ?? null}
        rules={discountRules}
        onClose={() => setQuoteProduct(null)}
        onSave={addToQuote}
      />

      <QuoteDock
        items={quote}
        calculator={calculator}
        onOpenProduct={(productId) => openProduct(productId)}
        onRemove={(productId) => setQuote((prev) => prev.filter((item) => item.productId !== productId))}
        onEdit={(item) => {
          const found = items.find((row) => row.id === item.productId);
          if (found) setQuoteProduct(found);
        }}
        onClear={() => setQuote([])}
      />
    </div>
  );
}
