/**
 * 0.2.6's video effects on the GPU: a fragment shader for every `run` of `core/effects026.ts`,
 * whose CPU functions these mirror step by step. Each is compiled when it is first used.
 * Positions are frame pixels from the top left, `u_scale` render pixels per frame pixel.
 */
const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D u_in0;
uniform sampler2D u_in1;
uniform sampler2D u_in2;
uniform sampler2D u_in3;
uniform sampler2D u_in4;
uniform sampler2D u_table;
uniform float u_scale;
uniform vec2 u_frame;
uniform float u_p[40];
out vec4 o;
const float PI = 3.14159265358979;
#define W u_frame.x
#define H u_frame.y
vec4 tap(sampler2D t, vec2 q) { vec2 s = u_frame * u_scale; return texture(t, clamp(q * u_scale, vec2(0.5), s - 0.5) / vec2(textureSize(t, 0))); }
vec4 over(sampler2D t, vec2 p) {
  vec2 q = p * u_scale, s = u_frame * u_scale;
  vec2 k = clamp(q + 0.5, 0.0, 1.0) * clamp(s - q + 0.5, 0.0, 1.0);
  return k.x * k.y <= 0.0 ? vec4(0.0) : tap(t, p) * (k.x * k.y);
}
vec4 own(sampler2D t) { return texelFetch(t, ivec2(gl_FragCoord.xy), 0); }
vec4 row(int i) { return texelFetch(u_table, ivec2(i & 1023, i >> 10), 0); }
vec4 straight(vec4 c) { return c.a > 1e-6 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 premul(vec3 c, float a) { return vec4(clamp(c, 0.0, 1.0) * a, a); }
float luma(vec3 c) { return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b; }
float hash3(int x, int y, int z) {
  uint h = (uint(x) * 0x8da6b343u) ^ (uint(y) * 0xd8163841u) ^ (uint(z) * 0xcb1ab31fu);
  h = (h ^ (h >> 16)) * 0x7feb352du;
  h = (h ^ (h >> 15)) * 0x846ca68bu;
  h = h ^ (h >> 16);
  return float(h) / 4294967296.0;
}
vec3 yuv(vec3 c) { float y = luma(c); return vec3(y, 0.492111 * (c.b - y), 0.877283 * (c.r - y)); }
vec3 fromYuv(vec3 c) { float r = c.x + c.z / 0.877283, b = c.x + c.y / 0.492111; return vec3(r, (c.x - 0.299 * r - 0.114 * b) / 0.587, b); }
vec3 toLight(vec3 v) { return mix(v / 12.92, pow(max(vec3(0.0), (v + 0.055) / 1.055), vec3(2.4)), step(vec3(0.0404500001), v)); }
vec3 toValue(vec3 v) { return mix(v * 12.92, 1.055 * pow(max(vec3(0.0), v), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.00313080001), v)); }
vec3 lab(vec3 c) {
  vec3 l = toLight(c);
  vec3 t = vec3(dot(l, vec3(0.4124564, 0.3575761, 0.1804375)) / 0.95047, dot(l, vec3(0.2126729, 0.7151522, 0.072175)), dot(l, vec3(0.0193339, 0.119192, 0.9503041)) / 1.08883);
  vec3 f = mix((24389.0 / 27.0 * t + 16.0) / 116.0, pow(max(vec3(0.0), t), vec3(1.0 / 3.0)), step(vec3(216.0 / 24389.0), t));
  return vec3(116.0 * f.y - 16.0, 500.0 * (f.x - f.y), 200.0 * (f.y - f.z));
}
vec3 fromLab(vec3 c) {
  float fy = (c.x + 16.0) / 116.0;
  vec3 f = vec3(fy + c.y / 500.0, fy, fy - c.z / 200.0);
  vec3 t = mix((116.0 * f - 16.0) * 27.0 / 24389.0, f * f * f, step(vec3(6.0 / 29.0), f)) * vec3(0.95047, 1.0, 1.08883);
  return toValue(vec3(dot(t, vec3(3.2404542, -1.5371385, -0.4985314)), dot(t, vec3(-0.969266, 1.8760108, 0.041556)), dot(t, vec3(0.0556434, -0.2040259, 1.0572252))));
}
vec3 hsl(vec3 c) {
  float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)), l = (hi + lo) * 0.5, d = hi - lo;
  if (l <= 0.0 || d <= 0.0) return vec3(0.0, 0.0, l);
  float s = d / (l > 0.5 ? 2.0 - hi - lo : hi + lo);
  float h = c.r == hi ? (c.g - c.b) / d : c.g == hi ? 2.0 + (c.b - c.r) / d : 4.0 + (c.r - c.g) / d;
  return vec3((h < 0.0 ? h + 6.0 : h) / 6.0, s, l);
}
vec3 fromHsl(vec3 c) {
  float q = c.z > 0.5 ? c.z + c.y - c.z * c.y : (c.y + 1.0) * c.z;
  if (q <= 0.0) return vec3(0.0);
  float p = 2.0 * c.z - q;
  vec3 x = mod(vec3(5.0, 3.0, 1.0) + fract(c.x) * 6.0, 6.0);
  return p + (q - p) * clamp(min(x, 4.0 - x), 0.0, 1.0);
}
vec3 hueOf(float deg) { vec3 x = mod(deg - vec3(0.0, 120.0, 240.0) + 180.0, 360.0) - 180.0; return clamp(2.0 - abs(x) / 60.0, 0.0, 1.0); }
float tone(float type, float i) { return type < 0.5 ? i * (2.0 - i) : type < 1.5 ? 4.0 * i * (1.0 - i) : type < 2.5 ? 1.0 - i * i : 1.0; }
vec4 binomial(vec2 p) {
  vec4 a = vec4(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) a += tap(u_in0, p + vec2(float(i), float(j))) * (float((2 - abs(i)) * (2 - abs(j))) / 16.0);
  return a;
}
// The Mask group of Glint and Rays; its numbers start at u_p[b].
float maskAt(int b, vec2 q) {
  vec2 d2 = q - vec2(u_p[b + 5], u_p[b + 6]);
  vec2 r = vec2(u_p[b + 7] * d2.x + u_p[b + 8] * d2.y, u_p[b + 7] * d2.y - u_p[b + 8] * d2.x);
  float kind = u_p[b + 1], d;
  vec2 hs = vec2(u_p[b + 2], u_p[b + 3]);
  if (kind < 0.5) { vec2 k = abs(r) - (hs - u_p[b + 4]); d = length(max(k, 0.0)) + min(max(k.x, k.y), 0.0) - u_p[b + 4]; }
  else if (kind < 1.5) d = abs(r.y) - hs.y;
  else if (kind < 2.5) d = r.x - u_p[b + 11];
  else { vec2 e = max(hs, vec2(1e-3)); d = (length(r / e) - 1.0) * min(e.x, e.y); }
  float soft = max(0.5, u_p[b + 9]);
  return 1.0 - u_p[b + 10] * (1.0 - clamp((soft - d) / (2.0 * soft), 0.0, 1.0));
}
`;

/** Wraps a body that turns the straight color `s.rgb` into `c`. */
const COLOR = (body: string, before = '') => `${before}
void main() {
  vec4 s = straight(own(u_in0));
  if (s.a <= 0.0) { o = vec4(0.0); return; }
  vec3 c = s.rgb;
  ${body}
  o = premul(c, s.a);
}`;
/** Wraps a body that sets `o` for the place `p`. */
const MAIN = (body: string, before = '') => `${before}
void main() {
  vec2 p = gl_FragCoord.xy / u_scale;
  ${body}
}`;

const EXTREME = (body: string) => MAIN(`
  float s = u_p[2];
  vec4 a = own(u_in0) * s;
  ${body}
  o = a * s;`);

const LUT = `
vec4 cell(vec3 q, float n) { return row(int(q.z * n * n + q.y * n + q.x + 0.5)); }
vec3 look(vec3 c) {
  float n = u_p[0];
  vec3 p = clamp((c - vec3(u_p[4], u_p[5], u_p[6])) / (vec3(u_p[7], u_p[8], u_p[9]) - vec3(u_p[4], u_p[5], u_p[6])), 0.0, 1.0) * (n - 1.0);
  vec3 b = min(vec3(n - 2.0), floor(p)), f = p - b;
  if (u_p[1] < 2.0) return vec3(mix(row(int(b.x)).r, row(int(b.x) + 1).r, f.x), mix(row(int(b.y)).g, row(int(b.y) + 1).g, f.y), mix(row(int(b.z)).b, row(int(b.z) + 1).b, f.z));
  if (u_p[2] < 0.5) {
    vec3 a0 = mix(mix(cell(b, n).rgb, cell(b + vec3(1, 0, 0), n).rgb, f.x), mix(cell(b + vec3(0, 1, 0), n).rgb, cell(b + vec3(1, 1, 0), n).rgb, f.x), f.y);
    vec3 a1 = mix(mix(cell(b + vec3(0, 0, 1), n).rgb, cell(b + vec3(1, 0, 1), n).rgb, f.x), mix(cell(b + vec3(0, 1, 1), n).rgb, cell(b + vec3(1, 1, 1), n).rgb, f.x), f.y);
    return mix(a0, a1, f.z);
  }
  // Tetrahedral: from one corner to the opposite along the axes, the largest share first.
  vec3 first = f.r >= f.g ? (f.r >= f.b ? vec3(1, 0, 0) : vec3(0, 0, 1)) : (f.b >= f.g ? vec3(0, 0, 1) : vec3(0, 1, 0));
  vec3 last = f.r >= f.g ? (f.g >= f.b ? vec3(0, 0, 1) : vec3(0, 1, 0)) : (f.b >= f.r ? vec3(1, 0, 0) : vec3(0, 0, 1));
  vec3 second = vec3(1.0) - last;
  float a = dot(f, first), z = dot(f, last), m = f.r + f.g + f.b - a - z;
  vec3 c0 = cell(b, n).rgb, c1 = cell(b + first, n).rgb, c2 = cell(b + second, n).rgb, c3 = cell(b + 1.0, n).rgb;
  return c0 + a * (c1 - c0) + m * (c2 - c1) + z * (c3 - c2);
}`;

const LENS = `
vec2 lensAt(vec2 p) {
  vec2 d = p - vec2(u_p[0], u_p[1]);
  if (u_p[7] > 0.5) { vec2 q = d / u_frame; float r = dot(q, q); return vec2(u_p[0], u_p[1]) + d * (((r * u_p[5] + u_p[4]) * r + u_p[3]) * r + 1.0); }
  float r = length(d) * u_p[2];
  return vec2(u_p[0], u_p[1]) + d * ((((r * u_p[3] + u_p[4]) * r + u_p[5]) * r + 1.0 - u_p[3] - u_p[4] - u_p[5]) * u_p[6]);
}`;

/** Cookie Cutter: how far a place (from the shape's middle, up positive) lies inside it, in pixels. */
const COOKIE = `
float inside(vec2 at, vec2 cell) {
  float x0 = at.x, y0 = at.y;
  int shape = int(u_p[0] + 0.5), turns = int(u_p[1] + 0.5);
  vec2 q = turns == 1 ? vec2(-y0, x0) : turns == 2 ? vec2(-x0, -y0) : turns == 3 ? vec2(y0, -x0) : vec2(x0, y0);
  float size = u_p[7], r = size * length(cell), square = r * sqrt(PI) * 0.5;
  if (shape == 0) return r - length(q);
  if (shape == 1 || shape == 2) {
    vec2 ab = shape == 1 ? vec2(size * cell.x * cell.x / cell.y, size * cell.x) : vec2(size * cell.x, size * cell.x * cell.x / cell.y);
    return (1.0 - length(q / max(ab, vec2(1e-9)))) * min(ab.x, ab.y);
  }
  if (shape == 3 || shape == 5) {
    vec2 e = abs(q) - (shape == 3 ? size * cell : vec2(square));
    return -(length(max(e, 0.0)) + min(max(e.x, e.y), 0.0));
  }
  if (shape == 4) return (square * sqrt(2.0) - abs(q.x) - abs(q.y)) / sqrt(2.0);
  int n = shape == 6 ? 3 : 4;
  vec2 v[4] = vec2[4](vec2(0.0, 2.0), vec2(-sqrt(3.0), -1.0), shape == 6 ? vec2(sqrt(3.0), -1.0) : vec2(0.0, -0.25), vec2(sqrt(3.0), -1.0));
  float d = 1e20;
  bool within = false;
  for (int i = 0; i < n; i++) {
    vec2 a = v[i] * r, b = v[(i + n - 1) % n] * r, e = b - a, w = q - a;
    vec2 g = w - e * clamp(dot(w, e) / max(1e-12, dot(e, e)), 0.0, 1.0);
    d = min(d, dot(g, g));
    bvec3 side = bvec3(q.y >= a.y, q.y < b.y, e.x * w.y > e.y * w.x);
    if (all(side) || !any(side)) within = !within;
  }
  return within ? sqrt(d) : -sqrt(d);
}`;
/** Border, Blurred: how much shows at t along a side. */
const BORDER = `
float phi(float z) {
  float x = abs(z) / sqrt(2.0), t = 1.0 / (1.0 + 0.3275911 * x);
  float e = 1.0 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * exp(-x * x);
  return 0.5 * (1.0 + (z < 0.0 ? -e : e));
}
float axis(float t, float len) { return max(0.0, phi((t - u_p[1]) / u_p[2]) - phi((t - (len - u_p[1])) / u_p[2])); }`;
/** Lens Flare's shapes, across their boxes. */
const FLARE = `
float ray(int k) { return row(k / 4)[k % 4]; }
float shapeAt(int shape, vec2 e) {
  float d = length(e), hex = max(abs(e.x) * 0.8660254 + abs(e.y) * 0.5, abs(e.y));
  if (shape == 0) return 1.0 - clamp((d - 0.8) / 0.2, 0.0, 1.0);
  if (shape == 1) return max(0.0, 1.0 - abs(d - 0.85) / 0.15);
  if (shape == 2) return (1.0 - d) * (1.0 - d);
  if (shape == 3) return hex >= 1.0 ? 0.0 : hex < 0.2 ? hex / 0.2 : (1.0 - hex) / 0.8;
  if (shape == 4) { float q = 1.0 - min(1.0, hex); return q * q; }
  float a = fract(atan(e.y, e.x) / (2.0 * PI)) * 64.0;
  int k = int(floor(a)) % 64;
  float long_ = mix(ray(k), ray((k + 1) % 64), fract(a)), core = min(1.0, d / 0.3);
  float q = max(0.0, 1.0 - d / (1.0 - core + core * long_));
  return q * q * q;
}`;

const BODIES: Record<string, string> = {
  tv: MAIN(`
  float r0 = floor(p.y), col = floor(p.x);
  float sy = mod(r0 + u_p[0], H) + 0.5;
  vec4 s;
  float dark = 1.0;
  if (u_p[1] > 0.0) {
    float a = tear(r0), b = tear(r0 - 1.0);
    float u = col - (a + (b - a) * col / W), i = floor(u);
    s = mix(tap(u_in0, vec2(mod(i, W) + 0.5, sy)), tap(u_in0, vec2(mod(i + 1.0, W) + 0.5, sy)), u - i);
    dark = 1.0 - 0.18 * max(0.0, abs(b - a) * u_p[14] - 3.4);
  } else s = tap(u_in0, vec2(p.x, sy));
  vec4 c = straight(s);
  vec3 v = c.rgb * max(0.0, dark);
  if (u_p[4] > 0.0) {
    float q = mod(col / u_p[5], 4.0), r = fract(r0 / u_p[6]);
    float down = min(1.0, 5.0 * min(r, 1.0 - r)), snow = 0.0;
    if (u_p[7] > 0.0) {
      vec2 g = vec2(col / u_p[5], r0 / u_p[6] * 2.0), i = floor(g), f = g - i;
      ivec2 k = ivec2(i);
      int z = int(u_p[13]);
      snow = u_p[7] * (4.0 * mix(mix(hash3(k.x, k.y, z), hash3(k.x + 1, k.y, z), f.x), mix(hash3(k.x, k.y + 1, z), hash3(k.x + 1, k.y + 1, z), f.x), f.y) - 2.0);
    }
    vec3 stripes = max(vec3(0.0), 1.0 - abs(mod(q - vec3(3.0, 2.0, 1.0) + 2.0, 4.0) - 2.0));
    vec3 g = 0.746 * down * stripes + snow;
    v = v * (1.0 - u_p[4]) + u_p[4] * (0.25 * g + 1.9921875 * v * g);
  }
  float LINE[10] = float[10](0.8, 1.2, 1.2, 1.2, 1.2, 0.8, 0.5, 0.2, 0.2, 0.5);
  float l = r0 / (2.0 * u_p[6]) * 10.0, li = floor(l);
  int l0 = int(mod(li, 10.0));
  float gain = u_p[8] * mix(LINE[l0], LINE[(l0 + 1) % 10], l - li) + 1.0 - u_p[8];
  if (u_p[10] > 0.0) {
    float BAND[5] = float[5](1.0, 1.7, 2.5, 1.7, 1.0);
    float k = (r0 - u_p[9]) / u_p[10] * 4.0;
    if (k >= 0.0 && k <= 4.0) { int i = min(3, int(k)); gain *= mix(BAND[i], BAND[i + 1], k - float(i)); }
  }
  v = pow(clamp(v * gain, 0.0, 1.0), 1.0 - u_p[11] * (vec3(0.15, 0.5, 0.6) - u_p[12]));
  o = premul(v, c.a);`, `
