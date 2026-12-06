'use client';

import * as React from 'react';
import { ClipboardList, ExternalLink, PackageX, RotateCcw, Truck, Undo2 } from 'lucide-react';
import { NewShipmentDialog } from '@/components/shipments/new-shipment-dialog';

type Tile = {
  key: string;
  label: string;
  description: string;
  icon: React.ReactNode;
  /** Žuta pločica sa plavom ikonicom = glavna akcija. */
  accent?: boolean;
  disabled?: boolean;
  onClick?: () => void;
};

export default function ShipmentsPage() {
  const [open, setOpen] = React.useState(false);
  const [productName, setProductName] = React.useState<string | null>(null);
  const [sku, setSku] = React.useState<string | null>(null);

  // Dolazak sa taba Proizvodi: /posiljke?nova=1&proizvod=...
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('nova') === '1') setOpen(true);
    setProductName(params.get('proizvod'));
    setSku(params.get('sku'));
  }, []);

  const tiles: Tile[] = [
    {
      key: 'list',
      label: 'Pošiljke',
      description: 'Pregled pošiljki vodi se u GigaHubu.',
      icon: <ClipboardList className="h-7 w-7" />,
      disabled: true,
    },
    {
      key: 'new',
      label: 'Nova pošiljka',
      description: 'Zalijepi podatke kupca — polja se popune sama.',
      icon: <Truck className="h-9 w-9" />,
      accent: true,
      onClick: () => setOpen(true),
    },
    {
      key: 'complaints',
      label: 'Reklamacije',
      description: 'Otvara se u GigaHubu.',
      icon: <PackageX className="h-7 w-7" />,
      disabled: true,
    },
    {
      key: 'returns',
      label: 'Povrati',
      description: 'Otvara se u GigaHubu.',
      icon: <RotateCcw className="h-7 w-7" />,
      disabled: true,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-[1100px] px-3 py-5 sm:px-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Pošiljke</h1>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            Priprema podataka za unos u GigaHub. Aplikacija ništa ne upisuje u GigaHub — samo čita i priprema.
          </p>
        </div>
        <a
          href="https://gigahub.ba/admin/articles"
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          Skladište <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {/* --- pločice kao na GigaHubu --- */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <button
            key={tile.key}
            type="button"
            onClick={tile.onClick}
            disabled={!tile.onClick}
            title={tile.label}
            className={
              'group flex aspect-square flex-col items-center justify-center gap-2 rounded-2xl border p-3 text-center transition-all ' +
              (tile.accent
                ? 'border-amber-400 bg-amber-400 text-blue-900 shadow-sm hover:-translate-y-0.5 hover:shadow-lift'
                : 'border-border bg-surface text-muted-foreground ' + (tile.disabled ? 'cursor-not-allowed opacity-55' : 'hover:bg-muted'))
            }
          >
            <span className={tile.accent ? 'text-blue-700' : 'text-muted-foreground'}>{tile.icon}</span>
            <span className={'text-[12.5px] font-semibold leading-tight ' + (tile.accent ? 'text-blue-900' : '')}>
              {tile.label}
            </span>
            <span className={'text-[10.5px] leading-tight ' + (tile.accent ? 'text-blue-900/80' : 'text-muted-foreground')}>
              {tile.description}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-4 rounded-xl border bg-muted/30 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
        <p className="font-medium text-foreground/80">Kako radi „Nova pošiljka"</p>
        <p className="mt-0.5">
          Zalijepiš jedan red, npr. <span className="font-mono">Afan Kulaglic Brace Krso 15 Vogosca 062574122</span>. Alat
          prepozna <strong>ime i prezime, telefon, ulicu, grad i poštanski broj</strong> (poštanski broj iz zvanične tabele
          pošta), a telefon svede na lokalni format <span className="font-mono">062574122</span>. Dostavu upišeš sam.
          Zatim kopiraš polja u GigaHub — jedno po jedno ili sve odjednom.
        </p>
        <p className="mt-1 flex items-center gap-1">
          <Undo2 className="h-3 w-3" /> Isto dugme postoji na svakom proizvodu u tabu <strong>Proizvodi</strong>.
        </p>
      </div>

      <NewShipmentDialog open={open} onOpenChange={setOpen} productName={productName} sku={sku} />
    </div>
  );
}
