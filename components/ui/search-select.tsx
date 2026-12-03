'use client';

import * as React from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SearchSelectOption {
  value: string;
  label: string;
  /** Dodatak u zagradi, npr. broj artikala u kategoriji. */
  hint?: string;
}

/**
 * Padajuća lista koja se može pretraživati. Kuca se dio naziva („komod") i
 * ostaju samo stavke koje ga sadrže — za kategorije sa 200+ naziva i za
 * sortiranje, da se ne traži ručno u dugoj listi.
 */
export function SearchSelect({
  value,
  options,
  onChange,
  placeholder = 'Odaberi…',
  searchPlaceholder = 'Traži…',
  icon,
  emptyLabel = 'Nema rezultata',
  className,
  menuClassName,
}: {
  value: string;
  options: SearchSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  icon?: React.ReactNode;
  emptyLabel?: string;
  className?: string;
  menuClassName?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [term, setTerm] = React.useState('');
  const wrapRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const current = options.find((option) => option.value === value);
  const needle = term.trim().toLowerCase();
  const filtered = needle
    ? options.filter((option) => option.label.toLowerCase().includes(needle) || (option.hint ?? '').toLowerCase().includes(needle))
    : options;

  return (
    <div ref={wrapRef} className={cn('relative', className)}>
      <button
        type="button"
        onClick={() => {
          setOpen((previous) => !previous);
          setTerm('');
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="inline-flex h-9 w-full items-center gap-1.5 rounded-lg border bg-background pl-2 pr-7 text-[12px] transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {icon ? <span className="text-muted-foreground">{icon}</span> : null}
        <span className={cn('truncate', !current && 'text-muted-foreground')}>{current?.label ?? placeholder}</span>
        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      </button>

      {open ? (
        <div
          className={cn(
            'absolute left-0 top-[calc(100%+4px)] z-50 w-[min(320px,80vw)] overflow-hidden rounded-lg border bg-background shadow-lift',
            menuClassName,
          )}
        >
          <div className="relative border-b p-1.5">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              autoFocus
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder={searchPlaceholder}
              className="h-8 w-full rounded-md border bg-surface/60 pl-8 pr-2 text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <ul role="listbox" className="max-h-[260px] overflow-y-auto p-1">
            {filtered.length ? (
              filtered.map((option) => (
                <li key={option.value}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={option.value === value}
                    onClick={() => {
                      onChange(option.value);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-muted',
                      option.value === value && 'bg-primary/10 font-medium',
                    )}
                  >
                    <Check
                      className={cn('h-3 w-3 shrink-0', option.value === value ? 'opacity-100' : 'opacity-0')}
                    />
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {option.hint ? (
                      <span className="shrink-0 text-[10.5px] text-muted-foreground">{option.hint}</span>
                    ) : null}
                  </button>
                </li>
              ))
            ) : (
              <li className="px-2 py-3 text-center text-[11.5px] text-muted-foreground">{emptyLabel}</li>
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