float grad(int i, int j, vec2 f) { float t = 2.0 * PI * hash3(i, j, 4567); return cos(t) * f.x + sin(t) * f.y; }
float gradientNoise(vec2 q) {
  vec2 i = floor(q), f = q - i, s = f * f * (3.0 - 2.0 * f);
  int a = int(i.x), b = int(i.y);
  return mix(mix(grad(a, b, f), grad(a + 1, b, f - vec2(1, 0)), s.x), mix(grad(a, b + 1, f - vec2(0, 1)), grad(a + 1, b + 1, f - 1.0), s.x), s.y);
}
float tear(float r) { float s = 0.0, k = 1.0; for (int i = 0; i < 5; i++) { s += gradientNoise(vec2(r * u_p[2], u_p[3]) * k) / k; k *= 2.0; } return s * u_p[1]; }`),
  levels: MAIN(`
  vec4 c = own(u_in0), s = straight(c);
  int ch = int(u_p[0]);
  if (ch == 4) { o = premul(s.rgb, f(c.a)); return; }
  if (s.a <= 0.0) { o = vec4(0.0); return; }
  vec3 v = s.rgb;
  for (int i = 0; i < 3; i++) if (ch == 0 || ch == i + 1) v[i] = f(v[i]);
  o = premul(v, s.a);`, `
