/**
 * 0.2.3 compatibility research: names established from the VegTips Video FX
 * list (names only, nothing mapped), identities that stay as they were, and
 * the measured layout facts of the legacy Deform records in the private corpus
 * (skipped when the corpus is not present).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { videoFxIdentity } from '../src/core/veg/catalog.ts';
import { readVeg } from '../src/core/veg/read.ts';

test('VegTips names: legacy VEGAS and NewBlue classes are named from the list; a name alone never maps one', () => {
  const cases: [string, string][] = [
    ['C3062BE8-E69D-11D1-9AA9-00A0C99B12C5', 'Threshold (legacy)'],
    ['ec1a2314-0c38-11d2-9aac-00a0c99b12c5', 'Wave (legacy)'],
    ['11C9191D-D44C-4FE9-85BB-3FE627BB4661', 'NewBlue Motion Blur (legacy)'],
    ['DBB1EF99-3DEB-4BBA-8461-A4226CACB4C5', 'NewBlue Dream Glow (legacy)'],
    ['A0EA25A6-851F-481D-ABE4-9359422497C2', 'Displacement Map (legacy compositor)'],
  ];
  for (const [guid, name] of cases) {
    const id = videoFxIdentity('legacy', guid);
    assert.equal(id.name, name);
    // 0.2.4: classes VEGAS Pro 18 lists under their own GUID (the owner's inventory) are 'host'.
    assert.ok(id.source === 'list' || id.source === 'host', name);
    // 0.2.5: Threshold and Wave are mapped by their record layouts, which the identity states; nothing is mapped by its name.
    if (id.sandbox) assert.ok(id.evidence && !/NewBlue|Displacement/.test(name), `${name} must not be mapped from a name alone`);
    else assert.match(name, /NewBlue|Displacement/);
  }
});

test('identities the list does not establish stay as they were', () => {
  assert.equal(videoFxIdentity('legacy', '8DBE8301-D9A5-4FD5-8901-1D8BF4D3A6C0').source, 'inferred');
  // 0.2.6: VEGAS's render of 57 events draws this class as Invert.
  assert.equal(videoFxIdentity('legacy', 'C3062BE7-E69D-11D1-9AA9-00A0C99B12C5').source, 'host');
  // 0.2.4: F32240A5 is Newsprint by VEGAS Pro 18's conversion; 0.2.5 reads its record.
  const news = videoFxIdentity('legacy', 'F32240A5-0996-475C-973A-BFCCF166E472');
  assert.equal(news.name, 'Newsprint (legacy)');
  assert.equal(news.source, 'host');
  assert.equal(news.sandbox, 'newsprint-2');
  for (const guid of ['2246E033-7543-42B7-AE6C-AF60237216FA', '4F0EAA90-82B6-11D8-9DB5-000000000000', '8EFD2490-1362-4EE2-90F1-158ED2EA24AC']) {
    const id = videoFxIdentity('legacy', guid);
    assert.equal(id.source, 'unknown');
    assert.match(id.name, /^Unidentified video plug-in/);
  }
  const deform = videoFxIdentity('legacy', 'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538');
  assert.equal(deform.name, 'Deform (legacy)');
  assert.equal(deform.sandbox, 'deform-2');
});

const DIR = new URL('./e2e/media/veg/', import.meta.url);
const FILES = ['THE EPICNESS OF FLIPPY VEG FILE.veg', 'X Goes Crazy.veg'].map((n) => new URL(encodeURIComponent(n), DIR));

test('legacy Deform records: 112 bytes, one keyframe at 0 holding the values, ten 16-bit-quantized controls (layout facts only)', { skip: !FILES.every(existsSync) && 'private fixtures not present' }, () => {
  let records = 0;
  let zeroSettings = 0;
  for (const file of FILES) {
    const doc = readVeg(new Uint8Array(readFileSync(file)));
    const all = [...doc.outputFx, ...doc.tracks.flatMap((t) => t.effects), ...doc.tracks.flatMap((t) => t.events.flatMap((e) => e.effects))];
    for (const fx of all) {
      if (fx.plugin.toUpperCase() !== 'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538') continue;
      records++;
      assert.equal(fx.data?.length, 112);
      assert.equal(fx.nativeKeys.length, 1, 'every instance has exactly one keyframe');
      assert.equal(fx.nativeKeys[0].time, 0n);
      for (const d of [fx.data!, fx.nativeKeys[0].data]) {
        assert.equal(d.length, 112);
        const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
        assert.equal(v.getBigUint64(8, true), 1n, 'word 1 is the integer 1 in every record');
        assert.equal(v.getBigUint64(16, true), 0n);
        for (const i of [0, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
          const x = v.getFloat64(i * 8, true);
          const n = x * 32767.5 + 32767.5;
          assert.ok(x >= -1 && x <= 1, `slot ${i} in −1…1`);
          if (x !== 0) assert.ok(Math.abs(n - Math.round(n)) < 1e-6, `slot ${i} = (n − 32767.5) / 32767.5 for an integer n (${x})`);
        }
      }
      if (new Uint8Array(fx.data!.buffer, fx.data!.byteOffset, 112).every((b, i) => b === 0 || (i >= 8 && i < 16))) zeroSettings++;
    }
  }
  assert.equal(records, 687);
  // Most records keep all-zero settings and carry their values only in the keyframe.
  assert.ok(zeroSettings > 400, `${zeroSettings} records with zero settings`);
});
