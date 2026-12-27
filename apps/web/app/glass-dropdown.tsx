'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

export type DropdownOption = {
  value: string;
  label: string;
  badge?: string;
};

type GlassDropdownProps = {
  label: string;
  value: string;
  placeholder: string;
  options: DropdownOption[];
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  onChange: (value: string) => void;
};

export function GlassDropdown({
  label,
  value,
  placeholder,
  options,
  disabled = false,
  searchable = false,
  searchPlaceholder = 'Search…',
  onChange
}: GlassDropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selected = useMemo(
    () => options.find(opt => opt.value === value) ?? null,
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(opt => opt.label.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(-1);
      return;
    }
    const selIdx = options.findIndex(opt => opt.value === value);
    setActiveIndex(selIdx >= 0 ? selIdx : 0);
    if (searchable) {
      const id = window.setTimeout(() => searchRef.current?.focus(), 40);
      return () => window.clearTimeout(id);
    }
  }, [open, options, value, searchable]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useEffect(() => {
    if (!open || activeIndex < 0 || !listRef.current) return;
    const el = listRef.current.children[activeIndex] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  function selectOption(nextValue: string) {
    onChange(nextValue);
    setOpen(false);
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    if (disabled) return;
    if (!open && (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(idx => (filtered.length ? (idx + 1) % filtered.length : -1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(idx => (filtered.length ? (idx - 1 + filtered.length) % filtered.length : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = filtered[activeIndex];
      if (target) selectOption(target.value);
    }
  }

  return (
    <div className="field gdrop-field" ref={rootRef}>
      <span className="gdrop-label">{label}</span>
      <button
        type="button"
        className={'gdrop-trigger' + (open ? ' is-open' : '') + (disabled ? ' is-disabled' : '')}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => { if (!disabled) setOpen(prev => !prev); }}
        onKeyDown={handleKeyDown}
      >
        <span className={'gdrop-value' + (!selected ? ' is-placeholder' : '')}>
          {selected ? selected.label : placeholder}
          {selected?.badge && <span className="gdrop-badge">{selected.badge}</span>}
        </span>
        <span className="gdrop-chevron" aria-hidden="true">⌄</span>
      </button>

      {open && (
        <div className="gdrop-menu" role="listbox" aria-label={label}>
          {searchable && (
            <div className="gdrop-search-wrap">
              <input
                ref={searchRef}
                type="text"
                className="gdrop-search"
                value={query}
                onChange={e => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                aria-label={`Search ${label}`}
              />
            </div>
          )}
          <ul className="gdrop-list" ref={listRef}>
            {filtered.length === 0 ? (
              <li className="gdrop-empty">No matches found</li>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isActive = idx === activeIndex;
                return (
                  <li
                    key={opt.value}
                    role="option"
                    aria-selected={isSelected}
                    className={
                      'gdrop-option' +
                      (isSelected ? ' is-selected' : '') +
                      (isActive ? ' is-active' : '')
                    }
                    style={{ animationDelay: `${Math.min(idx * 18, 220)}ms` }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => selectOption(opt.value)}
                  >
                    <span className="gdrop-opt-label">
                      {opt.label}
                      {opt.badge && <span className="gdrop-badge">{opt.badge}</span>}
                    </span>
                    {isSelected && <span className="gdrop-check" aria-hidden="true">✓</span>}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