float f(float v) {
  float t = clamp((v - u_p[1]) / u_p[2], 0.0, 1.0);
  t = t < u_p[6] ? u_p[5] * t : u_p[8] < 1.0 ? (1.0 + u_p[7]) * pow(t, u_p[8]) - u_p[7] : pow((t + u_p[7]) / (1.0 + u_p[7]), u_p[8]);
  return clamp(u_p[3] + (u_p[4] - u_p[3]) * t, 0.0, 1.0);
}`),
  corrector: COLOR(`
  vec3 k = yuv(c);
  vec3 d = (clamp(k.x, 0.0, 1.0) - vec3(0.0, 0.5, 1.0)) * vec3(3.0, 5.0, 3.0);
  vec3 w = exp2(-d * d);
  float y = k.x;
  if (u_p[7] != 1.0) { float v = pow(y < 0.018 ? 4.5 * max(0.0, y) : 1.099 * pow(y, 0.45) - 0.099, u_p[7]); y = v < 0.081 ? v / 4.5 : pow((v + 0.099) / 1.099, 1.0 / 0.45); }
  c = fromYuv(vec3(u_p[8] * y + u_p[9], (k.y + dot(w, vec3(u_p[0], u_p[2], u_p[4]))) * u_p[6], (k.z + dot(w, vec3(u_p[1], u_p[3], u_p[5]))) * u_p[6]));`),
  // Color Corrector (Secondary), 0.3.3: core/secondary.ts's secondaryColor, step by step.
  secondary: MAIN(`
  vec4 s = straight(own(u_in0));
  if (s.a <= 0.0) { o = vec4(0.0); return; }
  vec3 k = yuv(s.rgb);
  float e = 1.0;
  if (u_p[0] > 0.5) e *= smooth01(ramp(clamp(k.x, 0.0, 1.0), u_p[1], u_p[2], u_p[3]));
  float chroma = length(k.yz);
  if (u_p[4] > 0.5) e *= smooth01(ramp(min(chroma, 162.0 / 255.0), u_p[5], u_p[6], u_p[7]));
  if (u_p[8] > 0.5) {
    float hue = chroma < 1e-6 ? 0.0 : degrees(atan(k.z, k.y));
    e *= ramp(abs(mod(hue - u_p[9] + 180.0, 360.0) - 180.0), 0.0, u_p[10], u_p[11]);
  }
  float m = e * e;
  if (u_p[12] > 0.5) m = 1.0 - m;
  if (u_p[13] > 0.5) { o = premul(vec3(m), s.a); return; }
  float u1 = (k.y * u_p[14] - k.z * u_p[15] + u_p[16]) * u_p[18];
  float v1 = (k.y * u_p[15] + k.z * u_p[14] + u_p[17]) * u_p[18];
  float y = k.x;
  if (u_p[19] != 1.0) { float g = pow(y < 0.018 ? 4.5 * max(0.0, y) : 1.099 * pow(y, 0.45) - 0.099, u_p[19]); y = g < 0.081 ? g / 4.5 : pow((g + 0.099) / 1.099, 1.0 / 0.45); }
  vec3 to = vec3(u_p[20] * y + u_p[21], u1, v1);
  o = premul(fromYuv(k + m * (to - k)), s.a * (1.0 + m * (u_p[22] - 1.0)));`, `
float ramp(float x, float lo, float hi, float soft) {
  float d = max(lo - x, x - hi);
  return d <= 0.0 ? 1.0 : soft <= 0.0 ? 0.0 : max(0.0, 1.0 - d / soft);
}
float smooth01(float t) { return t * t * (3.0 - 2.0 * t); }`),
  key: MAIN(`
  vec4 s = straight(own(u_in0));
  vec3 h = hsl(s.rgb);
  float dh = abs(h.x - u_p[3]);
  if (dh > 0.5) dh = 1.0 - dh;
  float d = (distance(s.rgb, vec3(u_p[0], u_p[1], u_p[2])) * sqrt(3.0) + (2.0 * dh + abs(h.y - u_p[4]) + abs(h.z - u_p[5])) / 3.0) * 0.5;
  float m = min(s.a, d < u_p[6] ? 0.0 : d > u_p[7] - 1e-6 ? 1.0 : clamp((d - u_p[6]) * u_p[8], 0.0, 1.0));
  o = vec4(m, m, m, 1.0);`),
  keyed: MAIN(`
  float m = clamp(own(u_in1).r, 0.0, 1.0);
  if (u_p[10] > 0.0) { o = vec4(m, m, m, 1.0); return; }
  vec4 s = straight(own(u_in0));
  if (u_p[9] > 1.5) s.b = min(s.b, s.g); else if (u_p[9] > 0.5) s.g = min(s.g, s.r);
  o = premul(s.rgb, min(m, s.a));`),
  sharpen: MAIN(`vec4 c = own(u_in0); o = vec4(clamp(c.rgb + u_p[0] * (c.rgb - binomial(p).rgb), 0.0, c.a), c.a);`),
  binomial: MAIN(`o = binomial(p);`),
  newsprint: MAIN(`
  float cell = u_p[0];
  paper = vec3(1.0);
  vec2 at = floor(p / cell - vec2(u_p[3], u_p[4]));
  for (int j = -1; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    float gj = at.y + float(j);
    vec2 g = vec2(at.x + float(i) + (mod(gj + u_p[5], 2.0) > 0.5 ? 0.5 : 0.0) + u_p[3], gj + u_p[4]) * cell;
    vec4 m = straight(tap(u_in1, g));
    float r = cell * 0.625 * (1.0 - luma(m.rgb));
    if (r <= 1.0 / 255.0) continue;
    vec2 d = p - g;
    if (u_p[1] < 0.5) dot_(d, r, m.rgb);
    else if (u_p[1] < 1.5) dot_(d, r, vec3(0.0));
    else { float s = r * 0.25; dot_(d + s, r, vec3(1.0, 1.0, m.b)); dot_(d + vec2(-s, s), r, vec3(1.0, m.g, 1.0)); dot_(d - vec2(0.0, s), r, vec3(m.r, 1.0, 1.0)); }
  }
  vec4 s = straight(own(u_in0));
  if (s.a <= 0.0) { o = vec4(0.0); return; }
  paper = clamp(paper, 0.0, 1.0);
  o = premul(mix(paper, u_p[1] > 0.5 && u_p[1] < 1.5 ? vec3(luma(s.rgb)) : s.rgb, u_p[2]), s.a);`, `
