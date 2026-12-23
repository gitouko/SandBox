/** Context and drop-down menus with keyboard navigation and one level of submenus. */

import { h, setFieldMenu } from './dom.ts';

export interface MenuItem {
  label: string;
  /** Not called for an item with a submenu. */
  run: () => void;
  key?: string;
  disabled?: boolean;
  checked?: boolean;
  /** Called while the item is hovered or focused: a live preview of choosing it. */
  preview?: () => void;
  /** Hover help. */
  title?: string;
  /** Opens a submenu (hover, click, Right arrow) instead of running. */
  items?: (MenuItem | null)[];
}

export interface MenuOptions {
  /** Called when the menu closes, before a chosen item runs (withdraws hover previews). */
  onClose?: () => void;
}

let open: { el: HTMLElement; close: () => void } | null = null;
/** The press outside the last menu that closed it. */
let dismissedBy: Event | null = null;

/** Whether `e` is the press that closed a menu: it closes the menu and does nothing else where a tap is decided on release. */
export const closedMenu = (e: Event): boolean => e === dismissedBy;

export function closeMenu(): void {
  open?.close();
}

interface Level { el: HTMLElement; buttons: HTMLButtonElement[]; parent: HTMLButtonElement | null }

setFieldMenu((x, y, items) => showMenu(x, y, items));

export function showMenu(x: number, y: number, items: (MenuItem | null)[], owner?: HTMLElement, opts: MenuOptions = {}): void {
  closeMenu();
  let sub: Level | null = null;
  const closeSub = () => { sub?.el.remove(); sub = null; };

  const build = (list: (MenuItem | null)[], isSub: boolean): Level => {
    const buttons: HTMLButtonElement[] = [];
    const el = h('div', { class: `menu${isSub ? ' submenu' : ''}`, role: 'menu' }, ...list.map((item) => {
      if (!item) return h('div', { class: 'menu-sep', role: 'separator' });
      const b = h('button', { class: 'menu-item', role: 'menuitem', type: 'button', disabled: item.disabled, title: item.title, 'aria-haspopup': item.items ? 'true' : undefined },
        h('span', { class: 'menu-check' }, item.checked ? '✓' : ''),
        h('span', { class: 'menu-label' }, item.label),
        h('span', { class: 'menu-key' }, item.items ? '▸' : item.key ?? ''),
      );
      if (item.items) {
        const show = (focus: boolean) => {
          if (sub?.parent === b) { if (focus) sub.buttons.find((x) => !x.disabled)?.focus(); return; }
          closeSub();
          const lvl = build(item.items!, true);
          lvl.parent = b;
          document.body.append(lvl.el);
          const r = b.getBoundingClientRect();
          const s = lvl.el.getBoundingClientRect();
          const left = r.right + s.width + 4 <= window.innerWidth ? r.right : Math.max(4, r.left - s.width);
          lvl.el.style.left = `${left}px`;
          lvl.el.style.top = `${Math.max(4, Math.min(r.top - 4, window.innerHeight - s.height - 4))}px`;
          sub = lvl;
          if (focus) lvl.buttons.find((x) => !x.disabled)?.focus();
        };
        b.addEventListener('click', () => show(true));
        b.addEventListener('pointerenter', () => show(false));
      } else {
        b.addEventListener('click', () => { closeMenu(); item.run(); });
        if (!isSub) b.addEventListener('pointerenter', closeSub);
      }
      if (item.preview) {
        b.addEventListener('pointerenter', item.preview);
        b.addEventListener('focus', item.preview);
      }
      buttons.push(b);
      return b;
    }));
    return { el, buttons, parent: null };
  };

  const main = build(items, false);
  document.body.append(main.el);
  const r = main.el.getBoundingClientRect();
  main.el.style.left = `${Math.min(x, window.innerWidth - r.width - 4)}px`;
  // A menu taller than the window fills it and scrolls (styles.css).
  main.el.style.top = `${Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`;
  main.el.addEventListener('scroll', closeSub);
  const onKey = (e: KeyboardEvent) => {
    const active = document.activeElement as HTMLButtonElement;
    const level: Level = sub && sub.el.contains(active) ? sub : main;
    const list = level.buttons.filter((b) => !b.disabled);
    const i = list.indexOf(active);
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); owner?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'ArrowRight' && level === main && active?.getAttribute('aria-haspopup')) { e.preventDefault(); active.click(); }
    else if (e.key === 'ArrowLeft' && level !== main) { e.preventDefault(); const p = level.parent; closeSub(); p?.focus(); }
    else return;
    e.stopPropagation();
  };
  const onDown = (e: PointerEvent) => {
    const t = e.target as Node;
    if (!main.el.contains(t) && !sub?.el.contains(t) && t !== owner) { dismissedBy = e; closeMenu(); }
  };
  const close = () => {
    opts.onClose?.();
    closeSub();
    main.el.remove();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('blur', close);
    open = null;
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('blur', close);
  open = { el: main.el, close };
  main.buttons.find((b) => !b.disabled)?.focus({ preventScroll: true });
}
