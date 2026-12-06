'use client';

import * as React from 'react';
import { Copy, ExternalLink, Sparkles, Truck } from 'lucide-react';
import { apiFetch } from '@/lib/client/api';
import { Badge, Button } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';

export interface ShipmentFields {
  name: string;
  phone: string;
  street: string;
  city: string;
  postalCode: string;
  delivery: string;
}

const EMPTY: ShipmentFields = { name: '', phone: '', street: '', city: '', postalCode: '', delivery: '' };

const ORDER: { key: keyof ShipmentFields; label: string; hint?: string; placeholder: string }[] = [
  { key: 'name', label: 'Ime i prezime', placeholder: 'Afan Kulaglić' },
  { key: 'phone', label: 'Telefon', hint: 'lokalni format, bez 387 i razmaka', placeholder: '062574122' },
  { key: 'street', label: 'Adresa', placeholder: 'Braće Kršo 15' },
  { key: 'city', label: 'Grad', placeholder: 'Vogošća' },
  { key: 'postalCode', label: 'Poštanski broj', hint: 'iz tabele pošta', placeholder: '71320' },
  { key: 'delivery', label: 'Dostava (KM)', hint: 'unosiš ti', placeholder: '10' },
];

/**
 * „Nova pošiljka": zalijepi jedan red kupca, alat prepozna ime, telefon, ulicu,
 * grad i poštanski broj. Podaci se samo pripremaju za kopiranje — u GigaHub se
 * ne upisuje ništa (GigaHub je tuđi sistem, čitamo ga samo).
 */