vec3 paper;
void dot_(vec2 d, float r, vec3 ink) { paper -= (1.0 - ink) * (clamp((r - length(d)) * u_scale + 0.5, 0.0, 1.0) * min(1.0, 2.0 * r * u_scale)); }`),
  film: MAIN(`
  vec2 q = p - vec2(u_p[7], u_p[8]);
  vec4 s = q.x < 0.0 || q.y < 0.0 || q.x > W || q.y > H ? vec4(0.0, 0.0, 0.0, own(u_in0).a) : straight(tap(u_in0, q));
  if (s.a <= 0.0) { o = vec4(0.0); return; }
  v = s.rgb;
  if (u_p[5] > 0.5) v = vec3((v.r + v.g + v.b) / 3.0);
  int f = int(u_p[6]);
  v += (hash3(int(floor(p.x)), int(floor(p.y)), f) - 0.5) * u_p[0];
  v = mix(v, vec3(u_p[2], u_p[3], u_p[4]), u_p[1]) * u_p[9];
  if (u_p[11] > 0.0) {
    ivec2 c = ivec2(floor(p / u_p[12]));
    for (int j = c.y - 1; j <= c.y + 1; j++) for (int i = c.x - 1; i <= c.x + 1; i++) {
      if (hash3(i * 8, j, f) >= u_p[11]) continue;
      float e = hash3(i * 8 + 3, j, f);
      float r = (0.6 + 2.4 * e * e * e) * u_p[13];
      vec2 at = (vec2(float(i), float(j)) + vec2(hash3(i * 8 + 1, j, f), hash3(i * 8 + 2, j, f))) * u_p[12];
      lay(hash3(i * 8 + 4, j, f) < 0.2 ? 0.9 : 0.15, clamp(r + 0.5 - distance(p, at), 0.0, 1.0) * (0.5 + 0.45 * hash3(i * 8 + 5, j, f)));
    }
  }
  for (int k = 0; k < int(u_p[10]); k++) {
    vec4 a = row(2 * k), b = row(2 * k + 1);
    if (a.x < 1.5) {
      vec2 d = p - a.yz;
      if (mod(atan(d.y, d.x) - b.x, 2.0 * PI) <= b.y) lay(b.z, clamp(0.75 - abs(length(d) - a.w), 0.0, 1.0) * b.w);
    } else if (p.y >= a.z && p.y <= b.x) lay(b.z, clamp(a.w * 0.5 + 0.5 - abs(p.x - a.y), 0.0, 1.0) * b.w);
  }
  o = premul(v, s.a);`, `
vec3 v;
void lay(float g, float k) { v += (g - v) * k; }`),
  balance: COLOR(`c += vec3(u_p[0], u_p[1], u_p[2]) * tone(u_p[3], clamp((c.r + c.g + c.b) / 3.0, 0.0, 1.0));`),
  affine: COLOR(`c = vec3(dot(c, vec3(u_p[0], u_p[1], u_p[2])), dot(c, vec3(u_p[3], u_p[4], u_p[5])), dot(c, vec3(u_p[6], u_p[7], u_p[8]))) + vec3(u_p[9], u_p[10], u_p[11]);`),
  extreme: EXTREME(`vec2 d = vec2(u_p[0], u_p[1]); a = max(a, max(tap(u_in0, p + d) * s, tap(u_in0, p - d) * s));`),
  ring: EXTREME(`for (int k = 0; k < 16; k++) { float t = float(k) * PI / 8.0; a = max(a, tap(u_in0, p + vec2(u_p[0], u_p[1]) * vec2(cos(t), sin(t))) * s); }`),
  equalize: COLOR(`
  vec3 lo = own(u_in1).rgb, d = own(u_in2).rgb - lo;
  for (int i = 0; i < 3; i++) if (d[i] > 1e-6) c[i] = clamp((c[i] - lo[i]) / d[i], 0.0, 1.0);
  c = vec3(min(c.r, c.b), min(c.g, c.b), c.b);`),
  saturation: COLOR(`
  float y = luma(c);
  vec3 d = c - y;
  float at = length(d) / 0.927204, t = clamp(1.0 - abs(at - u_p[1]) / u_p[2], 0.0, 1.0), k = t * t * (3.0 - 2.0 * t);
  c = y + (1.0 + u_p[0] * k + (at < u_p[1] ? u_p[3] : u_p[4]) * (1.0 - k)) * d;`),
  lut: COLOR(`c = mix(c, look(c), u_p[3]);`, LUT),
  lab: COLOR(`vec3 l = lab(c); c = fromLab(vec3((u_p[4] > 0.0 ? 100.0 - l.x : l.x) * u_p[0], (l.y + u_p[1]) * u_p[3], (l.z + u_p[2]) * u_p[3]));`),
  black: COLOR(`if (max(c.r, max(c.g, c.b)) <= u_p[0]) c = vec3(0.0);`),
  broadcast: COLOR(`
  vec3 v = c * 255.0;
  float ire = (luma(v) - u_p[1]) * u_p[2] + u_p[0];
  float y = ire < u_p[6] ? u_p[3] : ire < u_p[5] ? knee(u_p[5], u_p[6], u_p[3], ire) : ire < u_p[7] ? ire : ire < u_p[8] ? knee(u_p[7], u_p[8], u_p[4], ire) : u_p[4];
  vec2 uv = vec2(dot(v, vec3(-0.147, -0.289, 0.436)), dot(v, vec3(0.615, -0.515, -0.1)));
  float size = length(uv) * u_p[2], f = 1.0, pp = 2.0 * size;
  if (pp > u_p[10]) f = (pp >= u_p[11] ? u_p[9] : knee(u_p[10], u_p[11], u_p[9], pp)) / pp;
  float up = u_p[17] - y, down = y - u_p[16];
  bool low = down < up;
  float room = max(1e-6, low ? down : up), a = low ? u_p[12] : u_p[14], b = low ? u_p[13] : u_p[15];
  float at = 100.0 * size * f / room;
  if (at > a) f *= (at >= b ? 100.0 : knee(a, b, 100.0, at)) / at;
  if (y != ire || f != 1.0) {
    uv *= f / 255.0;
    float n = ((y - u_p[0]) / u_p[2] + u_p[1]) / 255.0;
    c = vec3(n + 1.14 * uv.y, n - 0.394 * uv.x - 0.581 * uv.y, n + 2.032 * uv.x);
  }`, `
