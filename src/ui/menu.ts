/** Context and drop-down menus with keyboard navigation. */

import { h } from './dom.ts';

export interface MenuItem {
  label: string;
  run: () => void;
  key?: string;
  disabled?: boolean;
  checked?: boolean;
  /** Called while the item is hovered or focused: a live preview of choosing it. */
  preview?: () => void;
  /** Hover help. */
  title?: string;
}

export interface MenuOptions {
  /** Called when the menu closes, before a chosen item runs (withdraws hover previews). */
  onClose?: () => void;
}

let open: { el: HTMLElement; close: () => void } | null = null;

export function closeMenu(): void {
  open?.close();
}

export function showMenu(x: number, y: number, items: (MenuItem | null)[], owner?: HTMLElement, opts: MenuOptions = {}): void {
  closeMenu();
  const buttons: HTMLButtonElement[] = [];
  const el = h('div', { class: 'menu', role: 'menu' }, ...items.map((item) => {
    if (!item) return h('div', { class: 'menu-sep', role: 'separator' });
    const b = h('button', { class: 'menu-item', role: 'menuitem', type: 'button', disabled: item.disabled, title: item.title },
      h('span', { class: 'menu-check' }, item.checked ? '✓' : ''),
      h('span', { class: 'menu-label' }, item.label),
      h('span', { class: 'menu-key' }, item.key ?? ''),
    );
    b.addEventListener('click', () => { closeMenu(); item.run(); });
    if (item.preview) {
      b.addEventListener('pointerenter', item.preview);
      b.addEventListener('focus', item.preview);
    }
    buttons.push(b);
    return b;
  }));
  document.body.append(el);
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.min(x, window.innerWidth - r.width - 4)}px`;
  el.style.top = `${Math.min(y, window.innerHeight - r.height - 4)}px`;
  const enabled = () => buttons.filter((b) => !b.disabled);
  const onKey = (e: KeyboardEvent) => {
    const list = enabled();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); owner?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else return;
    e.stopPropagation();
  };
  const onDown = (e: PointerEvent) => { if (!el.contains(e.target as Node) && e.target !== owner) closeMenu(); };
  const close = () => {
    opts.onClose?.();
    el.remove();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('blur', close);
    open = null;
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('blur', close);
  open = { el, close };
  enabled()[0]?.focus({ preventScroll: true });
}