export function NewShipmentDialog({
  open,
  onOpenChange,
  productName,
  sku,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  productName?: string | null;
  /** Šifra artikla: link vodi na istu stranicu kao dugme „Skladište". */
  sku?: string | null;
}) {
  const { toast } = useToast();
  const [raw, setRaw] = React.useState('');
  const [fields, setFields] = React.useState<ShipmentFields>(EMPTY);
  const [missing, setMissing] = React.useState<string[]>([]);
  const [usedAI, setUsedAI] = React.useState(false);
  const [streetCheck, setStreetCheck] = React.useState<'yes' | 'no' | 'unknown'>('unknown');
  const [parsing, setParsing] = React.useState(false);

  React.useEffect(() => {
    if (!open) {
      setRaw('');
      setFields(EMPTY);
      setMissing([]);
      setUsedAI(false);
    }
  }, [open]);

  // Prepoznavanje ide dok se kuca: 500 ms mira pa poziv.
  React.useEffect(() => {
    const text = raw.trim();
    if (!text) {
      setFields(EMPTY);
      setMissing([]);
      setUsedAI(false);
      return;
    }
    let cancelled = false;
    setParsing(true);
    const timer = setTimeout(() => {
      apiFetch<{ fields: ShipmentFields; missing: string[]; usedAI: boolean; streetCheck: 'yes' | 'no' | 'unknown' }>(
        '/api/shipment/parse',
        {
          method: 'POST',
          body: JSON.stringify({ text }),
        },
      )
        .then((data) => {
          if (cancelled) return;
          setFields((previous) => ({
            ...data.fields,
            // Dostavu nikad ne diramo — to je naš unos.
            delivery: previous.delivery,
          }));
          setMissing(data.missing ?? []);
          setUsedAI(Boolean(data.usedAI));
          setStreetCheck(data.streetCheck ?? 'unknown');
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setParsing(false);
        });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [raw]);

  const copy = async (value: string, label: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: 'Kopirano', description: label });
    } catch {
      toast({ title: 'Kopiranje nije uspjelo', description: 'Označi tekst ručno.', tone: 'error' });
    }
  };

  const asLines = ORDER.map((entry) => `${entry.label}: ${fields[entry.key] || '—'}`).join('\n');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[640px]">
        <DialogHeader
          title="Nova pošiljka"
          description="Zalijepi podatke kupca u jednom redu. Alat prepozna polja, ti kopiraš u GigaHub."
        />

        <DialogBody className="space-y-3">
          {productName ? (
            <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <Truck className="h-3.5 w-3.5" /> Za proizvod: <span className="font-medium text-foreground">{productName}</span>
            </div>
          ) : null}

          <div>
            <label className="mb-1 flex items-center justify-between text-[11px] font-medium">
              <span>Podaci kupca (jedan red)</span>
              {parsing ? (
                <span className="text-[10.5px] text-muted-foreground">prepoznajem…</span>
              ) : usedAI ? (
                <Badge tone="blue">
                  <Sparkles className="h-3 w-3" /> AI dopunio
                </Badge>
              ) : null}
            </label>
            <textarea
              value={raw}
              onChange={(event) => setRaw(event.target.value)}
              rows={3}
              placeholder="Afan Kulaglic Brace Krso 15 Vogosca 062574122"
              className="w-full resize-none rounded-lg border bg-background px-2.5 py-2 text-[12.5px] leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
              autoFocus
            />
            <p className="mt-1 text-[10.5px] text-muted-foreground">
              Redoslijed nije obavezan. Telefon se sam svodi na lokalni format (062574122), a poštanski broj se traži u
              tabeli pošta.
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {ORDER.map((entry) => {
              const value = fields[entry.key];
              const isMissing = missing.includes(entry.key);
              return (
                <div key={entry.key}>
                  <label className="mb-0.5 flex items-center justify-between text-[11px] font-medium">
                    <span>
                      {entry.label}
                      {entry.hint ? <span className="ml-1 font-normal text-muted-foreground">({entry.hint})</span> : null}
                    </span>
                    <button
                      type="button"
                      onClick={() => copy(value, entry.label)}
                      disabled={!value}
                      className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
                      aria-label={`Kopiraj ${entry.label}`}
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  </label>
                  <input
                    value={value}
                    placeholder={entry.placeholder}
                    onChange={(event) => setFields({ ...fields, [entry.key]: event.target.value })}
                    className={
                      'h-8 w-full rounded-lg border bg-background px-2 text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                      (isMissing && !value ? 'border-[hsl(var(--warning))]/60' : '')
                    }
                  />
                </div>
              );
            })}
          </div>

          {streetCheck === 'yes' ? (
            <p className="rounded-lg border border-[hsl(var(--success))]/50 bg-[hsl(var(--success))]/[0.06] px-2 py-1.5 text-[10.5px] leading-relaxed">
              Ulica je potvrđena u tom gradu — ime i adresa su ispravno razdvojeni.
            </p>
          ) : null}

          {streetCheck === 'no' ? (
            <p className="rounded-lg border border-[hsl(var(--warning))]/50 bg-[hsl(var(--warning))]/[0.08] px-2 py-1.5 text-[10.5px] leading-relaxed">
              Ulica nije potvrđena u tom gradu. Adresa je ostala tačno kako si je upisao — provjeri naziv
              (moguće da je u mapi drugačiji, npr. „Ivana Gorana Kovačića").
            </p>
          ) : null}

          <div className="rounded-lg border bg-muted/30 p-2 text-[10.5px] leading-relaxed text-muted-foreground">
            Aplikacija <strong className="text-foreground">ne upisuje ništa u GigaHub</strong> — GigaHub je tuđi sistem i
            samo ga čitamo. Podatke zalijepi u GigaHub ručno.
          </div>
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Zatvori
          </Button>
          <a
            href={sku ? `https://gigahub.ba/article/${sku}/a` : 'https://gigahub.ba/admin/articles'}
            target="_blank"
            rel="noreferrer"
            title={sku ? 'Otvori artikal u skladištu (šifra = SKU)' : 'Otvori skladište (svi artikli)'}
            className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Skladište <ExternalLink className="h-3 w-3" />
          </a>
          <Button variant="primary" size="sm" onClick={() => copy(asLines, 'Sva polja')}>
            <Copy className="h-3.5 w-3.5" /> Kopiraj sve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