float knee(float a, float b, float limit, float x) {
  float d = a - b;
  if (d == 0.0) return limit;
  float e = a - limit, t = x - b;
  return t * t * t * ((e - d * 0.5) / (d * d * d * -0.5)) + t * t * ((e - d / 3.0) / (d * d / 3.0)) + limit;
}`),
  fill: MAIN(`vec3 c = floor(clamp(straight(own(u_in0)).rgb, 0.0, 1.0) * 255.0 + 0.5); o = vec4(row(min(255, int(floor(luma(c) + 0.5)))).rgb, 1.0);`),
  filled: COLOR(`c += u_p[0] * own(u_in1).rgb;`),
  look: COLOR(`
  float l = luma(c);
  vec3 r;
  int i = int(u_p[0]);
  if (i == 1) r = l + (curve(c, 0.3) - l) * 1.25;
  else if (i == 2) r = l + (curve(c, 0.7) - l) * 0.4;
  else if (i == 3) r = vec3(curve(c, 0.5).r * 1.05, c.g * 1.1 + 0.03, c.b * 0.75 + 0.12);
  else if (i == 4) r = vec3(c.r * 1.12 + 0.03, c.g * 1.03 + 0.01, c.b * 0.85);
  else if (i == 5) r = l + (vec3(c.r * 0.8, c.g * 0.92, c.b * 1.15 + 0.04) - l) * 0.8;
  else if (i == 6) r = l + (0.08 + c * 0.86 - l) * 0.75;
  else if (i == 7) r = curve(c, 1.0);
  else if (i == 8) r = curve(vec3(l), 0.8);
  else if (i == 9) { float g = (c.g + c.b) * 0.5; r = vec3(c.r, g * 0.95, g); }
  else r = l + (vec3(c.r * 1.1 + 0.02, c.g * 0.9, c.b * 1.15 + 0.02) - l) * 1.6;
  c = mix(c, clamp(r, 0.0, 1.0), u_p[1]);`, `vec3 curve(vec3 v, float k) { return v + k * (v * v * (3.0 - 2.0 * v) - v); }`),
  denoise: MAIN(`
  vec4 c = own(u_in0);
  vec3 patch_[9];
  for (int k = 0; k < 9; k++) patch_[k] = yuv(tap(u_in0, p + vec2(float(k % 3 - 1), float(k / 3 - 1))).rgb);
  vec3 sum = vec3(0.0);
  vec2 total = vec2(0.0);
  for (int j = -3; j <= 3; j++) for (int i = -3; i <= 3; i++) {
    vec2 d2 = vec2(float(i), float(j)) * 2.0;
    vec2 d = vec2(0.0);
    vec3 mid = vec3(0.0);
    for (int k = 0; k < 9; k++) {
      vec3 v = yuv(tap(u_in0, p + d2 + vec2(float(k % 3 - 1), float(k / 3 - 1))).rgb);
      if (k == 4) mid = v;
      vec3 e = abs(v - patch_[k]);
      d += vec2(e.x / 9.0, (e.y + e.z) / 18.0);
    }
    vec2 g = vec2(u_p[0], u_p[1]), w;
    float self = i == 0 && j == 0 ? 1.0 : 0.0;
    w.x = g.x <= 0.0 ? self : exp(-max(d.x - 2.0 * g.x * g.x * 255.0, 0.0) / (g.x * g.x * 255.0));
    w.y = g.y <= 0.0 ? self : exp(-max(d.y - 2.0 * g.y * g.y * 255.0, 0.0) / (g.y * g.y * 255.0));
    sum += mid * w.xyy;
    total += w;
  }
  o = vec4(clamp(fromYuv(sum / total.xyy), 0.0, c.a), c.a);`),
  bloom: MAIN(`vec4 c = own(u_in0); o = vec4(c.rgb + max(c.rgb - u_p[0], 0.0) * u_p[1], c.a);`),
  iris: MAIN(`
  vec4 a = vec4(0.0);
  for (int i = 0; i < 256; i++) { vec4 t = row(i); a += tap(u_in0, p + t.xy * u_p[0]) * t.z; }
  a.a = clamp(a.a, 0.0, 1.0);
  o = vec4(clamp(a.rgb, 0.0, a.a), a.a);`),
  box: MAIN(`
  vec4 a = vec4(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) a += tap(u_in0, p + vec2(float(i), float(j)));
  o = mix(own(u_in0), a / 9.0, u_p[0]);`),
  rank: MAIN(`
  vec2 r = vec2(u_p[0], u_p[1]), n = min(vec2(7.0), r);
  vec4 v[225];
  int count = 0;
  for (float j = -n.y; j <= n.y; j++) for (float i = -n.x; i <= n.x; i++) {
    vec2 d = vec2(n.x > 0.0 ? floor(i * r.x / n.x + 0.5) : 0.0, n.y > 0.0 ? floor(j * r.y / n.y + 0.5) : 0.0);
    vec2 e = d / (r + 0.5);
    if (u_p[3] > 0.0 && dot(e, e) > 1.0) continue;
    vec2 q = p + d;
    if (q.x < 0.0 || q.y < 0.0 || q.x > W || q.y > H) continue;
    v[count++] = tap(u_in0, q);
  }
  // The value with the right number at or under it, found by halving the range.
  float want = min(float(count - 1), floor(float(count - 1) * u_p[2] + 0.5)) + 1.0;
  vec4 lo = vec4(-1.0 / 1024.0), hi = vec4(1.0);
  for (int k = 0; k < 11; k++) {
    vec4 mid = (lo + hi) * 0.5, under = vec4(0.0);
    for (int i = 0; i < count; i++) under += step(v[i], mid);
    vec4 enough = step(vec4(want), under);
    hi = mix(hi, mid, enough);
    lo = mix(mid, lo, enough);
  }
  vec4 c = vec4(1.0);
  for (int i = 0; i < count; i++) c = mix(c, v[i], step(lo, v[i]) * step(v[i], c) * step(v[i], hi));
  o = vec4(min(c.rgb, c.a), c.a);`),
  wrap: MAIN(`
  vec2 q = 0.5 + (p / u_frame - 0.5) * u_p[2] - vec2(u_p[0], u_p[1]);
  vec2 m = vec2(u_p[3], u_p[4]);
  for (int i = 0; i < 2; i++) q[i] = m[i] < 0.5 ? fract(q[i]) : m[i] < 1.5 ? 1.0 - abs(mod(q[i], 2.0) - 1.0) : q[i];
  o = any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0))) ? vec4(0.0) : tap(u_in0, q * u_frame);`),
  layer: MAIN(`
  int n = int(clamp(ceil(u_p[2] - 1e-6), 1.0, 4.0));
  vec4 a = vec4(0.0);
  for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) a += over(u_in0, u_frame * 0.5 + (p + ((vec2(float(i), float(j)) + 0.5) / float(n) - 0.5) / u_scale - vec2(u_p[0], u_p[1])) * u_p[2]);
  o = a / float(n * n);`),
  bars: MAIN(`vec4 b = own(u_in0), f = own(u_in1); float k = own(u_in2).a * u_p[0]; o = f + vec4(b.rgb * (1.0 - k), k + b.a * (1.0 - k)) * (1.0 - f.a);`),
  lens: MAIN(`o = over(u_in0, lensAt(p));`, LENS),
  lensgrid: MAIN(`
  vec4 c = own(u_in0);
  vec2 s = lensAt(p);
  vec2 t = fract(s / u_frame * vec2(15.0, 8.0));
  vec2 d2 = min(t, 1.0 - t) / vec2(15.0, 8.0) * u_frame;
  float k = s.x < -1.0 || s.y < -1.0 || s.x > W + 1.0 || s.y > H + 1.0 ? 0.0 : clamp(1.5 - min(d2.x, d2.y), 0.0, 1.0);
  o = mix(c, vec4(1.0, 1.0, 0.0, 1.0), k);`, LENS),
  warp: MAIN(`
  vec2 e = (p - vec2(u_p[0], u_p[1])) / vec2(u_p[2], u_p[3]);
  float r = length(e);
  if (r >= 1.0) { o = own(u_in0); return; }
  vec2 c = vec2(u_p[0], u_p[1]);
  if (u_p[4] < 0.5) {
    float t = 15.0 * u_p[5] * (1.0 - r) * (1.0 - r), sn = sin(t), cs = cos(t);
    o = tap(u_in0, c + vec2(cs * e.x + sn * e.y, cs * e.y - sn * e.x) * vec2(u_p[2], u_p[3]));
  } else {
    float k = u_p[4] < 1.5 ? 1.0 - (cos(PI * r) + 1.0) * u_p[5] * 0.4 : 1.0 - cos(r * PI * 0.5) * u_p[5] * 0.8;
    o = tap(u_in0, c + (p - c) * k);
  }`),
  wave: MAIN(`o = tap(u_in0, p + vec2(sin((p.y - 0.5) * u_p[0] + u_p[1]) * u_p[2], sin((p.x - 0.5) * u_p[3] + u_p[4]) * u_p[5]));`),
  gradient: MAIN(`
  vec4 c = own(u_in0);
  float l = luma(c.rgb);
  int n = int(u_p[0] + 0.5), i = 0;
  for (int k = 0; k < 9; k++) { if (k >= n || row(k).x > l) break; i = k + 1; }
  int at = 9 + i * 5;
  vec4 t = row(at);
  float s = t.y > t.x ? (l - t.x) / (t.y - t.x) : 0.0, r = 1.0 - s;
  vec4 b = vec4(r * r * r, 3.0 * r * r * s, 3.0 * r * s * s, s * s * s);
  float a = clamp(dot(b, row(at + 1)), 0.0, 1.0), k = a * u_p[1];
  vec3 g = clamp(vec3(dot(b, row(at + 2)), dot(b, row(at + 3)), dot(b, row(at + 4))), 0.0, a);
  o = vec4(c.rgb * (1.0 - k) + g * k, min(1.0, c.a + k));`),
  bump: MAIN(`
  int ch = int(u_p[13] + 0.5);
  vec2 g = vec2(0.0);
  for (int k = -1; k <= 1; k++) {
    float f = float(k);
    g.x += tap(u_in0, p + vec2(-1.0, f))[ch] - tap(u_in0, p + vec2(1.0, f))[ch];
    g.y += tap(u_in0, p + vec2(f, 1.0))[ch] - tap(u_in0, p + vec2(f, -1.0))[ch];
  }
  vec3 n = normalize(vec3(g * u_p[3], 1.0)), axis = vec3(u_p[0], u_p[1], u_p[2]), l = axis;
  float reach = 1.0;
  if (u_p[7] > 0.5) {
    vec3 v = vec3(u_p[4] - (p.x - 0.5 - W * 0.5) * u_p[14], u_p[5] - (H * 0.5 - (p.y - 0.5)) * u_p[14], u_p[6]);
    float far = max(1e-6, length(v));
    l = v / far;
    float beam = clamp((dot(l, axis) - u_p[8]) / u_p[9], 0.0, 1.0);
    reach = 2.0 / far * (u_p[7] < 1.5 ? 2.0 * beam * beam : 1.0);
  }
  float d = dot(n, l), shine = pow(max(0.01, 2.0 * n.z * d - l.z), u_p[11] * 8.0 + 4.0);
  float k = max(0.0, (shine * u_p[11] * 0.5 + d * (0.6 - u_p[11] * 0.2)) * u_p[10] * 8.0 * reach + 2.0 * u_p[12]);
  vec4 c = own(u_in0);
  o = vec4(min(c.rgb * k, c.a), c.a);`),
  cookie: MAIN(`
  vec2 uv = fract(p / u_frame * vec2(u_p[5], u_p[6]));
  vec2 cell = u_frame / vec2(u_p[5], u_p[6]);
  float d = inside(vec2(uv.x - u_p[8], u_p[9] - uv.y) * cell, cell);
  float soft = max(u_p[3] * cell.x / 3.0, 1.0 / u_scale) * 0.5;
  float shape = smoothstep(-soft, soft, d), core = smoothstep(-soft, soft, d - u_p[4] * cell.x * 0.5);
  o = own(u_in0) * (u_p[2] > 0.5 ? 1.0 - shape : core) + vec4(u_p[10], u_p[11], u_p[12], 1.0) * (shape - core);`, COOKIE),
  border: MAIN(`
  vec4 c = own(u_in0);
  if (u_p[0] < 0.5) { o = c * axis(p.x, W) * axis(p.y, H); return; }
  if (u_p[0] < 1.5) {
    vec4 d = vec4(p.y / u_p[4], (W - p.x) / u_p[3], (H - p.y) / u_p[4], p.x / u_p[3]);
    float m = min(min(d.x, d.y), min(d.z, d.w));
    int i = d.x == m ? 0 : d.y == m ? 1 : d.z == m ? 2 : 3;
    o = m >= 1.0 ? c : vec4(min(c.rgb * vec3(u_p[9 + 3 * i], u_p[10 + 3 * i], u_p[11 + 3 * i]), c.a), c.a);
    return;
  }
  vec2 half_ = vec2(0.5 / u_scale), lo = max(p - half_, vec2(u_p[1])), hi = min(p + half_, u_frame - u_p[1]);
  vec2 k2 = clamp((hi - lo) * u_scale, 0.0, 1.0);
  float k = k2.x * k2.y;
  o = c * k + vec4(u_p[5], u_p[6], u_p[7], 1.0) * ((1.0 - k) * u_p[8]);`, BORDER),
  flare: MAIN(`
  vec4 c = own(u_in0);
  if (c.a <= 1e-6) { o = vec4(0.0); return; }
  vec3 add = vec3(0.0);
  for (int i = 0; i < int(u_p[0] + 0.5); i++) {
    vec4 a = row(16 + 2 * i), b = row(17 + 2 * i);
    vec2 e = (a.xy - (p - 0.5)) / a.zw;
    if (dot(e, e) < 1.0) add += b.yzw * shapeAt(int(b.x + 0.5), e);
  }
  o = vec4(min(c.rgb + add * (u_p[1] * c.a), c.a), c.a);`, FLARE),
  unsharp: MAIN(`
  vec4 c = own(u_in0), d = own(u_in1), s = c + (c - d) * u_p[0];
  s = mix(clamp(s, 0.0, 1.0), c, step(abs(s - d), vec4(u_p[1])));
  o = vec4(min(s.rgb, s.a), s.a);`),
  sphereTurn: MAIN(`
  vec2 eye = u_p[9] > 1.5 ? vec2(W * 0.5, H) : u_p[9] > 0.5 ? vec2(W, H * 0.5) : vec2(W, H);
  vec2 off = vec2(p.x >= eye.x ? eye.x : 0.0, p.y >= eye.y ? eye.y : 0.0);
  float lon = ((p.x - off.x) / eye.x - 0.5) * 2.0 * PI, lat = (0.5 - (p.y - off.y) / eye.y) * PI;
  vec3 d = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
  vec3 q = vec3(dot(vec3(u_p[0], u_p[1], u_p[2]), d), dot(vec3(u_p[3], u_p[4], u_p[5]), d), dot(vec3(u_p[6], u_p[7], u_p[8]), d));
  float u = mod(atan(q.x, q.z) / (2.0 * PI) + 0.5, 1.0), v = 0.5 - asin(clamp(q.y, -1.0, 1.0)) / PI;
  o = tap(u_in0, off + vec2(u, v) * eye);`),
  stitch: MAIN(`
  float used = min(H, floor(W * 0.5));
  float lon = (2.0 * (p.x - 0.5) / max(1.0, W - 1.0) - 1.0) * PI, lat = (1.0 - 2.0 * (p.y - 0.5) / max(1.0, H - 1.0)) * (PI * 0.5);
  vec3 d = vec3(cos(lon) * cos(lat), sin(lat), sin(lon) * cos(lat));
  if (abs(d.x) < 1e-6) d.x = 0.0;
  float t = u_p[1];
  if (t <= abs(d.x)) {
    bool front = d.x > -t;
    o = vec4(stitchRead(front ? d : vec3(abs(d.x), d.y, -d.z), front, used), 1.0);
    return;
  }
  vec3 a = stitchRead(d, true, used), b = stitchRead(vec3(-d.x, d.y, -d.z), false, used);
  float k = d.x > 0.0 ? (abs(d.x) / t + 1.0) * 0.5 : d.x < 0.0 ? (1.0 - abs(d.x) / t) * 0.5 : 0.5;
  float ya = a.g * 0.587 + a.r * 0.299 + a.b * 0.114, yb = b.g * 0.587 + b.r * 0.299 + b.b * 0.114;
  float yy = yb * (1.0 - k) + ya * k;
  float vv = (b.r - yb) / 0.701 * 0.615 * (1.0 - k) + (a.r - ya) / 0.701 * 0.615 * k;
  float uu = (b.b - yb) / 0.886 * 0.436 * (1.0 - k) + (a.b - ya) / 0.886 * 0.436 * k;
  o = vec4(clamp(vec3(vv * 1.14 + yy, yy - uu * 0.395 - vv * 0.581, uu * 2.033 + yy), 0.0, 1.0), 1.0);`, `
