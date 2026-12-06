'use client';

import * as React from 'react';
import { Boxes, Check, Copy, ExternalLink, ImageOff, PackageX, Pencil, Plus, Trash2, Truck, X } from 'lucide-react';

import { apiFetch } from '@/lib/client/api';
import { quoteForQuantity } from '@/lib/domain/quantityQuote';
import { tierForWeightKg } from '@/lib/domain/weightDelivery';
import type { AdditionalProductField, Product, ProductAdditionalData } from '@/lib/domain/types';
import { Badge, Button, Field, Input, Spinner } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { formatMoney } from '@/lib/domain/money';
import { formatDate, relativeTime } from '@/lib/utils';

type Row = AdditionalProductField & { tempId: string };

interface Tier {
  id: string;
  upToKg: number;
  amount: number;
  enabled: boolean;
  note: string | null;
}

interface DeliveryResult {
  billableWeightKg: number;
  upToKg: number;
  amount: number;
  currency: string;
  usedFallback: boolean;
}

/** Isti proizvod u drugoj dimenziji ili boji (sve sto treba da se uporedi). */
interface SiblingVariant {
  id: string;
  name: string;
  sku: string | null;
  image: string | null;
  price: number | null;
  weightKg: number | null;
  dimensionsCm: { lengthCm: number | null; widthCm: number | null; heightCm: number | null } | null;
  delivery: { amount: number } | null;
  inStock: boolean;
  sizeLabel: string | null;
}

interface GigaMeta {
  mpc?: number | null;
  fiscalCode?: string | null;
  /** Opis proizvoda sa GigaHuba (tab „Opis"). */
  description?: string | null;
  /** Tekst iz taba „Specifikacije". */
  specsText?: string | null;
  incoming?: string | null;
  reservations?: { offers?: number | null; orders?: number | null; shipments?: number | null } | null;
  updatedAt?: string | null;
}

