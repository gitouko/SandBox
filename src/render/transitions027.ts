/**
 * 0.2.7's transitions on the GPU: the same arithmetic as `core/transitions027.ts`, which is the
 * reference it is checked against (`tests/browser/effects.html`). Cards and custom gradients come
 * in `u_table`; A and B are already blurred where the plan asks for it.
 */

import { CARD_ROWS, GRADIENT_SIZE, P27 } from '../core/transitions027.ts';

export const TRANSITION_027 = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform sampler2D u_table;
uniform float u_aAlpha;
uniform float u_bAlpha;
uniform int u_aOver;
uniform int u_run;          // 0 cards, 1 blinds, 2 star, 3 flash, 4 cross, 5 page, 6 gradient
uniform int u_n;
uniform vec2 u_frame;
uniform float u_scale;
uniform float u_p[${P27}];
out vec4 o;

const float PI = 3.141592653589793;
vec4 sa(vec2 q) { vec2 uv = q * u_scale / vec2(textureSize(u_a, 0)); return texture(u_a, uv) * u_aAlpha; }
vec4 pb(vec2 q) { vec2 uv = q * u_scale / vec2(textureSize(u_b, 0)); return texture(u_b, uv) * u_bAlpha; }
vec4 pa(vec2 q) { vec4 a = sa(q); return u_aOver == 1 ? a + pb(q) * (1.0 - a.a) : a; }
vec4 pic(int which, vec2 q) { return which == 1 ? pb(q) : pa(q); }
float sm(float t) { float c = clamp(t, 0.0, 1.0); return c * c * (3.0 - 2.0 * c); }
float cover(float c, float size) { return clamp(min(c + 0.5, size - c + 0.5), 0.0, 1.0); }
vec4 over(vec4 a, vec4 b) { return a + b * (1.0 - a.a); }
float min4(vec4 v) { return min(min(v.x, v.y), min(v.z, v.w)); }
float max4(vec4 v) { return max(max(v.x, v.y), max(v.z, v.w)); }

vec4 entry(int k) { return texelFetch(u_table, ivec2(k % 1024, k / 1024), 0); }
vec4 cell(int i, int row) { return entry(i * ${CARD_ROWS} + row); }
vec4 cards(vec2 x) {
  vec4 res = vec4(0.0);
  for (int i = 0; i < u_n; i++) {
    vec4 r2 = cell(i, 2);
    float W = dot(r2.xyz, vec3(x, 1.0));
    if (W <= 0.0) continue;
    vec4 r0 = cell(i, 0);
    vec4 r1 = cell(i, 1);
    float u = dot(r0.xyz, vec3(x, 1.0)) / W;
    float v = dot(r1.xyz, vec3(x, 1.0)) / W;
    vec2 du = (r0.xy - u * r2.xy) / W;
    vec2 dv = (r1.xy - v * r2.xy) / W;
    float gu = max(1e-9, length(du));
    float gv = max(1e-9, length(dv));
    vec4 d = vec4(u / gu, (1.0 - u) / gu, v / gv, (1.0 - v) / gv);
    vec4 r4 = cell(i, 4);
    vec4 edges = cell(i, 5);
    float size = r2.w;
    float feather = r4.z;
    if (dot(edges, vec4(1.0)) > 0.0) {
      float inside = min4(d + (size + feather) * edges);
      float outside = max4(-d * edges);
      float band = outside <= size ? 1.0 : 1.0 - sm((outside - size) / max(1e-6, feather));
      float k = clamp(inside + 0.5, 0.0, 1.0) * band * r1.w;
      if (k > 0.0) res = over(vec4(cell(i, 6).rgb * k, k), res);
    }
    float cov = clamp(min4(d) + 0.5, 0.0, 1.0);
    if (cov <= 0.0) continue;
    vec4 s = cell(i, 3);
    float foot = max(gu * abs(s.z - s.x) * u_frame.x, gv * abs(s.w - s.y) * u_frame.y);
    int n = foot <= 1.01 ? 1 : foot <= 2.5 ? 2 : 4;
    vec4 c = vec4(0.0);
    for (int j = 0; j < n; j++) for (int k = 0; k < n; k++) {
      vec2 of = (vec2(float(k), float(j)) + 0.5) / float(n) - 0.5;
      vec2 uv = clamp(vec2(u + dot(du, of), v + dot(dv, of)), 0.0, 1.0);
      c += pic(int(r0.w + 0.5), mix(s.xy, s.zw, uv) * u_frame);
    }
    c /= float(n * n);
    c.rgb = min(vec3(c.a), c.rgb * r4.x + r4.y * c.a);
    res = over(c * cov * r1.w, res);
  }
  return res;
}