vec3 stitchRead(vec3 v, bool front, float used) {
  float rho = length(v.zy);
  float r = 2.0 * atan(rho, v.x) / u_p[0];
  float shift = r * u_p[4], rr = (r - shift) * u_p[5];
  vec2 q = rho > 0.0 ? vec2(v.z, v.y) / rho * rr : vec2(rr, 0.0);
  vec2 cs = front ? vec2(u_p[8], u_p[9]) : vec2(u_p[6], u_p[7]);
  float u = cs.x * q.x - cs.y * q.y;
  vec2 at = vec2((front ? u + 1.0 + shift : u - 1.0 - shift) * 0.5, cs.x * q.y + cs.y * q.x);
  vec2 W2 = vec2(u_frame.x, used);
  vec3 c = tap(u_in0, 0.5 + vec2((W2.x - 1.0) * (clamp(at.x, -1.0, 1.0) + 1.0), (W2.y - 1.0) * (1.0 - clamp(at.y, -1.0, 1.0))) * 0.5).rgb;
  float radius = abs(rr);
  if (u_p[2] > 0.0 && u_p[3] != 0.0 && 1.0 - u_p[3] <= radius) {
    float f = (radius - (1.0 - u_p[3])) / u_p[3], e = 1.0 - f * u_p[2] * f;
    c = vec3(c.r > 0.0 ? min(1.0, pow(c.r, e)) : e == 0.0 ? 1.0 : 0.0, c.g > 0.0 ? min(1.0, pow(c.g, e)) : e == 0.0 ? 1.0 : 0.0, c.b > 0.0 ? min(1.0, pow(c.b, e)) : e == 0.0 ? 1.0 : 0.0);
  }
  return c;
}`),
  planet: MAIN(`
  vec2 d = vec2(p.x - W * 0.5, H * 0.5 - p.y);
  float r = length(d), t = r * u_p[3];
  float sc = 2.0 * t / (1.0 + t * t), cc = (1.0 - t * t) / (1.0 + t * t);
  if (r <= 1e-6) { o = tap(u_in0, vec2(W * 0.5, H)); return; }
  float up = sc * d.y * u_p[1] / r + cc * u_p[0], east = sc * d.x / r, north = u_p[1] * cc - u_p[0] * d.y * sc / r;
  float phi = atan(up, length(vec2(east, north)));
  float u = mod(atan(east, north) + u_p[2] + PI, 2.0 * PI) / (2.0 * PI);
  o = tap(u_in0, 0.5 + vec2(u, 0.5 - phi / PI) * (u_frame - 1.0));`),
  noise: MAIN(`
  vec4 s = straight(own(u_in0));
  if (s.a <= 0.0) { o = vec4(0.0); return; }
  ivec2 q = ivec2(floor(p));
  vec3 n = vec3(one(q, 0), 0.0, 0.0);
  if (u_p[2] > 0.0) n.yz = vec2(one(q, 1), one(q, 2)); else n = n.xxx;
  vec3 v = mod(s.rgb + u_p[0] * n, 2.0);
  o = premul(mix(v, 2.0 - v, step(1.0, v)), s.a);`, `