function parseDecimal(raw: string): number | null {
  const cleaned = raw.replace(',', '.').trim();
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** Redovi iz starijih zapisa nekad nemaju naziv/vrijednost — nikad ne pucaj. */
const safeRows = (rows: Row[]): Row[] =>
  rows.filter((row) => String(row?.fieldName ?? '').trim() && String(row?.value ?? '').trim());

const newRow = (): Row => ({
  tempId: Math.random().toString(36).slice(2),
  fieldName: '',
  value: '',
  unit: null,
  note: null,
  addedAt: new Date().toISOString(),
  addedBy: 'local',
});

function stockBadge(product: Product) {
  const status = product.availability?.status;
  if (status === 'in_stock') return { label: 'Na stanju', tone: 'green' as const };
  if (status === 'out_of_stock') return { label: 'Nema na stanju', tone: 'red' as const };
  return { label: 'Nije potvrđeno', tone: 'amber' as const };
}

/**
 * Dolasci iz skladišta: GigaHub nekad piše više datuma ("25.12.2026 → 10 kom ·
 * 15.01.2027 → 5 kom"). Svi se prikazuju, svaki u svom redu.
 */
const incomingLines = (value: string | null | undefined): string[] => {
  const text = String(value ?? '').trim();
  if (!text) return [];
  return text
    .split(/[|;]/)
    .flatMap((part) => part.split(/\s{2,}/))
    .map((part) =>
      part
        .replace(/(\d{1,2}[./]\d{1,2})[/.](\d{4})/g, '$1.$2')
        .replace(/\s*[-–]\s*/g, ' → ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
};

const normalizeIncoming = (value: string | null | undefined): string => incomingLines(value)[0] ?? '';

/** GigaHub nekad vrati 1×1×1 kao „nema podatka” — takve dimenzije se ne prikazuju. */
const dimsSane = (values: (number | null | undefined)[]): number[] => {
  const nums = values.filter((value): value is number => typeof value === 'number' && value > 0);
  if (nums.length < 2) return nums;
  if (nums.every((value) => value <= 2)) return [];
  return nums;
};

const num = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

/** Mala oznaka iznad vrijednosti — ista u cijelom modalu. */
function Kpi({
  label,
  value,
  hint,
  tone = 'plain',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'plain' | 'muted' | 'primary';
}) {
  return (
    <div
      className={
        'rounded-lg border px-2.5 py-1.5 ' +
        (tone === 'primary'
          ? 'border-primary/35 bg-primary/[0.07]'
          : tone === 'muted'
            ? 'border-border/60 bg-muted/30'
            : 'bg-surface/60')
      }
    >
      <p className="text-[9.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{label}</p>
      <p className="text-[16px] font-semibold leading-tight tabular-nums">{value}</p>
      {hint ? <p className="text-[9.5px] leading-tight text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** Naslov sekcije u malom, dosljednom stilu. */
function SectionTitle({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <p className="mb-1 flex items-center gap-1 text-[9.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
      {icon}
      {children}
    </p>
  );
}

function Pair({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-border/40 py-[2.5px] last:border-0">
      <dt className="shrink-0 text-[10px] text-muted-foreground">{label}</dt>
      <dd className="truncate text-right text-[11px] font-medium">{value}</dd>
    </div>
  );
}

/**
 * Brzi kalkulator za razgovor sa kupcem: popust i broj komada → cijena po
 * komadu sa popustom i ukupna cijena. Dostava se računa iz UKUPNE težine
 * (težina artikla × broj komada), po zvaničnoj tabeli iz Postavki.
 * Uz svaki iznos stoji u zagradi kako je dobijen, da se vidi na brzinu.
 */
function QuickCalculator({
  price,
  weightKg,
  fallbackKg,
  tiers,
  rules,
}: {
  price: number | null;
  weightKg: number | null;
  fallbackKg: number | null;
  tiers: Tier[];
  rules: { minQuantity: number; percent: number }[];
}) {
  const [discount, setDiscount] = React.useState('');
  const [quantity, setQuantity] = React.useState('1');

  const percent = Math.min(90, Math.max(0, Number(discount.replace(',', '.')) || 0));
  const count = Math.max(0, Math.floor(Number(quantity.replace(',', '.')) || 0));

  const quote = quoteForQuantity({
    unitPrice: price ?? 0,
    quantity: count,
    discountPercent: percent,
    weightKg: num(weightKg),
    fallbackWeightKg: num(fallbackKg),
    tiers,
  });

  // Težina jednog komada (za prikaz množenja u zagradi).
  const unitWeight = num(weightKg) ?? num(fallbackKg);
  const kg = (value: number) => value.toLocaleString('bs-BA');
  const kgWeight = (value: number) => `${kg(value)} kg`;

  // Dozvoljeni popusti iz Postavki (npr. 5%, 7%, 10%); sve ostalo je greska.
  const allowedPercents = [...new Set(rules.map((rule) => rule.percent).filter((value) => value > 0))].sort(
    (a, b) => a - b,
  );
  const discountInvalid = percent > 0 && allowedPercents.length > 0 && !allowedPercents.includes(percent);

  const presets = [...rules]
    .filter((rule) => rule.percent > 0)
    .sort((a, b) => a.minQuantity - b.minQuantity)
    .slice(0, 4);

  const clear = () => {
    setDiscount('');
    setQuantity('1');
  };

  return (
    <div className="rounded-lg border border-primary/30 bg-primary/[0.04] p-2">
      <div className="flex items-center justify-between">
        <SectionTitle>Brzi obračun (popust i komada)</SectionTitle>
        <button
          type="button"
          onClick={clear}
          className="text-[10.5px] text-muted-foreground underline-offset-2 hover:underline"
        >
          Očisti
        </button>
      </div>

      <div className="mt-1 grid grid-cols-2 gap-1.5">
        <Field label="Popust (%)">
          <Input
            inputMode="decimal"
            placeholder="0"
            value={discount}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setDiscount(event.target.value)}
            aria-invalid={discountInvalid}
            className={
              discountInvalid
                ? 'border-red-500 font-semibold text-red-500 focus-visible:ring-red-500'
                : undefined
            }
          />
          {discountInvalid ? (
            <span className="mt-1 block text-[10.5px] font-medium text-red-500">
              ne postoji — dozvoljeno: {allowedPercents.map((value) => `${value}%`).join(', ')}
            </span>
          ) : null}
        </Field>
        <Field label="Komada">
          <Input
            inputMode="numeric"
            placeholder="1"
            value={quantity}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </Field>
      </div>

      <div className="mt-1 flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => setDiscount('0')}
          className="rounded-md border px-1.5 py-0.5 text-[10px] transition-colors hover:bg-muted"
        >
          bez popusta
        </button>
        {presets.map((rule) => (
          <button
            key={`${rule.minQuantity}-${rule.percent}`}
            type="button"
            onClick={() => {
              setDiscount(String(rule.percent));
              setQuantity(String(rule.minQuantity));
            }}
            className="rounded-md border px-1.5 py-0.5 text-[10px] transition-colors hover:bg-muted"
            title={`Postavke: ${rule.minQuantity}+ komada → ${rule.percent}%`}
          >
            {rule.minQuantity}+ kom → {rule.percent}%
          </button>
        ))}
      </div>

      <dl className="mt-1.5 space-y-0.5">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-[11px] text-muted-foreground">
            Cijena po komadu
            {percent > 0 && typeof price === 'number' ? (
              <span className="ml-1 text-[10px]">
                ({formatMoney(price)} − {percent}%)
              </span>
            ) : null}
          </dt>
          <dd className="text-[13px] font-semibold tabular-nums">{formatMoney(quote.unitAfterDiscount)}</dd>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-[11px] text-muted-foreground">
            {count > 0 ? `Ukupno ${count} kom (bez dostave)` : 'Ukupno (bez dostave)'}
            {count > 0 ? (
              <span className="ml-1 text-[10px]">
                ({formatMoney(quote.unitAfterDiscount)} × {count})
              </span>
            ) : null}
          </dt>
          <dd className="text-[13px] font-semibold tabular-nums">{formatMoney(quote.itemsTotal)}</dd>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-[11px] text-muted-foreground">
            Dostava
            {count > 0 && unitWeight !== null ? (
              <span className="ml-1 text-[10px]">
                ({kgWeight(unitWeight)} × {count} = {kgWeight(quote.totalWeightKg)}
                {quote.deliveryUpToKg !== null ? `, do ${quote.deliveryUpToKg} kg` : ''}
                {quote.usedFallbackWeight ? ', procjena' : ''})
              </span>
            ) : null}
          </dt>
          <dd className="text-[13px] font-semibold tabular-nums">
            {count > 0 ? formatMoney(quote.delivery) : '—'}
          </dd>
        </div>

        <div className="flex items-baseline justify-between gap-2 border-t pt-1">
          <dt className="text-[11px] font-medium">
            Sa dostavom
            {count > 0 ? (
              <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                ({formatMoney(quote.itemsTotal)} + {formatMoney(quote.delivery)})
              </span>
            ) : null}
          </dt>
          <dd className="text-[15px] font-semibold tabular-nums text-primary">{formatMoney(quote.total)}</dd>
        </div>

        {percent > 0 && count > 0 ? (
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[10.5px] text-muted-foreground">
              Ušteda kupca
              <span className="ml-1 text-[10px]">
                ({(price ?? 0) - quote.unitAfterDiscount > 0 ? `${formatMoney((price ?? 0) - quote.unitAfterDiscount)} × ${count}` : null})
              </span>
            </dt>
            <dd className="text-[11px] font-medium text-success tabular-nums">{formatMoney(quote.saved)}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

export function ProductDetailDialog({
  productId,
  onClose,
  onSaved,
  onOpenProduct,
}: {
  productId: string | null;
  onClose: () => void;
  onSaved: () => void;
  /** Klik na varijantu otvara taj proizvod u istom modalu. */
  onOpenProduct?: (id: string) => void;
}) {
  const { toast } = useToast();
  const [product, setProduct] = React.useState<Product | null>(null);
  const [rows, setRows] = React.useState<Row[]>([]);
  const [weightKg, setWeightKg] = React.useState<number | null>(null);
  const [dims, setDims] = React.useState<{ lengthCm: number | null; widthCm: number | null; heightCm: number | null }>({
    lengthCm: null,
    widthCm: null,
    heightCm: null,
  });
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [updatedAt, setUpdatedAt] = React.useState<string | null>(null);
  const [updatedBy, setUpdatedBy] = React.useState<string | null>(null);
  const [tiers, setTiers] = React.useState<Tier[]>([]);
  const [fallbackKg, setFallbackKg] = React.useState<number | null>(null);
  const [discountRules, setDiscountRules] = React.useState<{ minQuantity: number; percent: number }[]>([]);
  const [gigaMeta, setGigaMeta] = React.useState<GigaMeta | null>(null);
  const [gigaSpecs, setGigaSpecs] = React.useState<{ fieldName: string; value: string }[]>([]);
  const [siblings, setSiblings] = React.useState<SiblingVariant[]>([]);
  const [savedSnapshot, setSavedSnapshot] = React.useState('');

  // Tarife za obračun dostave (Postavke -> Kalkulator).
  React.useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    void (async () => {
      try {
        const data = await apiFetch<{
          settings: {
            calculator: {
              fallbackWeightKg?: number | null;
              weightTiers: Tier[];
              discountRules?: { minQuantity: number; percent: number }[];
            };
          };
        }>('/api/settings');
        if (cancelled) return;
        setTiers(data.settings.calculator.weightTiers ?? []);
        setFallbackKg(data.settings.calculator.fallbackWeightKg ?? null);
        setDiscountRules(
          (data.settings.calculator.discountRules ?? []).filter(
            (rule) => typeof rule?.minQuantity === 'number' && typeof rule?.percent === 'number',
          ),
        );
      } catch {
        // Bez tarifa modal i dalje prikazuje sve ostalo.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [productId]);

  React.useEffect(() => {
    if (!productId) {
      setProduct(null);
      setEditing(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setEditing(false);
    apiFetch<{ product: Product; additional: ProductAdditionalData | null }>(`/api/products/${productId}`)
      .then((data) => {
        if (cancelled) return;
        setProduct(data.product);
        setRows(
          (data.additional?.fields ?? [])
            .filter((field) => field?.note !== 'gigahub')
            .map((field) => ({
              ...field,
              fieldName: String(field?.fieldName ?? ''),
              value: String(field?.value ?? ''),
              unit: field?.unit ?? null,
              note: field?.note ?? null,
              tempId: Math.random().toString(36).slice(2),
            })),
        );
        setWeightKg(data.additional?.weightKg ?? null);
        setDims({
          lengthCm: data.additional?.dimensionsCm?.lengthCm ?? null,
          widthCm: data.additional?.dimensionsCm?.widthCm ?? null,
          heightCm: data.additional?.dimensionsCm?.heightCm ?? null,
        });
        setUpdatedAt(data.additional?.updatedAt ?? null);
        setUpdatedBy((data.additional as { updatedBy?: string | null } | null)?.updatedBy ?? null);
        setGigaMeta(((data.additional as { gigahub?: GigaMeta } | null)?.gigahub ?? null) as GigaMeta | null);
        setGigaSpecs(
          (data.additional?.fields ?? [])
            .filter((field) => field.note === 'gigahub')
            .map((field) => ({ fieldName: field.fieldName, value: field.value })),
        );
        setSavedSnapshot(
          JSON.stringify({
            weightKg: data.additional?.weightKg ?? null,
            dims: {
              lengthCm: data.additional?.dimensionsCm?.lengthCm ?? null,
              widthCm: data.additional?.dimensionsCm?.widthCm ?? null,
              heightCm: data.additional?.dimensionsCm?.heightCm ?? null,
            },
            fields: (data.additional?.fields ?? []).map((field) => [String(field?.fieldName ?? '').trim(), String(field?.value ?? '').trim()]),
          }),
        );
      })
      .catch((err: Error) => toast({ title: 'Proizvod nije učitan', description: err.message, tone: 'error' }))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productId, toast]);

  // Ista familija (isti naziv bez dimenzije i boje) u drugim dimenzijama/bojama.
  React.useEffect(() => {
    if (!product) {
      setSiblings([]);
      return;
    }
    // Pravilo vlasnika: sve ide po NAZIVU — ako piše PULSAR, prikazuju se SVI
    // PULSAR proizvodi, bez obzira šta piše dalje u nazivu.
    const family = (String(product.name ?? '').trim().split(/\s+/)[0] ?? '').toLowerCase();
    if (family.length < 3) {
      setSiblings([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const data = await apiFetch<{
          products: (Product & {
            weightKg?: number | null;
            dimensionsCm?: SiblingVariant['dimensionsCm'];
            delivery?: { amount: number } | null;
          })[];
        }>('/api/products?q=' + encodeURIComponent(family) + '&limit=50');
        if (cancelled) return;
        const seenVariants = new Set<string>();
        const others = data.products
          .filter((item) => Boolean(item) && item.id !== product.id)
          // Prva riječ naziva mora biti ista familija (PULSAR = PULSAR).
          .filter((item) => (String(item.name ?? '').trim().split(/\s+/)[0] ?? '').toLowerCase() === family)
          // Isti naziv + ista cijena = ista varijanta; duplikat se prikazuje jednom.
          .filter((item) => {
            const variantKey = String(item.name ?? '').trim().toLowerCase() + '|' + String(item.price ?? '');
            if (seenVariants.has(variantKey)) return false;
            seenVariants.add(variantKey);
            return true;
          })
          .map((item) => ({
            id: item.id,
            name: item.name,
            sku: item.sku ?? null,
            image: item.images?.[0] ?? null,
            price: item.price ?? null,
            weightKg: item.weightKg ?? null,
            dimensionsCm: item.dimensionsCm ?? null,
            delivery: item.delivery ?? null,
            inStock: item.availability?.status === 'in_stock',
            // Naziv bez familije: ono što razlikuje ovu varijantu od ostalih.
            // Kada je naziv dug, čuva se KRAJ (tu je oznaka boje/dimenzije).
            sizeLabel: (() => {
              const rest = String(item.name ?? '').trim().split(/\s+/).slice(1).join(' ');
              if (!rest) return 'osnovni model';
              return rest.length > 26 ? '…' + rest.slice(-26) : rest;
            })(),
          }))
          .sort(
            (a, b) =>
              Number(b.inStock) - Number(a.inStock) ||
              a.name.localeCompare(b.name, 'bs') ||
              (a.price ?? 0) - (b.price ?? 0),
          );
        setSiblings(others.slice(0, 40));
      } catch {
        if (!cancelled) setSiblings([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [product]);

  const hasWeight = num(weightKg) !== null;
  const hasDims = [dims.lengthCm, dims.widthCm, dims.heightCm].some((value) => num(value) !== null);
  const currentSnapshot = JSON.stringify({
    weightKg,
    dims,
    fields: safeRows(rows).map((row) => [row.fieldName.trim(), row.value.trim()]),
  });
  const dirty = currentSnapshot !== savedSnapshot;

  /** Dostava iz težine po tabeli iz Postavki (R32/R34). */
  const delivery: DeliveryResult | null = React.useMemo(() => {
    const own = num(weightKg);
    const billable = own ?? num(fallbackKg);
    if (billable === null) return null;
    const tier = tierForWeightKg(billable, tiers);
    if (!tier) return null;
    return {
      billableWeightKg: Math.round(billable * 100) / 100,
      upToKg: tier.upToKg,
      amount: tier.amount,
      currency: 'BAM',
      usedFallback: own === null,
    };
  }, [weightKg, tiers, fallbackKg]);

  /** Dimenzije kao čitljiv tekst: DUŽINA: 120 cm / ŠIRINA: 40 cm / VISINA: 30 cm. */
  const copyDimensions = async () => {
    const lines = [
      num(dims.lengthCm) !== null ? `DUŽINA: ${dims.lengthCm} cm` : null,
      num(dims.widthCm) !== null ? `ŠIRINA: ${dims.widthCm} cm` : null,
      num(dims.heightCm) !== null ? `VISINA: ${dims.heightCm} cm` : null,
    ].filter(Boolean) as string[];
    if (!lines.length) return;
    try {
      await navigator.clipboard.writeText(lines.join(String.fromCharCode(10)));
      toast({ title: 'Dimenzije kopirane', description: lines.join(' · ') });
    } catch {
      toast({ title: 'Kopiranje nije uspjelo', description: 'Označi tekst ručno.', tone: 'error' });
    }
  };

  const save = async () => {
    if (!product) return;
    setSaving(true);
    try {
      const fields = safeRows(rows)
        .map((row) => ({
          fieldName: row.fieldName.trim(),
          value: row.value.trim(),
          unit: row.unit?.trim() || null,
          note: row.note?.trim() || null,
        }));
      const data = await apiFetch<{ additional: ProductAdditionalData }>(`/api/products/${product.id}/additional`, {
        method: 'PUT',
        body: JSON.stringify({
          fields,
          weightKg: num(weightKg),
          dimensionsCm: hasDims ? dims : null,
        }),
      });
      setRows(
        (data.additional.fields ?? [])
          .filter((field) => field.note !== 'gigahub')
          .map((field) => ({ ...field, tempId: Math.random().toString(36).slice(2) })),
      );
      setWeightKg(data.additional.weightKg ?? null);
      setDims({
        lengthCm: data.additional.dimensionsCm?.lengthCm ?? null,
        widthCm: data.additional.dimensionsCm?.widthCm ?? null,
        heightCm: data.additional.dimensionsCm?.heightCm ?? null,
      });
      setUpdatedAt(data.additional.updatedAt ?? null);
      setSavedSnapshot(
        JSON.stringify({
          weightKg: data.additional.weightKg ?? null,
          dims: {
            lengthCm: data.additional.dimensionsCm?.lengthCm ?? null,
            widthCm: data.additional.dimensionsCm?.widthCm ?? null,
            heightCm: data.additional.dimensionsCm?.heightCm ?? null,
          },
          fields: (data.additional.fields ?? []).map((field) => [String(field?.fieldName ?? '').trim(), String(field?.value ?? '').trim()]),
        }),
      );
      toast({ title: 'Sačuvano', description: 'Težina, dimenzije i tvoja polja su ažurirani.' });
      setEditing(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Nije sačuvano', description: (err as Error).message, tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const stock = product ? stockBadge(product) : null;
  const onStock = product?.availability?.status === 'in_stock';
  const specs = product ? Object.entries(product.specifications ?? {}) : [];
  const dimsText = [
    num(dims.lengthCm) ? `D ${dims.lengthCm}` : null,
    num(dims.widthCm) ? `Š ${dims.widthCm}` : null,
    num(dims.heightCm) ? `V ${dims.heightCm}` : null,
  ].filter(Boolean);
  const dimsSaneMain = dimsSane([dims.lengthCm, dims.widthCm, dims.heightCm]);
  const activeTiers = tiers.filter((tier) => tier.enabled).slice().sort((a, b) => a.upToKg - b.upToKg);
  const agentFields = safeRows(rows);

  // Isto svojstvo cesto postoji i na sajtu i u GigaHubu — prikazuje se jednom.
  const siteSpecKeys = new Set(specs.map(([key, value]) => `${key.toLowerCase()}|${String(value).toLowerCase()}`));
  const gigaOnlySpecs = gigaSpecs.filter(
    (spec) => !siteSpecKeys.has(`${spec.fieldName.toLowerCase()}|${spec.value.toLowerCase()}`),
  );

  /** Opis: prvo sa GigaHuba, ako ga nema onda sa sajta. */
  const descriptionText = (
    (gigaMeta?.description ?? '') ||
    (product?.shortDescription ?? '') ||
    (product?.descriptionHtml ?? '').replace(/<[^>]*>/g, ' ')
  )
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const allSpecs = [
    ...specs.map(([label, value]) => ({ label, value })),
    ...gigaOnlySpecs.map((spec) => ({ label: spec.fieldName, value: spec.value })),
  ];

  return (
    <Dialog open={Boolean(productId)} onOpenChange={(open) => (!open ? onClose() : null)}>
      <DialogContent className="max-h-[94vh] max-w-[min(1400px,96vw)]" hideClose>
        {loading || !product ? (
          <div className="flex items-center justify-center py-24">
            <Spinner className="h-5 w-5" />
          </div>
        ) : (
          <div className="flex max-h-[min(94vh,1080px)] min-h-[420px] flex-col">
            {/* --- zaglavlje: naziv, oznake i akcije --- */}
            <header className="flex items-start gap-3 border-b px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[14.5px] font-semibold leading-tight" title={product.name}>
                  {product.name}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {product.sku ? <Badge tone="neutral">SKU {product.sku}</Badge> : <Badge tone="amber">bez SKU</Badge>}
                  {stock ? (
                    <Badge tone={stock.tone}>
                      {stock.tone === 'green' ? <Check className="h-3 w-3" /> : <PackageX className="h-3 w-3" />}
                      {stock.label}
                    </Badge>
                  ) : null}
                  {product.category ? <span className="text-[11px] text-muted-foreground">{product.category}</span> : null}
                  {product.brand ? <span className="text-[11px] text-muted-foreground">· {product.brand}</span> : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <a
                  href={product.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  title="Otvori proizvod na giga.ba"
                >
                  giga.ba <ExternalLink className="h-3 w-3" />
                </a>
                {/* Žuto dugme: vodi na isti GigaHub artikal kao nekadašnje „Skladište". */}
                <a
                  href={product.sku ? `https://gigahub.ba/article/${product.sku}/a` : 'https://gigahub.ba/admin/articles'}
                  target="_blank"
                  rel="noreferrer"
                  title={
                    product.sku
                      ? `Nova pošiljka — otvara artikal ${product.sku} u skladištu`
                      : 'Nova pošiljka — otvara skladište (artikal nema šifru)'
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-400 px-2.5 text-[12px] font-semibold text-blue-900 transition-colors hover:bg-amber-300"
                >
                  <Truck className="h-3.5 w-3.5 text-blue-700" /> Nova pošiljka
                </a>
                {editing ? (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={saving}>
                      Otkaži
                    </Button>
                    <Button variant="primary" size="sm" loading={saving} disabled={!dirty} onClick={save}>
                      <Check className="h-3.5 w-3.5" /> Sačuvaj
                    </Button>
                  </>
                ) : (
                  <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                    <Pencil className="h-3.5 w-3.5" /> Uredi
                  </Button>
                )}
                <button
                  onClick={onClose}
                  className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label="Zatvori"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {/* --- tijelo: bez skrolovanja, tri kolone --- */}
            <div className="min-h-0 flex-1 overflow-hidden p-3">
              {editing ? (
                <div className="grid h-full min-h-0 grid-cols-[minmax(0,300px)_minmax(0,1fr)] gap-3">
                  {/* lijevo: slike ostaju vidljive i dok se uređuje */}
                  <div className="flex min-h-0 flex-col gap-2 overflow-hidden">
                    <ImagesPanel product={product} />
                  </div>
                  <div className="min-h-0 space-y-2 overflow-y-auto pr-1">
                    <div className="rounded-lg border border-primary/30 bg-primary/[0.04] p-2.5">
                      <SectionTitle>Težina i dimenzije (za dostavu)</SectionTitle>
                      <div className="grid grid-cols-4 gap-1.5">
                        <Field label="Težina (kg)">
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={weightKg ?? ''}
                            onChange={(event) => setWeightKg(parseDecimal(event.target.value))}
                            placeholder="12.5"
                          />
                        </Field>
                        <Field label="Dužina (cm)">
                          <Input
                            type="number"
                            min={0}
                            step="0.5"
                            value={dims.lengthCm ?? ''}
                            onChange={(event) => setDims({ ...dims, lengthCm: parseDecimal(event.target.value) })}
                          />
                        </Field>
                        <Field label="Širina (cm)">
                          <Input
                            type="number"
                            min={0}
                            step="0.5"
                            value={dims.widthCm ?? ''}
                            onChange={(event) => setDims({ ...dims, widthCm: parseDecimal(event.target.value) })}
                          />
                        </Field>
                        <Field label="Visina (cm)">
                          <Input
                            type="number"
                            min={0}
                            step="0.5"
                            value={dims.heightCm ?? ''}
                            onChange={(event) => setDims({ ...dims, heightCm: parseDecimal(event.target.value) })}
                          />
                        </Field>
                      </div>
                      <p className="mt-1 text-[10.5px]">
                        {hasWeight ? (
                          <>
                            Težina <span className="font-semibold">{weightKg} kg</span>
                            <span className="text-muted-foreground">
                              {' '}
                              ({updatedBy === 'gigahub-sync' ? 'automatski' : 'uneseno ručno'})
                            </span>
                          </>
                        ) : (
                          <span className="text-danger">Težina nije unesena</span>
                        )}
                        {delivery ? (
                          <>
                            {' → '}tarifa <span className="font-semibold">do {delivery.upToKg} kg</span> ={' '}
                            <span className="font-semibold">{formatMoney(delivery.amount)}</span> dostave
                          </>
                        ) : null}
                      </p>
                    </div>

                    <div className="rounded-lg border p-2.5">
                      <div className="mb-1.5 flex items-center justify-between">
                        <SectionTitle>Tvoja polja</SectionTitle>
                        <Button variant="ghost" size="sm" onClick={() => setRows([...rows, newRow()])}>
                          <Plus className="h-3.5 w-3.5" /> Dodaj
                        </Button>
                      </div>
                      {rows.length === 0 ? (
                        <p className="rounded-md border border-dashed px-2 py-3 text-center text-[11px] text-muted-foreground">
                          Nema dodatnih polja. Težina i dimenzije se čuvaju i bez njih.
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {rows.map((row, index) => (
                            <li key={row.tempId} className="grid grid-cols-[1fr_1fr_72px_auto] items-end gap-1.5">
                              <Field label="Naziv polja">
                                <Input
                                  value={row.fieldName}
                                  placeholder="npr. Materijal"
                                  onChange={(event) => {
                                    const next = [...rows];
                                    next[index] = { ...row, fieldName: event.target.value };
                                    setRows(next);
                                  }}
                                />
                              </Field>
                              <Field label="Vrijednost">
                                <Input
                                  value={row.value}
                                  placeholder="npr. MDF"
                                  onChange={(event) => {
                                    const next = [...rows];
                                    next[index] = { ...row, value: event.target.value };
                                    setRows(next);
                                  }}
                                />
                              </Field>
                              <Field label="Jedinica">
                                <Input
                                  value={row.unit ?? ''}
                                  placeholder="cm"
                                  onChange={(event) => {
                                    const next = [...rows];
                                    next[index] = { ...row, unit: event.target.value || null };
                                    setRows(next);
                                  }}
                                />
                              </Field>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Obriši polje"
                                onClick={() => setRows(rows.filter((item) => item.tempId !== row.tempId))}
                              >
                                <Trash2 className="h-3 w-3 text-muted-foreground" />
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      Ova polja se pune automatski; ručno se mijenjaju samo ako ih sam dodaš.
                      {updatedAt ? ` Zadnja izmjena: ${formatDate(updatedAt)} (${relativeTime(updatedAt)}).` : ''}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                <div className="grid min-h-0 grid-cols-[minmax(0,255px)_minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-3">
                  {/* Kolona 1: slike + osnovno */}
                  <div className="flex flex-col gap-2">
                    <ImagesPanel product={product} />
                    <div className="overflow-hidden rounded-lg border p-2">
                      <SectionTitle icon={<Boxes className="h-3 w-3" />}>Osnovno</SectionTitle>
                      <dl>
                        <Pair label="SKU" value={product.sku ?? '—'} />
                        <Pair label="Kategorija" value={product.category ?? '—'} />
                        <Pair label="Brend" value={product.brand ?? '—'} />
                        <Pair label="Stanje" value={stock?.label ?? '—'} />
                        <Pair label="Uvezeno" value={relativeTime(product.scrapedAt)} />
                      </dl>
                    </div>
                  </div>

                  {/* Kolona 2: cijena, dostava, težina, dimenzije, opis */}
                  <div className="flex flex-col gap-2">
                    <div className="grid grid-cols-3 gap-1.5">
                      <Kpi label="Cijena" value={formatMoney(product.price)} hint="bez dostave" />
                      <Kpi
                        label="Dostava"
                        value={delivery ? formatMoney(delivery.amount) : '________ KM'}
                        hint={delivery ? `po težini · do ${delivery.upToKg} kg` : 'težina nije unesena'}
                      />
                      <Kpi
                        label="Ukupno"
                        tone="primary"
                        value={
                          delivery && typeof product.price === 'number'
                            ? formatMoney(product.price + delivery.amount)
                            : '________ KM'
                        }
                        hint="proizvod + dostava"
                      />
                    </div>

                    <QuickCalculator
                      price={typeof product.price === 'number' ? product.price : null}
                      weightKg={weightKg}
                      fallbackKg={fallbackKg}
                      tiers={tiers}
                      rules={discountRules}
                    />


                    {!onStock ? (
                      <div className="rounded-lg border border-[hsl(var(--warning))]/40 bg-[hsl(var(--warning))]/[0.07] p-2">
                        <SectionTitle>Kada se očekuje na stanju</SectionTitle>
                        <p className="text-[12px] font-semibold leading-tight">
                          {gigaMeta?.incoming ? (
                            <ul className="space-y-0.5">
                              {incomingLines(gigaMeta.incoming).map((line) => (
                                <li key={line} className="flex items-start gap-1.5">
                                  <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-current opacity-60" />
                                  <span>{line}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            'Trenutno nema podatka o roku dolaska za ovaj artikal.'
                          )}
                        </p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">
                          {gigaMeta?.incoming
                            ? 'Datum i količina koja dolazi na stanje.'
                            : 'Kupcu ne obećavaj rok; ponudi drugu boju, dimenziju ili sličan model.'}
                        </p>
                      </div>
                    ) : null}

                    <div className="rounded-lg border p-2">
                      <SectionTitle>Težina i dostava po pravilima</SectionTitle>
                      <div className="flex items-baseline gap-2">
                        <span className="text-[19px] font-semibold leading-none tabular-nums">
                          {hasWeight ? `${weightKg} kg` : delivery ? `${delivery.billableWeightKg} kg` : '—'}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          {hasWeight
                            ? updatedBy === 'gigahub-sync'
                              ? 'automatski'
                              : 'uneseno ručno'
                            : delivery
                              ? 'težina nije unesena — koristi se podrazumijevana iz Postavki'
                              : 'težina nije unesena'}
                        </span>
                        {delivery ? (
                          <span className="ml-auto text-[11px] font-medium">
                            tarifa do {delivery.upToKg} kg = {formatMoney(delivery.amount)}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {activeTiers.map((tier) => {
                          const active = delivery?.upToKg === tier.upToKg;
                          return (
                            <span
                              key={tier.upToKg}
                              className={
                                'rounded border px-1.5 py-[1px] text-[9.5px] tabular-nums ' +
                                (active
                                  ? 'border-primary/50 bg-primary/10 font-semibold text-foreground'
                                  : 'border-border/50 text-muted-foreground')
                              }
                            >
                              do {tier.upToKg} kg · {tier.amount} KM
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    <div className="rounded-lg border p-2">
                      <div className="flex items-center justify-between">
                        <SectionTitle>Dimenzije artikla</SectionTitle>
                        {dimsSaneMain.length ? (
                          <button
                            type="button"
                            onClick={() => copyDimensions()}
                            title="Kopiraj dimenzije kao tekst"
                            className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <Copy className="h-3 w-3" /> Kopiraj dimenzije
                          </button>
                        ) : null}
                      </div>
                      {dimsSaneMain.length ? (
                        <div className="grid grid-cols-3 gap-1.5">
                          <Kpi label="Dužina" value={`${dims.lengthCm ?? '—'}`} hint="cm" tone="muted" />
                          <Kpi label="Širina" value={`${dims.widthCm ?? '—'}`} hint="cm" tone="muted" />
                          <Kpi label="Visina" value={`${dims.heightCm ?? '—'}`} hint="cm" tone="muted" />
                        </div>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          Dimenzije nijesu unesene — dodaj ih preko <span className="font-medium">Uredi</span>.
                        </p>
                      )}
                      {dimsText.length ? (
                        <p className="mt-1 text-[10px] text-muted-foreground">Ukupno: {dimsText.join(' × ')} cm</p>
                      ) : null}
                    </div>
                  </div>

                  {/* Kolona 3: opis, specifikacije, interni podaci, varijante */}
                  <div className="flex flex-col gap-2">
                    {/* Opis: fiksna visina + unutrašnji skrol, sitniji tekst. */}
                    <div className="overflow-hidden rounded-lg border p-2">
                      <SectionTitle>Opis proizvoda</SectionTitle>
                      {descriptionText ? (
                        <div className="mt-1 max-h-[104px] overflow-y-auto pr-1">
                          <p className="whitespace-pre-line text-[10px] leading-[1.4] text-foreground/80">{descriptionText}</p>
                        </div>
                      ) : (
                        <p className="text-[10.5px] text-muted-foreground">Opis nije objavljen.</p>
                      )}
                    </div>

                    {/* Sve specifikacije (sajt + skladište) u jednoj skrolovanoj kartici. */}
                    <div className="overflow-hidden rounded-lg border p-2">
                      <SectionTitle>Specifikacije proizvoda</SectionTitle>
                      {allSpecs.length || gigaMeta?.specsText ? (
                        <div className="mt-1 max-h-[132px] overflow-y-auto pr-1">
                          <dl>
                            {allSpecs.map((spec) => (
                              <Pair key={`${spec.label}|${spec.value}`} label={spec.label} value={spec.value} />
                            ))}
                          </dl>
                          {gigaMeta?.specsText ? (
                            <p className="mt-1 whitespace-pre-line border-t pt-1 text-[10px] leading-[1.4] text-muted-foreground">
                              {gigaMeta.specsText}
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <p className="text-[10.5px] text-muted-foreground">Nema objavljenih specifikacija.</p>
                      )}
                    </div>

                    <div className="overflow-hidden rounded-lg border p-2">
                      <SectionTitle>Interni podaci</SectionTitle>
                      <dl>
                        {gigaMeta?.fiscalCode ? <Pair label="Šifra u kasi" value={gigaMeta.fiscalCode} /> : null}
                        {typeof gigaMeta?.mpc === 'number' ? <Pair label="MPC" value={formatMoney(gigaMeta.mpc)} /> : null}
                        {gigaMeta?.reservations ? (
                          <Pair
                            label="Rezervacije"
                            value={`${gigaMeta.reservations.offers ?? 0} / ${gigaMeta.reservations.orders ?? 0} / ${
                              gigaMeta.reservations.shipments ?? 0
                            }`}
                          />
                        ) : null}
                        {!gigaMeta ? (
                          <p className="text-[10.5px] text-muted-foreground">
                            Nema dodatnih internih podataka za ovaj artikal.
                          </p>
                        ) : null}
                      </dl>
                    </div>

                    <div className="overflow-hidden rounded-lg border p-2">
                      <SectionTitle>Varijante</SectionTitle>
                      {product.variants?.length ? (
                        <dl>
                          {product.variants.slice(0, 5).map((variant) => (
                            <Pair
                              key={variant.id}
                              label={variant.title || 'Standard'}
                              value={
                                <span className={variant.available ? '' : 'text-danger'}>
                                  {formatMoney(variant.price)} · {variant.available ? 'da' : 'ne'}
                                </span>
                              }
                            />
                          ))}
                        </dl>
                      ) : (
                        <p className="text-[10.5px] text-muted-foreground">Nema varijanti.</p>
                      )}
                    </div>

                    {agentFields.length ? (
                      <div className="min-h-0 overflow-hidden rounded-lg border p-2">
                        <SectionTitle>Tvoja polja</SectionTitle>
                        <dl>
                          {agentFields.slice(0, 5).map((row) => (
                            <Pair key={row.tempId} label={row.fieldName} value={`${row.value}${row.unit ? ` ${row.unit}` : ''}`} />
                          ))}
                        </dl>
                      </div>
                    ) : null}
                  </div>
                </div>

      {siblings.length ? (
        <div className="rounded-lg border p-2">
          <SectionTitle>Isti proizvod u drugoj dimenziji ili boji</SectionTitle>
          <div
            className={
              'grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-4' +
              (siblings.length > 8 ? ' max-h-[150px] overflow-y-auto pr-1' : '')
            }
          >
            {siblings.map((variant) => {
              const total =
                typeof variant.price === 'number' && variant.delivery ? variant.price + variant.delivery.amount : null;
              const dims = variant.dimensionsCm
                ? dimsSane([
                    variant.dimensionsCm.lengthCm,
                    variant.dimensionsCm.widthCm,
                    variant.dimensionsCm.heightCm,
                  ]).join(' × ')
                : '';
              return (
                <button
                  key={variant.id}
                  onClick={() => onOpenProduct?.(variant.id)}
                  className="rounded-md border bg-surface/50 p-1.5 text-left transition-colors hover:border-primary/40 hover:bg-primary/[0.05]"
                  title={variant.name}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded border bg-background">
                      {variant.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={variant.image} alt="" className="h-full w-full object-contain" loading="lazy" />
                      ) : (
                        <ImageOff className="h-3 w-3 text-muted-foreground" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11px] font-semibold leading-tight">{variant.sizeLabel}</span>
                      <span
                        className={
                          'block text-[9px] font-medium leading-tight ' +
                          (variant.inStock ? 'text-[hsl(var(--success,142_60%_45%))]' : 'text-danger')
                        }
                      >
                        {variant.inStock ? 'na stanju' : 'nije na stanju'}
                      </span>
                    </span>
                  </span>

                  {/* Jasno razdvojeno: naziv podatka lijevo, vrijednost desno. */}
                  <span className="mt-1 block space-y-[1px] text-[9.5px] leading-[1.3]">
                    <span className="flex items-baseline justify-between gap-1">
                      <span className="text-muted-foreground">Cijena</span>
                      <span className="font-semibold tabular-nums">{formatMoney(variant.price)}</span>
                    </span>
                    <span className="flex items-baseline justify-between gap-1">
                      <span className="text-muted-foreground">Dostava</span>
                      <span className="tabular-nums">
                        {variant.delivery ? formatMoney(variant.delivery.amount) : '________ KM'}
                      </span>
                    </span>
                    <span className="flex items-baseline justify-between gap-1">
                      <span className="text-muted-foreground">Ukupno</span>
                      <span className="font-semibold tabular-nums">
                        {total !== null ? formatMoney(total) : '________ KM'}
                      </span>
                    </span>
                    <span className="flex items-baseline justify-between gap-1">
                      <span className="text-muted-foreground">Težina</span>
                      <span className="tabular-nums">{variant.weightKg ? variant.weightKg + ' kg' : '—'}</span>
                    </span>
                    <span className="flex items-baseline justify-between gap-1">
                      <span className="text-muted-foreground">Dimenzije</span>
                      <span className="tabular-nums">{dims ? dims + ' cm' : '—'}</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ImagesPanel({ product }: { product: Product }) {
  const images = product.images ?? [];
  return (
    <div className="flex min-h-0 flex-col gap-1.5">
      <div className="grid h-[300px] place-items-center overflow-hidden rounded-lg border bg-surface">
        {images[0] ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={images[0]} alt="" className="h-full w-full object-contain" loading="lazy" />
        ) : (
          <ImageOff className="h-5 w-5 text-muted-foreground" />
        )}
      </div>
      {images.length > 1 ? (
        <div className="grid grid-cols-4 gap-1.5">
          {images.slice(1, 5).map((src) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={src}
              src={src}
              alt=""
              className="h-[86px] w-full rounded border bg-surface object-contain"
              loading="lazy"
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