float passing(float p, float t, float feather, float least) {
  float s = max(feather * 0.5, least);
  return 1.0 - sm((t - ((1.0 + 2.0 * s) * p - s) + s) / (2.0 * s));
}
vec4 withBorder(int at, vec4 c, float t, float feather, float width, float least, float inner) {
  if (width <= 0.0) return c;
  float k = clamp(passing(min(1.0, u_p[0] + width * 0.25 * min(1.0, 8.0 * u_p[0])), t, feather, least) - inner, 0.0, 1.0);
  float a = k * max(c.a, 1.0);
  return mix(c, vec4(vec3(u_p[at], u_p[at + 1], u_p[at + 2]) * a, a), k);
}

float starRadius(float phi, float arms, float ratio) {
  float st = PI / arms;
  float f = abs(fract(phi / (2.0 * st) + 0.5) - 0.5) * 2.0 * st;
  return (ratio * sin(st)) / (ratio * sin(st - f) + sin(f));
}
float star(vec2 x) {
  vec2 q = x;
  if (u_p[16] > 0.5 && q.y > u_frame.y * 0.5) q.y = u_frame.y - q.y;
  if (u_p[17] > 0.5 && q.x > u_frame.x * 0.5) q.x = u_frame.x - q.x;
  vec2 d = (q - vec2(u_p[4], u_p[5])) * vec2(u_p[15] > 0.5 ? -1.0 : 1.0, u_p[14] > 0.5 ? -1.0 : 1.0);
  float ang = d.x == 0.0 && d.y == 0.0 ? 0.0 : atan(d.y, d.x);
  float t = clamp(length(d) / starRadius(ang - u_p[3], u_p[1], u_p[2]) / u_p[6], 0.0, 1.0);
  float u = t >= 1.0 ? 1.0 : fract(u_p[12] * t);
  float v = u_p[13] > 0.5 ? 1.0 - abs(2.0 * u - 1.0) : u;
  return u_p[18] > 0.5 ? 1.0 - v : v;
}