float one(ivec2 q, int k) {
  float a = hash3(q.x, q.y * 8 + k * 2, int(u_p[3]));
  return u_p[1] > 0.0 ? sqrt(-2.0 * log(max(1e-7, a))) * cos(2.0 * PI * hash3(q.x, q.y * 8 + k * 2 + 1, int(u_p[3]))) : a - 0.5;
}`),
  grain: MAIN(`
  vec4 c = own(u_in0);
  vec2 g = floor(p) / u_p[2], i = floor(g), f = g - i;
  ivec2 a = ivec2(i);
  vec3 n = mix(mix(at(a), at(a + ivec2(1, 0)), f.x), mix(at(a + ivec2(0, 1)), at(a + ivec2(1, 1)), f.x), f.y);
  n = mix(n.rrr, n, vec3(0.0, u_p[1], u_p[1]));
  o = vec4(clamp(c.rgb + (n * 1.3 * c.rgb - c.rgb) * u_p[0], 0.0, c.a), c.a);`, `vec3 at(ivec2 q) { return row((q.y & 63) * 64 + (q.x & 63)).rgb; }`),
  glints: MAIN(`
  vec4 c = own(u_in0);
  float t = clamp((luma(straight(c).rgb) - u_p[0]) / max(1e-4, 1.0 - u_p[0]), 0.0, 1.0);
  float l = luma(c.rgb) * t * t * (3.0 - 2.0 * t) * u_p[1] * (u_p[2] == 2.0 ? maskAt(2, p) : 1.0);
  o = vec4(l, l, l, 1.0);`),
  smear: MAIN(`
  float a = 0.0;
  for (int k = 0; k < 8; k++) a += over(u_in0, p - vec2(u_p[0], u_p[1]) * ((float(k) + 0.5) / 8.0 - 0.5)).r / 8.0;
  o = vec4(a, a, a, 1.0);`),
  streak: MAIN(`
  vec3 a = u_p[5] > 0.0 ? own(u_in1).rgb : vec3(0.0);
  for (int k = 0; k < 24; k++) {
    float t = (float(k) + 0.5) / 24.0;
    float l = over(u_in0, p - vec2(u_p[0], u_p[1]) * (float(k) + 0.5)).r * (3.0 * (1.0 - t) * (1.0 - t) / 24.0);
    vec3 h = hueOf(u_p[2] + u_p[3] * t);
    a += l * (1.0 + (h - luma(h)) * u_p[4] * 1.5);
  }
  o = vec4(a, 1.0);`),
  added: MAIN(`
  vec4 c = own(u_in0) * u_p[0];
  vec3 add = max(own(u_in1).rgb, 0.0) * (u_p[2] == 1.0 ? maskAt(2, p) : 1.0) * u_p[1];
  float a = clamp(c.a + max(add.r, max(add.g, add.b)), 0.0, 1.0);
  o = vec4(clamp(c.rgb + add, 0.0, a), a);`),
  maskshow: MAIN(`float m = maskAt(0, p); o = vec4(m, m, m, 1.0);`),
  raylights: MAIN(`
  vec4 c = own(u_in0);
  float l = u_p[1] > 0.0 ? c.a : luma(straight(c).rgb);
  o = vec4(c.rgb * (clamp((l - u_p[0]) / max(1e-4, 1.0 - u_p[0]), 0.0, 1.0) * (u_p[2] == 2.0 ? maskAt(2, p) : 1.0)), 1.0);`),
  rays: MAIN(`
  vec2 d = vec2(u_p[0], u_p[1]) - p;
  float a = atan(d.y, d.x), n = u_p[10];
  float far = u_p[2] * min(1.0, length(vec2(u_p[3] * cos(a), sin(a))) / max(1.0, u_p[3]));
  vec3 sum = vec3(0.0);
  for (int k = 0; k < int(n); k++) sum += tap(u_in0, p + d * (far * float(k) / n)).rgb;
  float strength = u_p[4] / n;
  if (u_p[6] > 0.0) { float t = mod(a, 2.0 * PI) / (2.0 * PI) * 128.0, k = floor(t); int i = int(k); strength *= 1.0 - u_p[6] * mix(hash3(i % 128, 31361, 15445), hash3((i + 1) % 128, 31361, 15445), t - k); }
  vec3 hue = hueOf(u_p[7] + u_p[8] * length(d) / length(u_frame));
  o = vec4(min(vec3(u_p[5]), sum * strength * (1.0 + (hue - 1.0) * u_p[9])), 1.0);`),
  maskof: MAIN(`
  vec4 c = own(u_in0);
  int t = int(u_p[0]);
  float v = t == 0 ? (c.r + c.g + c.b) / 3.0 : c[t - 1];
  if (u_p[1] > 0.0) v = 1.0 - v;
  v = (v <= u_p[2] ? 0.0 : v < u_p[3] ? (v - u_p[2]) * u_p[6] : 1.0) * (u_p[5] - u_p[4]) + u_p[4];
  o = vec4(v);`),
  dimension: MAIN(`
  vec4 c = own(u_in0);
  vec3 px = c.rgb, glow = vec3(u_p[6], u_p[7], u_p[8]);
  float a = c.a;
  vec4 under = vec4(0.0);
  if (u_p[9] != 0.0 && a > 0.0) { vec2 k = shade(p, u_p[9]); px = max(vec3(0.0), px * k.x + k.y * a); }
  if (u_p[10] != 0.0 && a < 1.0) { vec2 k = shade(p, -u_p[10]); float dark = clamp(1.0 - k.x, 0.0, 1.0) * 0.35 * (1.0 - a), light = min(1.0, (max(0.0, k.x - 1.0) + k.y) * 0.35) * (1.0 - a); under = vec4(vec3(light), light + dark * (1.0 - light)); }
  float shade_ = u_p[0] > 0.0 ? over(u_in1, p - vec2(u_p[1], u_p[2])).a : 0.0;
  if (u_p[0] > 1.5) px *= 1.0 - clamp((1.0 - shade_) * u_p[3], 0.0, 1.0);
  if (u_p[5] > 0.0) px += (glow * a - px) * clamp(1.0 - own(u_in3).a, 0.0, 1.0);
  if (u_p[0] > 0.5 && u_p[0] < 1.5) { float k = shade_ * u_p[3]; under = vec4(under.rgb * (1.0 - k), k + under.a * (1.0 - k)); }
  if (u_p[4] > 0.0) { float k = min(1.0, own(u_in2).a); under = mix(under, vec4(glow, 1.0), k); }
  vec4 f = vec4(px, a) * u_p[14];
  vec4 r = f + under * (1.0 - f.a);
  o = vec4(clamp(r.rgb, 0.0, r.a), r.a);`, `
