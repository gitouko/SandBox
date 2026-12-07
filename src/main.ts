/** Entry point: checks browser capabilities and opens the workspace. */

import './styles.css';
import { App } from './app.ts';
import { h } from './ui/dom.ts';
import { Workspace } from './ui/workspace.ts';
import { mixInto, neededAudio } from './audio/mixer.ts';
import { moveEvents, setAssetEffects } from './core/edit.ts';
import { createEffect } from './core/effects.ts';
import { recoverableCount } from './core/veg/recover.ts';
import { settingsDialog } from './ui/dialogs.ts';

function missingCapabilities(): string[] {
  const missing: string[] = [];
  if (typeof VideoDecoder === 'undefined' || typeof AudioDecoder === 'undefined') missing.push('WebCodecs (video and audio decoding)');
  if (!document.createElement('canvas').getContext('webgl2')) missing.push('WebGL 2 (GPU compositing)');
  if (typeof AudioWorkletNode === 'undefined') missing.push('AudioWorklet (audio playback)');
  if (typeof OffscreenCanvas === 'undefined') missing.push('OffscreenCanvas');
  if (!window.isSecureContext) missing.push('a secure origin (https:// or localhost)');
  return missing;
}

function boot(): void {
  const missing = missingCapabilities();
  if (missing.length) {
    document.body.append(h('main', { class: 'unsupported' },
      h('h1', {}, 'SandBox cannot run in this browser'),
      h('p', {}, 'It needs:'),
      h('ul', {}, ...missing.map((m) => h('li', {}, m))),
      h('p', {}, 'Use a current version of Chrome or Edge on desktop.'),
    ));
    return;
  }
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const app = new App(canvas);
  const workspace = new Workspace(app);
  document.body.append(workspace.el);
  app.player.requestRender();
  void workspace.offerRecovery();
  // Exposed for automated end-to-end checks; not an API.
  (window as unknown as { sandbox: unknown }).sandbox = { app, workspace, mixer: { mixInto, neededAudio }, edit: { moveEvents, setAssetEffects }, effects: { createEffect }, recover: { recoverableCount }, dialogs: { settingsDialog: () => settingsDialog(app) } };
}

boot();
