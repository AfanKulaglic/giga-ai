'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Boxes,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageOff,
  Lock,
  Package,
  PackageX,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/client/api';
import type { AdditionalProductField, Product, ProductAdditionalData } from '@/lib/domain/types';
import { Badge, Button, EmptyState, Field, Input, Spinner, Textarea } from '@/components/ui/primitives';
import { ProductDetailDialog } from '@/components/products/product-detail-dialog';
import { useToast } from '@/components/ui/toast';
import { formatMoney } from '@/lib/domain/money';
import { formatDate, relativeTime } from '@/lib/utils';

const PAGE_SIZE = 24;

/** "12,5" i "12.5" daju isti broj; prazno polje je null. */
function parseDecimal(raw: string): number | null {
  const cleaned = raw.replace(',', '.').trim();
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

type Row = AdditionalProductField & { tempId: string };

/** Lista proizvoda dolazi sa težinom i dimenzijama, da se odmah vidi šta nedostaje. */
type DeliveryInfo = {
  billableWeightKg: number;
  upToKg: number;
  amount: number;
  currency: string;
  usedFallback: boolean;
};

type ProductRow = Product & {
  weightKg?: number | null;
  dimensionsCm?: { lengthCm: number | null; widthCm: number | null; heightCm: number | null } | null;
  delivery?: DeliveryInfo | null;
  gigahubOnly?: boolean;
};

const hasWeightValue = (value: number | null | undefined): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const hasDimensionsValue = (
  dims: { lengthCm: number | null; widthCm: number | null; heightCm: number | null } | null | undefined,
): boolean => Boolean(dims && [dims.lengthCm, dims.widthCm, dims.heightCm].some((v) => typeof v === 'number' && v > 0));

function dimensionsLabel(
  dims: { lengthCm: number | null; widthCm: number | null; heightCm: number | null } | null | undefined,
): string {
  if (!dims) return '';
  const parts = [dims.lengthCm, dims.widthCm, dims.heightCm].filter((v): v is number => typeof v === 'number' && v > 0);
  return parts.length ? `${parts.join(' × ')} cm` : '';
}

const newRow = (): Row => ({
  tempId: Math.random().toString(36).slice(2),
  fieldName: '',
  value: '',
  unit: null,
  note: null,
  addedAt: new Date().toISOString(),
  addedBy: 'local',
});

function stockLabel(product: Product) {
  const status = product.availability?.status;
  if (status === 'in_stock') return { label: 'Na stanju', tone: 'green' as const };
  if (status === 'out_of_stock') return { label: 'Nema na stanju', tone: 'red' as const };
  if (status === 'unknown' || status === 'not_verified') return { label: 'Nije potvrđeno', tone: 'amber' as const };
  return { label: 'Nije potvrđeno', tone: 'amber' as const };
}

export default function ProductsPage() {
  const { toast } = useToast();
  const [query, setQuery] = React.useState(() =>
    typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('q') ?? ''),
  );
  const [debounced, setDebounced] = React.useState('');
  const [products, setProducts] = React.useState<Product[] | null>(null);
  const [total, setTotal] = React.useState(0);
  const [offset, setOffset] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  /** Poslije cuvanja u modalu lista se osvjezi (tezina/dostava se promijene). */
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  React.useEffect(() => {
    setOffset(0);
  }, [debounced]);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (debounced) params.set('q', debounced);
    apiFetch<{ products: Product[]; total: number }>(`/api/products?${params.toString()}`)
      .then((data) => {
        if (cancelled) return;
        setProducts(data.products);
        setTotal(data.total);
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debounced, offset, reloadKey]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.floor(offset / PAGE_SIZE) + 1;

  return (
    <div className="mx-auto w-full max-w-[1400px] px-3 py-5 sm:px-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Proizvodi</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Katalog GIGA.ba — detalji, specifikacije i tvoji dodaci koji nisu na sajtu.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="neutral">
            <Boxes className="h-3 w-3" /> {total} proizvoda
          </Badge>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Traži po nazivu, SKU ili kategoriji…"
            className="pl-9"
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
        {debounced ? <Badge tone="blue">Rezultati za „{debounced}"</Badge> : null}
        {loading && products?.length ? (
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <Spinner className="h-3 w-3" /> tražim…
          </span>
        ) : null}
      </div>

      <div className={'mt-4 overflow-hidden rounded-xl border bg-background transition-opacity' + (loading && products?.length ? ' opacity-60' : '')}>
        {loading && !products?.length ? (
          <div className="flex items-center justify-center py-16">
            <Spinner className="h-5 w-5" />
          </div>
        ) : error ? (
          <div className="px-4 py-10 text-center text-[13px] text-danger">{error}</div>
        ) : !products?.length ? (
          <EmptyState
            icon={<Package className="h-5 w-5" />}
            title={debounced ? 'Nema rezultata' : 'Katalog je prazan'}
            description={
              debounced
                ? 'Probaj drugi naziv ili SKU. Katalog se puni komandom npm run scraper:sync.'
                : 'Pokreni npm run scraper:sync da uvezeš proizvode sa giga.ba.'
            }
          />
        ) : (
          <ul className="divide-y">
            {products.map((product) => {
              const stock = stockLabel(product);
              return (
                <li key={product.id}>
                  <button
                    onClick={() => setSelectedId(product.id)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/60"
                  >
                    <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-lg border bg-surface">
                      {product.images?.[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={product.images[0]} alt="" className="h-full w-full object-cover" loading="lazy" />
                      ) : (
                        <ImageOff className="h-4 w-4 text-muted-foreground" />
                      )}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[13.5px] font-medium">{product.name}</span>
                        {product.discountPercent ? (
                          <Badge tone="amber">-{Math.round(product.discountPercent)}%</Badge>
                        ) : null}
                        {hasWeightValue((product as ProductRow).weightKg) ? null : (
                          <Badge tone="red" className="shrink-0" title="Dostava se ne može izračunati bez težine">
                            bez težine
                          </Badge>
                        )}
                        {hasDimensionsValue((product as ProductRow).dimensionsCm) ? null : (
                          <Badge tone="red" className="shrink-0" title="Dimenzije nisu unesene u sistem">
                            bez dimenzija
                          </Badge>
                        )}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted-foreground">
                        {product.sku ? <span className="font-mono">{product.sku}</span> : <span>bez SKU</span>}
                        {hasWeightValue((product as ProductRow).weightKg) ? (
                          <span>· {(product as ProductRow).weightKg} kg</span>
                        ) : (product as ProductRow).delivery ? (
                          <span>· težina nije unesena (računa se {(product as ProductRow).delivery!.billableWeightKg} kg)</span>
                        ) : null}
                        {product.brand ? <span>· {product.brand}</span> : null}
                        {product.category ? <span>· {product.category}</span> : null}
                      </span>
                    </span>

                    <span className="hidden shrink-0 text-right sm:block">
                      <span className="block text-[13px] font-semibold tabular-nums">
                        {formatMoney(product.price)}
                      </span>
                      {(product as ProductRow).delivery ? (
                        <span className="block text-[11px] text-muted-foreground tabular-nums">
                          dostava {formatMoney((product as ProductRow).delivery!.amount)}
                        </span>
                      ) : null}
                      {product.compareAtPrice && product.price && product.compareAtPrice > product.price ? (
                        <span className="block text-[11px] text-muted-foreground line-through tabular-nums">
                          {formatMoney(product.compareAtPrice)}
                        </span>
                      ) : null}
                    </span>

                    <Badge tone={stock.tone} className="hidden md:inline-flex">
                      {stock.tone === 'green' ? <Check className="h-3 w-3" /> : <PackageX className="h-3 w-3" />}
                      {stock.label}
                    </Badge>

                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {total > PAGE_SIZE ? (
        <div className="mt-3 flex items-center justify-between text-[12px] text-muted-foreground">
          <span>
            {offset + 1}–{Math.min(offset + PAGE_SIZE, total)} od {total}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prethodna
            </Button>
            <span className="px-1 tabular-nums">
              {page} / {pages}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={page >= pages || loading}
              onClick={() => setOffset(offset + PAGE_SIZE)}
            >
              Sljedeća <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      <ProductDetailDialog
        productId={selectedId}
        onClose={() => setSelectedId(null)}
        onSaved={() => setReloadKey((value) => value + 1)}
        onOpenProduct={(id) => setSelectedId(id)}
      />
    </div>
  );
}
