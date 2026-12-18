/** Saving and choosing small text files (settings backups, diagnostics): a save picker where the browser has one, a download otherwise. */

import { h } from './dom.ts';

type SavePicker = (o: object) => Promise<FileSystemFileHandle>;

/** Writes `text` to a file the person chooses (or downloads it); false when they cancelled. */
export async function saveTextFile(name: string, text: string, description: string, ext: string, mime = 'application/json'): Promise<boolean> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (picker) {
    let handle: FileSystemFileHandle;
    try { handle = await picker({ suggestedName: name, types: [{ description, accept: { [mime]: [ext] } }] }); } catch (e) {
      if ((e as DOMException).name === 'AbortError') return false;
      throw e;
    }
    const w = await handle.createWritable();
    try { await w.write(text); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
    return true;
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return true;
}

/** The text of a file the person picks (from their click), or null when they cancel. */
export function chooseTextFile(accept: string): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept });
    input.addEventListener('change', () => { const f = input.files?.[0]; if (!f) resolve(null); else f.text().then(resolve, () => resolve(null)); });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
