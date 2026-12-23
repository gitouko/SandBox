/** The frame steps of the transports: one frame; held or right-clicked, the longer steps the keyboard has with Shift (0.3.4). */

import type { App } from '../app.ts';
import { iconButton } from './dom.ts';
import { showMenu } from './menu.ts';

export function stepButton(app: App, dir: -1 | 1, title: string): HTMLButtonElement {
  const b = iconButton(dir < 0 ? 'prev' : 'next', `${title}; right-click or hold for longer steps`, () => app.step(dir));
  b.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const { rate } = app.project.settings;
    const second = Math.round(rate.num / rate.den);
    const to = dir < 0 ? 'Back' : 'On';
    showMenu(e.clientX, e.clientY, [
      { label: `10 Frames ${to}`, key: dir < 0 ? 'Shift+Left' : 'Shift+Right', run: () => app.step(10 * dir) },
      { label: `1 Second ${to}`, run: () => app.step(second * dir) },
      { label: `10 Seconds ${to}`, run: () => app.step(10 * second * dir) },
    ]);
  });
  return b;
}
