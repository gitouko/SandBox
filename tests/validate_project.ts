/**
 * Validates saved project files the way SandBox opens them, for the browser
 * checks: `node tests/validate_project.ts file.sbx...` prints, per file, "ok"
 * or where reopening differs from what was saved (exit code 1 on any problem).
 */
import { readFileSync } from 'node:fs';
import { parseProjectFile } from '../src/core/projectFile.ts';
import { normalizeCompositing } from '../src/core/compositing.ts';

const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
function firstDiff(a: unknown, b: unknown, path = ''): string | null {
  if (canon(a) === canon(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return `${path}: reopened ${canon(a)?.slice(0, 300)} / saved ${canon(b)?.slice(0, 300)}`;
}

let bad = 0;
for (const file of process.argv.slice(2)) {
  try {
    const text = readFileSync(file, 'utf8');
    const saved = JSON.parse(text).project;
    const { project } = parseProjectFile(text);
    const d = firstDiff(JSON.parse(JSON.stringify(project)), saved);
    const n = canon(normalizeCompositing(project.tracks)) === canon(project.tracks);
    if (d || !n) { bad++; console.log(`${file}: ${d ?? 'compositing depths not normalized'}`); } else console.log(`${file}: ok`);
  } catch (e) {
    bad++;
    console.log(`${file}: ${(e as Error).message}`);
  }
}
process.exit(bad ? 1 : 0);