float hash(float fx, float fy) {
  uint n = (uint(int(fx)) * 0x27d4eb2du) ^ (uint(int(fy)) * 0x165667b1u);
  n = (n ^ (n >> 15)) * 0x85ebca6bu;
  n = (n ^ (n >> 13)) * 0xc2b2ae35u;
  return float((n ^ (n >> 16)) >> 8) / 16777216.0;
}
float valueNoise(float x, float y) {
  float i = floor(x);
  float j = floor(y);
  float u = sm(x - i);
  float v = sm(y - j);
  return mix(mix(hash(i, j), hash(i + 1.0, j), u), mix(hash(i, j + 1.0), hash(i + 1.0, j + 1.0), u), v);
}
float gray(int i, int j) { int k = j * ${GRADIENT_SIZE} + i; vec4 c = entry(k / 4); int m = k % 4; return m == 0 ? c.x : m == 1 ? c.y : m == 2 ? c.z : c.w; }
float gradientAt(int kind, vec2 x) {
  vec2 uv = x / u_frame;
  vec2 d = x - u_frame * 0.5;
  float r = length(d) / length(u_frame * 0.5);
  float turn = fract(atan(d.x, -d.y) / (2.0 * PI) + 1.0);
  float ax = x.x / u_frame.y;
  if (kind == 0) return uv.x;
  if (kind == 1) return uv.y;
  if (kind == 2) return (uv.x + uv.y) * 0.5;
  if (kind == 3) return r;
  if (kind == 4) return abs(uv.x - 0.5) + abs(uv.y - 0.5);
  if (kind == 5) return turn;
  if (kind == 6) return fract(r * 3.0 + 1.0 - turn);
  if (kind == 7) return fract(uv.x * 8.0);
  if (kind == 8) return (fract(uv.x * 8.0) + mod(floor(uv.x * 8.0) + floor(uv.y * 8.0 * u_frame.y / u_frame.x), 2.0)) * 0.5;
  if (kind == 9) return clamp((valueNoise(ax * 4.0, uv.y * 4.0) * 0.53 + valueNoise(ax * 8.0 + 17.0, uv.y * 8.0 + 5.0) * 0.27 + valueNoise(ax * 16.0 + 31.0, uv.y * 16.0 + 11.0) * 0.13 + valueNoise(ax * 32.0 + 3.0, uv.y * 32.0 + 7.0) * 0.07 - 0.15) / 0.7, 0.0, 1.0);
  if (kind == 10) return hash(floor(ax * 9.0), floor(uv.y * 9.0));
  if (kind == 11) return clamp((uv.y + 0.06 * sin(uv.x * 6.0 * PI) + 0.06) / 1.12, 0.0, 1.0);
  vec2 f = clamp(uv * ${GRADIENT_SIZE}.0 - 0.5, 0.0, ${GRADIENT_SIZE - 1}.0);
  ivec2 i = min(ivec2(${GRADIENT_SIZE - 2}), ivec2(f));
  vec2 g = f - vec2(i);
  return mix(mix(gray(i.x, i.y), gray(i.x + 1, i.y), g.x), mix(gray(i.x, i.y + 1), gray(i.x + 1, i.y + 1), g.x), g.y);
}

vec4 readPage(int which, vec2 at, float s, float sp, float phi, bool back) {
  vec2 g = at + vec2(u_p[2], u_p[3]) * (sp - s);
  float cov = cover(g.x, u_frame.x) * cover(g.y, u_frame.y);
  if (cov <= 0.0) return vec4(0.0);
  vec4 c = pic(which, g);
  float light = 0.5 + 0.5 * abs(cos(phi));
  float shine = 0.55 * pow(max(0.0, cos(phi - 2.4)), 24.0);
  float k = cov * (back ? u_p[9] : u_p[1] > 1.5 ? mix(u_p[9], 1.0, sm(u_p[0])) : 1.0);
  return vec4(min(vec3(c.a), c.rgb * light + vec3(u_p[11], u_p[12], u_p[13]) * shine * c.a), c.a) * k;
}
vec4 page(vec2 x) {
  vec2 dir = vec2(u_p[2], u_p[3]);
  float p = u_p[0];
  float mode = u_p[1];
  float lo = u_p[4];
  float S = u_p[5];
  float R = u_p[6];
  float f = u_p[7];
  float shift = u_p[8];
  float s = dot(x, dir) - lo;
  vec2 q = u_frame * 0.5 + (x - u_frame * 0.5) / (1.0 + u_p[10] * 2.0 * R);
  float ss = dot(q, dir) - lo;
  float r = (ss - f) / R;
  if (mode > 1.5) {
    vec4 res = pa(x);
    float rest = u_p[15];
    res = over(readPage(1, x, s, s + rest + (s >= f && R > 1.0 ? 2.0 * PI * R : 0.0), 0.0, false), res);
    if (R > 1.0) {
      float r1 = (s - f) / R;
      if (abs(r1) < 1.0) { float phi = r1 > 0.0 ? asin(r1) : 2.0 * PI + asin(r1); res = over(readPage(1, x, s, f + rest + R * phi, phi, false), res); }
      if (abs(r) < 1.0) { float phi = PI - asin(r); res = over(readPage(1, q, ss, f + rest + R * phi, phi, true), res); }
    }
    return res;
  }
  vec4 under = pb(x);
  float dark = s < f ? 1.0 - u_p[14] * exp(-(f - s) / (R + 1.0)) : 1.0;
  vec4 res = vec4(under.rgb * dark, under.a);
  res = over(readPage(0, x, s, s - shift, 0.0, false) * clamp(s - f + 0.5, 0.0, 1.0), res);
  float low = (f - s) / R;
  if (low > 0.0 && low < 1.0) { float phi = asin(low); res = over(readPage(0, x, s, f - R * phi - shift, phi, false), res); }
  if (mode < 0.5) {
    if (r > -1.0) { float phi = r < 0.0 ? PI + asin(r) : PI; res = over(readPage(0, q, ss, f - R * phi - max(0.0, ss - f) - shift, phi, true), res); }
  } else if (abs(r) < 1.0) { float phi = PI + asin(r); res = over(readPage(0, q, ss, f - R * phi - shift, phi, true), res); }
  return res;
}