float spec(vec3 n, float e) { vec3 h = vec3(u_p[15], u_p[16], u_p[17] + 1.0); return pow(max(0.0, dot(n, h) / length(h)), e); }
vec2 shade(vec2 p, float rise) {
  float k = 0.5 * rise * u_p[18];
  vec3 n = vec3(-(over(u_in4, p + vec2(1, 0)).a - over(u_in4, p - vec2(1, 0)).a) * k, (over(u_in4, p + vec2(0, 1)).a - over(u_in4, p - vec2(0, 1)).a) * k, 1.0);
  n = normalize(n);
  float flat_ = max(0.05, u_p[12] + u_p[11] * u_p[17]), e = 4.0 + 60.0 * u_p[13];
  float lit = u_p[12] + u_p[11] * dot(n, vec3(u_p[15], u_p[16], u_p[17]));
  return vec2(clamp(lit / flat_, 0.0, 3.0), 0.25 * u_p[13] * max(0.0, spec(n, e) - spec(vec3(0, 0, 1), e)));
}`),
  /** A coverage texture (one channel, of any size) over the frame. */
  spread: MAIN(`o = vec4(texture(u_in0, p / u_frame).r);`),
  masked: MAIN(`float m = clamp(own(u_in1).r, 0.0, 1.0); if (u_p[0] > 0.0) m = 1.0 - m; o = own(u_in0) * (m + (1.0 - m) * u_p[1]);`),
  match: COLOR(`vec3 v = lab(c), m = vec3(u_p[3], u_p[4], u_p[5]) * (v - vec3(u_p[0], u_p[1], u_p[2])) + vec3(u_p[6], u_p[7], u_p[8]); c = mix(c, clamp(fromLab(vec3(u_p[9] > 0.0 ? m.x : v.x, m.yz)), 0.0, 1.0), u_p[10]);`),
  flicker: MAIN(`vec4 c = own(u_in0); o = shown(c, clamp(c.rgb + tone(u_p[0], max(c.r, max(c.g, c.b))) * u_p[2] * c.a, 0.0, c.a));`, `
vec4 shown(vec4 c, vec3 v) { if (u_p[1] <= 0.0) return vec4(v, c.a); vec3 e = abs(v - c.rgb); return vec4(vec3(clamp(5.0 * max(e.r, max(e.g, e.b)), 0.0, 1.0) * c.a), c.a); }`),
  temporal: MAIN(`
  vec4 c = own(u_in0);
  sum = c.rgb * u_p[4];
  total = u_p[4];
  int n = int(u_p[2]);
  if (n > 1) take(own(u_in1), u_p[5]);
  if (n > 2) take(own(u_in2), u_p[6]);
  if (n > 3) take(own(u_in3), u_p[7]);
  if (n > 4) take(own(u_in4), u_p[8]);
  if (n > 5) take(own(u_in5), u_p[9]);
  if (n > 6) take(own(u_in6), u_p[10]);
  if (n > 7) take(own(u_in7), u_p[11]);
  if (n > 8) take(own(u_in8), u_p[12]);
  vec3 v = clamp(sum / total, 0.0, c.a);
  if (u_p[1] <= 0.0) { o = vec4(v, c.a); return; }
  vec3 e = abs(v - c.rgb);
  o = vec4(vec3(clamp(5.0 * max(e.r, max(e.g, e.b)), 0.0, 1.0) * c.a), c.a);`, `
uniform sampler2D u_in5;
uniform sampler2D u_in6;
uniform sampler2D u_in7;
uniform sampler2D u_in8;
vec3 sum;
float total;
void take(vec4 v, float w) { w *= tone(u_p[0], clamp(max(v.r, max(v.g, v.b)), 0.0, 1.0)); sum += v.rgb * w; total += w; }`),
  grade: COLOR(`
  int on = int(u_p[33]);
  if ((on & 1) != 0) { vec3 h = hsl(c); h.x -= look1(512, 0, h.x) - 0.5; c = clamp(fromHsl(h), 0.0, 1.0); }
  for (int i = 1; i < 6; i++) {
    if ((on & (1 << i)) == 0) continue;
    vec3 h = hsl(c);
    float v = look1(i < 4 ? 512 : 1024, i % 4, i < 3 ? h.x : i < 5 ? h.y : lab(c).x / 95.580666);
    if (i == 2) {
      vec3 l = lab(c);
      float w = l.x > 30.0 ? (l.x > 60.0 ? -l.x / 35.6 + 2.68 : l.x / 30.0 - 1.0) : 0.0;
      float k = min(h.y, h.z <= 0.5 ? 2.0 * h.z : 2.0 - 2.0 * h.z) - 1.0;
      w *= 1.75 / (1.0 + 18.0 * k * k);
      c = fromLab(vec3(clamp(l.x * (1.0 - (1.0 - (2.25 * v - 0.125)) * w), 0.0, 95.580666), l.yz));
    } else if (i == 4) { vec3 l = lab(c); c = fromLab(vec3(clamp(l.x * 2.0 * v, 0.0, 95.580666), l.yz)); }
    else c = fromHsl(vec3(h.x, clamp(h.y * 2.0 * v, 0.0, 1.0), h.z));
    c = clamp(c, 0.0, 1.0);
  }
  if (u_p[0] != 1.0 || u_p[4] != 1.0 || u_p[8] != 1.0) {
    vec3 l = pow(max(c, 0.0), vec3(2.4));
    c = pow(max(vec3(0.0), vec3(dot(l, vec3(u_p[0], u_p[1], u_p[2])), dot(l, vec3(u_p[3], u_p[4], u_p[5])), dot(l, vec3(u_p[6], u_p[7], u_p[8])))), vec3(1.0 / 2.4));
  }
  c = u_p[9] + c * u_p[10];
  for (int i = 0; i < 3; i++) c[i] = look1(0, 3, look1(0, i, c[i]));
  c = clamp(c, 0.0, 1.0);
  vec3 lift = vec3(u_p[11], u_p[12], u_p[13]);
  c = lift + c * (1.0 - lift);
  c = c * vec3(u_p[14], u_p[15], u_p[16]) + vec3(u_p[18], u_p[19], u_p[20]);
  for (int i = 0; i < 3; i++) {
    c[i] = (c[i] > 0.0 ? pow(c[i], u_p[21 + i]) : c[i]) * u_p[17];
    c[i] = c[i] > 0.0 ? pow(c[i], u_p[24]) : c[i];
  }
  c = clamp(c, 0.0, 1.0);
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = (y + u_p[25] * (c - y)) * u_p[26] + u_p[27];
  c += u_p[28] * (c - u_p[29]);
  if (u_p[30] != 0.0 || u_p[31] != 1.0 || u_p[32] != 1.0) { vec3 h = hsl(clamp(c, 0.0, 1.0)); c = fromHsl(vec3(h.x + u_p[30], clamp(h.yz * vec2(u_p[31], u_p[32]), 0.0, 1.0))); }`, `
float look1(int at, int c, float v) { float x = clamp(v, 0.0, 1.0) * 511.0; int i = min(510, int(x)); return mix(row(at + i)[c], row(at + i + 1)[c], x - float(i)); }`),
  /** Letters over the picture: u_in1 holds them laid out, premultiplied; u_p 0–3 where, in render pixels. */
  overlay: MAIN(`
  vec4 c = own(u_in0);
  vec2 q = gl_FragCoord.xy - vec2(u_p[0], u_p[1]);
  if (q.x < 0.0 || q.y < 0.0 || q.x >= u_p[2] || q.y >= u_p[3]) { o = c; return; }
  vec4 t = texelFetch(u_in1, ivec2(q), 0);
  o = t + c * (1.0 - t.a);`),
};

/** The fragment shader of a pass. */
export const shader026 = (run: string): string => {
  const body = BODIES[run];
  if (!body) throw new Error(`No shader for ${run}`);
  return HEAD + body;
};
export const SHADERS_026 = Object.keys(BODIES);

/** Mesh Warp's corners, read from the table of triangles (x, y in frame pixels, u, v in the picture). */
export const MESH_VERTEX = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_table;
uniform vec2 u_frame;
out vec2 v_at;
void main() {
  vec4 t = texelFetch(u_table, ivec2(gl_VertexID & 1023, gl_VertexID >> 10), 0);
  v_at = t.zw;
  gl_Position = vec4(t.xy / u_frame * 2.0 - 1.0, 0.0, 1.0);
}`;
export const MESH_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_in0;
uniform vec2 u_frame;
uniform float u_scale;
in vec2 v_at;
out vec4 o;
void main() { vec2 s = u_frame * u_scale; o = texture(u_in0, clamp(v_at * s, vec2(0.5), s - 0.5) / vec2(textureSize(u_in0, 0))); }`;
