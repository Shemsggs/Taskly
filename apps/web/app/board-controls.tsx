'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Archive, ChevronDown, Ellipsis, SquareArrowOutUpRight } from 'lucide-react';

export function CardActions({ title, disabled, onOpen, onArchive }: {
  title: string; disabled: boolean; onOpen: () => void; onArchive: () => void;
}) {
  function close(event: React.MouseEvent<HTMLButtonElement>, action: () => void) {
    const menu = event.currentTarget.closest('details');
    if (menu) menu.open = false;
    action();
  }
  return <details className="card-actions" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={(event) => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary className="icon-button" aria-label={`Actions for ${title}`}><Ellipsis size={17} aria-hidden /></summary>
    <div className="board-filter-options">
      <button className="text-button" type="button" onClick={(event) => close(event, onOpen)}><SquareArrowOutUpRight size={15} aria-hidden />Open details</button>
      <button className="text-button" type="button" disabled={disabled} onClick={(event) => close(event, onArchive)}><Archive size={15} aria-hidden />Archive task</button>
    </div>
  </details>;
}

export function SlidingSelection<T extends string>({ as: Element, label, className, options, value, onChange }: {
  as: 'nav' | 'div';
  label: string;
  className: string;
  options: readonly { id: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const group = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = group.current;
    const active = element?.querySelector('button[aria-pressed="true"]');
    if (!(active instanceof HTMLButtonElement) || !element) return;
    function position() {
      if (!(active instanceof HTMLButtonElement) || !element) return;
      element.style.setProperty('--active-x', `${active.offsetLeft}px`);
      element.style.setProperty('--active-y', `${active.offsetTop}px`);
      element.style.setProperty('--active-width', `${active.offsetWidth}px`);
      element.style.setProperty('--active-height', `${active.offsetHeight}px`);
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(element);
    observer.observe(active);
    return () => observer.disconnect();
  }, [value]);
  return <Element ref={(element) => { group.current = element; }} aria-label={label}
    role={Element === 'div' ? 'group' : undefined} className={`${className} sliding-selection`}>
    <span className="selection-indicator" aria-hidden="true" />
    {options.map(({ id, label, icon }) => <button key={id} type="button" className="secondary"
      aria-pressed={id === value} onClick={() => onChange(id)}>{icon}{label}</button>)}
  </Element>;
}

export function BoardFilter({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = options.find((item) => item.value === value)?.label ?? 'All';
  return <div className="board-filter" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={(event) => {
    if (event.key === 'Escape' && open) { setOpen(false); trigger.current?.focus(); }
  }}>
    <button ref={trigger} className="secondary board-filter-trigger" type="button"
      aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <span>{label}: {selected}</span><ChevronDown size={15} aria-hidden />
    </button>
    <div className="board-filter-options" id={id} hidden={!open} role="group" aria-label={`${label} options`}>
      {[{ value: '', label: 'All' }, ...options].map((item) => <button key={item.value} className="text-button" type="button"
        aria-pressed={item.value === value} onClick={() => { onChange(item.value); setOpen(false); trigger.current?.focus(); }}>
        {item.label}
      </button>)}
    </div>
  </div>;
}