vec4 block(int which, vec2 x, vec2 size) {
  if (size.x <= 1.001 && size.y <= 1.001) return pic(which, x);
  vec2 m = u_frame * 0.5;
  vec2 x0 = m + floor((x - m) / size + 0.5) * size - size * 0.5;
  vec4 c = vec4(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) c += pic(which, clamp(x0 + (vec2(float(i), float(j)) + 0.5) * 0.25 * size, vec2(0.5), u_frame - 0.5));
  return c / 16.0;
}
vec4 crossed(int which, vec2 x, float z, vec2 at, vec2 size) {
  return u_p[1] == 1.0 ? pic(which, at + (x - at) / z) : u_p[1] == 2.0 ? block(which, x, size) : pic(which, x);
}

void main() {
  vec2 x = gl_FragCoord.xy / u_scale;
  if (u_run == 0) { o = cards(x); return; }
  if (u_run == 5) { o = page(x); return; }
  if (u_run == 1) {
    float d = dot(x - u_frame * 0.5, vec2(u_p[1], u_p[2])) / u_p[3];
    float t = abs(fract(d + 0.5) - 0.5) * 2.0;
    o = mix(pa(x), pb(x), passing(u_p[0], t, u_p[4], 1.0 / u_p[3]));
    return;
  }
  if (u_run == 2) {
    float t = star(x);
    float least = min(0.25, 0.75 * u_p[12] / u_p[6]);
    float k = passing(u_p[0], t, u_p[7], least);
    o = withBorder(9, mix(pa(x), pb(x), k), t, u_p[7], u_p[8], least, k);
    return;
  }
  if (u_run == 6) {
    float g = gradientAt(int(u_p[1] + 0.5), x);
    float t = u_p[3] > 0.5 ? 1.0 - g : g;
    float k = passing(u_p[0], t, u_p[2], 0.002);
    o = withBorder(5, mix(pa(x), pb(x), k), t, u_p[2], u_p[4], 0.002, k);
    return;
  }
  if (u_run == 3) {
    vec4 c = mix(pa(x), pb(x), u_p[0]);
    float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
    float white = u_p[1] * u_p[1];
    vec3 v = min(vec3(1.0), c.rgb + vec3(u_p[2], u_p[3], u_p[4]) * l * u_p[1] * 2.0);
    float a = c.a + (1.0 - c.a) * white;
    o = vec4(min(vec3(a), v + (1.0 - v) * white), a);
    return;
  }
  o = mix(crossed(0, x, u_p[2], vec2(u_p[4], u_p[5]), vec2(u_p[8], u_p[9])), crossed(1, x, u_p[3], vec2(u_p[6], u_p[7]), vec2(u_p[10], u_p[11])), u_p[0]);
}`;
