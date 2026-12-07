/**
 * VEGAS's Color Curves settings (the OFX plug-in's "Property" parameter, a
 * base64 record), read into SandBox's Color Curves parameters.
 *
 * Layout (read from the corpus files: every record is exactly 20 + 104 × the
 * point count bytes, little-endian):
 *   u32 version (1), then four u32 point counts — the red, green, blue and
 *   alpha curves (the channel order is inferred: the preset "Blues and
 *   Yellows" inverts the third curve, "Negative Shadows" edits the first three
 *   alike and leaves the fourth straight);
 *   then each curve's points, 104 bytes each:
 *     f64 x, f64 y (0–255), u32 (point type and selection), u8[4] flags,
 *     in handle: f64 length share, f64 slope, f64 dx, f64 dy; u32, u32,
 *     out handle: f64 length share, f64 slope, f64 dx, f64 dy; u32, u32.
 * The handle offsets (dx, dy, in 0–255 units) are used as the Bézier
 * control points' offsets; the length share and slope are VEGAS's own
 * description of the same handle (dx = share × the neighbour's distance,
 * dy = dx × slope in the files checked) and are not needed. The u32 fields
 * look like selection state and are ignored.
 */

/** Base64 text to bytes (atob is in every browser and in Node). */
export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export interface DecodedCurves {
  /** Red, green, blue and alpha as stride-6 point lists over 0..1 (x, y, in dx, in dy, out dx, out dy). */
  curves: [number[], number[], number[], number[]];
  /** Points beyond SandBox's limit that were dropped (none in the corpus). */
  dropped: number;
}

const POINT = 104;
const MAX_POINTS = 32;

export function decodeColorCurves(property: string): DecodedCurves | null {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(property.replace(/\s/g, ''));
  } catch {
    return null;
  }
  if (bytes.length < 20) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 1) return null;
  const counts = [1, 2, 3, 4].map((i) => dv.getUint32(i * 4, true));
  if (counts.some((n) => n < 2 || n > 4096) || bytes.length !== 20 + POINT * counts.reduce((a, n) => a + n, 0)) return null;
  let o = 20;
  let dropped = 0;
  const curves = counts.map((n) => {
    const pts: number[][] = [];
    for (let k = 0; k < n; k++, o += POINT) {
      const f = (i: number) => dv.getFloat64(o + i, true);
      const v = [f(0), f(8), f(40), f(48), f(80), f(88)].map((x) => (Number.isFinite(x) ? x / 255 : 0));
      pts.push(v);
    }
    // At most 32 points: keep both ends and the first inner ones (reported).
    if (pts.length > MAX_POINTS) {
      dropped += pts.length - MAX_POINTS;
      pts.splice(MAX_POINTS - 1, pts.length - MAX_POINTS);
    }
    return pts.sort((a, b) => a[0] - b[0]).flat();
  }) as DecodedCurves['curves'];
  return { curves, dropped };
}
