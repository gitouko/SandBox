/**
 * 0.2.5's video effects on the GPU. `core/effects025.ts` is the CPU reference this mirrors;
 * positions are frame pixels from the top left, `u_scale` render pixels per frame pixel.
 * `u_kind` indexes KINDS_025; from 100 on the extra passes: 100 Chroma Keyer's mask, 101
 * Starburst's lights, 102 one step of a streak, 103 Starburst's sum with the picture, 104 Soft
 * Contrast's glow screened in, 105 its vignette.
 */
export const FX25 = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_tex;
uniform sampler2D u_aux;
uniform float u_scale;
uniform vec2 u_frame;
uniform int u_kind;
uniform float u_time;
uniform float u_p[32];
uniform vec4 u_c[4];
out vec4 o;

const float PI = 3.14159265358979;
vec4 tap(sampler2D t, vec2 p) {
  vec2 size = u_frame * u_scale;
  return texture(t, clamp(p * u_scale, vec2(0.5), size - 0.5) / vec2(textureSize(t, 0)));
}
vec4 at(vec2 p) { return tap(u_tex, p); }
vec4 straight(vec4 c) { return c.a > 1e-6 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 premul(vec3 rgb, float a) { return vec4(clamp(rgb, 0.0, 1.0) * a, a); }
float luma(vec3 c) { return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b; }
float smooth_(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float hash3(int x, int y, int z) {
  uint h = (uint(x) * 0x8da6b343u) ^ (uint(y) * 0xd8163841u) ^ (uint(z) * 0xcb1ab31fu);
  h = (h ^ (h >> 16)) * 0x7feb352du;
  h = (h ^ (h >> 15)) * 0x846ca68bu;
  h = h ^ (h >> 16);
  return float(h) / 4294967296.0;
}
// The picture read at p, going over to bg within a render pixel of its edges.
vec4 sampleOver(vec2 p, vec4 bg) {
  vec2 q = p * u_scale, size = u_frame * u_scale;
  vec2 k2 = clamp(q + 0.5, 0.0, 1.0) * clamp(size - q + 0.5, 0.0, 1.0);
  float k = k2.x * k2.y;
  if (k <= 0.0) return bg;
  return mix(bg, at(p), k);
}

// Deform: see deformBack and deformPixel.
bool deformBack(inout vec2 q) {
  float w = u_frame.x, h = u_frame.y, hw = w * 0.5, hh = h * 0.5;
  float x = q.x - 0.5 - u_p[12], y = q.y - 0.5 - u_p[13];
  float t = x * u_p[3];
  x -= y * u_p[2];
  y -= t;
  float across = y * ((u_p[5] - u_p[4]) / h) + u_p[4];
  if (across <= 1e-6) return false;
  x = ((x - hw) * hw) / across + hw;
  float up = x * ((u_p[7] - u_p[6]) / w) + u_p[6];
  if (up <= 1e-6) return false;
  y = ((y - hh) * hh) / up + hh;
  float v = ((y - hh) * (y - hh)) / (hh * hh);
  float l = v * u_p[10] - u_p[10], r = v * u_p[11] - u_p[11] + w;
  if (r - l <= 1e-6) return false;
  x = ((x - l) / (r - l)) * w;
  float u = ((x - hw) * (x - hw)) / (hw * hw);
  float tt = u * u_p[8] - u_p[8], bb = u * u_p[9] - u_p[9] + h;
  if (bb - tt <= 1e-6) return false;
  y = ((y - tt) / (bb - tt)) * h;
  q = vec2(x, y) + 0.5;
  return true;
}
vec4 deform(vec2 p) {
  vec4 bg = vec4(u_c[0].rgb * u_c[0].a, u_c[0].a);
  if (u_p[1] > 0.5) { vec2 q = p; return deformBack(q) ? sampleOver(q, bg) : bg; }
  vec4 acc = vec4(0.0);
  float n = 0.0, px = 1.0 / u_scale;
  for (int axis = 0; axis < 2; axis++) {
    vec2 d = axis == 0 ? vec2(0.5 * px, 0.0) : vec2(0.0, 0.5 * px);
    vec2 A = p - d, B = p + d;
    bool okA = deformBack(A), okB = deformBack(B);
    if (!okA || !okB) { acc += bg; n += 1.0; continue; }
    vec2 v = B - A;
    float len = abs(axis == 0 ? v.x : v.y) * u_scale;
    float count = min(256.0, floor(len + 1e-3) + 1.0);
    float st = len > 1e-6 ? 1.0 / len : 0.0;
    n += count;
    vec2 lo = min(A, B), hi = max(A, B);
    if (hi.x < -px || hi.y < -px || lo.x > u_frame.x + px || lo.y > u_frame.y + px) { acc += bg * count; continue; }
    for (int k = 0; k < 256; k++) {
      if (float(k) >= count) break;
      acc += sampleOver(A + v * (st * float(k)), bg);
    }
  }
  return acc / n;
}

vec3 pipMap(vec2 q) {
  float z = u_p[6] * q.x + u_p[7] * q.y + u_p[8];
  return vec3((u_p[0] * q.x + u_p[1] * q.y + u_p[2]) / z, (u_p[3] * q.x + u_p[4] * q.y + u_p[5]) / z, z);
}
vec4 pip(vec2 p) {
  if (u_p[10] < 0.5 || u_p[9] <= 0.0) return vec4(0.0);
  vec3 q = pipMap(p);
  if (q.z <= 1e-6) return vec4(0.0);
  float px = 1.0 / u_scale;
  float g = max(length(pipMap(p + vec2(px, 0.0)).xy - q.xy), length(pipMap(p + vec2(0.0, px)).xy - q.xy)) * u_scale;
  int n = int(clamp(ceil(g - 1e-3), 1.0, 8.0));
  vec4 acc = vec4(0.0);
  for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) {
    vec3 m = pipMap(p + (vec2(float(i), float(j)) + 0.5) / float(n) * px - 0.5 * px);
    if (m.z > 1e-6) acc += sampleOver(m.xy, vec4(0.0));
  }
  return acc * (u_p[9] / float(n * n));
}

vec4 newsprint(vec4 own, vec2 p) {
  vec4 s = straight(own);
  if (s.a <= 0.0) return vec4(0.0);
  float cell = u_p[0];
  int type = int(u_p[1]);
  vec3 ink3 = vec3(1.0);
  int layers = type == 2 ? 3 : 1;
  for (int k = 0; k < layers; k++) {
    vec2 org = u_frame * 0.5 + vec2(0.137, 0.071) + (layers == 3 ? vec2(cell * float(k) / 3.0, cell * float(k) / 6.0) : vec2(0.0));
    float row = floor((p.y - org.y) / (cell * 0.5));
    for (int jj = 0; jj < 2; jj++) {
      float j = row + float(jj);
      float shift = mod(j, 2.0) * 0.5;
      float i = floor((p.x - org.x) / cell - shift + 0.5);
      vec2 c = org + vec2((i + shift) * cell, j * cell * 0.5);
      vec4 m = straight(tap(u_aux, c));
      float dark = type == 0 ? 1.0 - min(m.r, min(m.g, m.b)) : type == 1 ? 1.0 - luma(m.rgb) : 1.0 - m[k];
      float r = 0.5 * cell * sqrt(clamp(dark, 0.0, 1.0));
      float cover = clamp((r - length(p - c)) * u_scale + 0.5, 0.0, 1.0) * min(1.0, 2.0 * r * u_scale);
      vec3 ink = type == 0 ? (dark > 1e-6 ? clamp(1.0 - (1.0 - m.rgb) / dark, 0.0, 1.0) : vec3(1.0)) : type == 1 ? vec3(0.0) : k == 0 ? vec3(0.0, 1.0, 1.0) : k == 1 ? vec3(1.0, 0.0, 1.0) : vec3(1.0, 1.0, 0.0);
      ink3 = layers == 3 ? ink3 * (1.0 - cover * (1.0 - ink)) : mix(ink3, ink, cover);
    }
  }
  float t = u_p[2];
  vec3 under = type == 1 ? mix(s.rgb, vec3(luma(s.rgb)), min(1.0, t * 8.0)) : s.rgb;
  return premul(mix(under, ink3, t), s.a);
}

float level(float v) {
  float t = clamp((v - u_p[1]) / u_p[2], 0.0, 1.0);
  return clamp(u_p[3] + (u_p[4] - u_p[3]) * (u_p[5] == 1.0 ? t : pow(t, u_p[5])), 0.0, 1.0);
}
vec3 colorDifference(vec3 c) { float y = luma(c); return vec3(0.492 * (c.b - y), 0.877 * (c.r - y), y); }
vec3 correct(vec3 c) {
  vec3 d = colorDifference(c);
  float lo = 1.0 - smooth_(0.0, 0.5, d.z), hi = smooth_(0.5, 1.0, d.z), mi = 1.0 - lo - hi;
  float U = (d.x + u_p[0] * lo + u_p[2] * mi + u_p[4] * hi) * u_p[6];
  float V = (d.y + u_p[1] * lo + u_p[3] * mi + u_p[5] * hi) * u_p[6];
  float Y = u_p[8] * (u_p[7] == 1.0 ? d.z : pow(max(0.0, d.z), u_p[7])) + u_p[9];
  float B = Y + U / 0.492, R = Y + V / 0.877;
  return vec3(R, (Y - 0.299 * R - 0.114 * B) / 0.587, B);
}
float keyMask(vec4 s) {
  vec3 c = colorDifference(s.rgb);
  float d = length(vec2(length(c.xy - vec2(u_p[0], u_p[1])) * u_p[8], (c.z - u_p[2]) * u_p[9]));
  return min(s.a, clamp((d - u_p[3]) / u_p[4], 0.0, 1.0));
}

float rayBound(vec2 q) {
  if (u_p[4] < 0.5) return 1.0;
  float e = length((q - u_p_xy()) / vec2(u_p[5], u_p[6]));
  return u_p[7] <= 1e-3 ? (e < 1.0 ? 1.0 : 0.0) : 1.0 - smooth_(1.0 - u_p[7], 1.0, e);
}
vec4 rayAt(vec2 q, int frame) {
  float b = rayBound(q);
  float k = b * (u_p[9] > 0.0 ? 1.0 + u_p[9] * (2.0 * hash3(int(floor(q.x)), int(floor(q.y)), frame) - 1.0) : 1.0);
  vec4 c = at(q);
  return vec4(c.rgb * k, c.a * b);
}

float softInside(vec2 p) {
  vec2 d = abs(p - vec2(u_p[14], u_p[15]));
  float e;
  if (u_p[9] > 0.5) e = (length(d / vec2(u_p[10], u_p[11])) - 1.0) * min(u_p[10], u_p[11]);
  else {
    vec2 q = d - vec2(u_p[10], u_p[11]) + u_p[13];
    e = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_p[13];
  }
  return 1.0 - smooth_(-u_p[12], u_p[12], e);
}

void main() {
  vec2 p = gl_FragCoord.xy / u_scale;
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec4 own = texelFetch(u_tex, ip, 0);
  int k = u_kind;
  if (k == 0) { o = u_p[0] == 0.0 ? own : deform(p); return; }
  if (k == 1) { o = pip(p); return; }
  if (k == 2) { o = u_p[2] <= 0.0 ? own : newsprint(own, p); return; }
  if (k == 3) {
    vec2 d = p - vec2(u_p[0], u_p[1]);
    vec2 l = vec2(d.x * u_p[4] + d.y * u_p[5], -d.x * u_p[5] + d.y * u_p[4]);
    o = u_p[7] < 0.5 || abs(l.x) > u_p[2] + 1e-3 || abs(l.y) > u_p[3] + 1e-3 ? vec4(0.0) : own * u_p[6];
    return;
  }
  if (k == 8) {
    vec4 r;
    for (int c = 0; c < 4; c++) r[c] = dot(own, vec4(u_p[c * 5], u_p[c * 5 + 1], u_p[c * 5 + 2], u_p[c * 5 + 3])) + u_p[c * 5 + 4];
    float a = clamp(r.a, 0.0, 1.0);
    o = vec4(clamp(r.rgb, 0.0, a), a);
    return;
  }
  if (k == 11) {
    if (u_p[0] == 0.0) { o = own; return; }
    vec3 m = vec3(0.0);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) m += at(p + vec2(float(i), float(j))).rgb * (float((2 - abs(i)) * (2 - abs(j))) / 16.0);
    o = vec4(clamp(own.rgb + (own.rgb - m) * u_p[0], 0.0, own.a), own.a);
    return;
  }
  if (k == 12) {
    vec2 d = vec2(u_p[0], u_p[1]) - p;
    float len = length(d);
    float reach = u_p[2] < 0.5 ? u_p[3] : len > 1e-6 ? min(u_p[3], len) / len : 0.0;
    if (reach <= 0.0) { o = own; return; }
    vec4 acc = vec4(0.0);
    float total = 0.0;
    for (int i = 0; i < 32; i++) {
      float t = float(i) / 31.0;
      float w = u_p[2] > 1.5 ? exp(-4.5 * t * t) : 1.0;
      acc += at(p + d * reach * t) * w;
      total += w;
    }
    o = acc / total;
    return;
  }
  if (k == 14) {
    int frame = int(floor(u_time * 30.0 + 1e-6));
    vec4 c0 = rayAt(p, frame);
    float base = luma(c0.rgb);
    vec4 acc = c0;
    float total = 1.0;
    if (u_p[3] > 0.0) for (int i = 1; i <= 40; i++) {
      vec4 c = rayAt(p + (u_p_xy() - p) * (u_p[3] * float(i) / 40.0), frame);
      float w = (1.0 - float(i) / 41.0) * (1.0 - u_p[2] * smooth_(0.0, 0.1, base - luma(c.rgb)));
      acc += c * w;
      total += w;
    }
    vec4 r = acc / total;
    r.rgb = mix(r.rgb * u_c[0].rgb, own.rgb, u_p[8]);
    float a = clamp(mix(r.a, own.a, u_p[8]), 0.0, 1.0);
    o = vec4(clamp(r.rgb, 0.0, a), a);
    return;
  }
  if (k == 102) {
    // One step of a streak: u_p 0-1 the direction (render pixels), 2 the step, 3 the decay per pixel, 4 the weights' sum.
    vec2 size = u_frame * u_scale;
    vec4 acc = vec4(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 q = gl_FragCoord.xy - vec2(u_p[0], u_p[1]) * (u_p[2] * float(i));
      if (q.x < 0.0 || q.y < 0.0 || q.x > size.x || q.y > size.y) break;
      acc += texture(u_tex, clamp(q, vec2(0.5), size - 0.5) / vec2(textureSize(u_tex, 0))) * pow(u_p[3], u_p[2] * float(i));
    }
    o = acc / u_p[4];
    return;
  }
  if (k == 101 && u_p[3] > 0.5) {
    own = vec4(0.0);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) own += at(p + vec2(float(i), float(j))) * (float((2 - abs(i)) * (2 - abs(j))) / 16.0);
  }
  vec4 s = straight(own);
  if (k == 4) {
    if (u_p[0] == 4.0) { float a = level(s.a); o = premul(s.rgb, a); return; }
    if (s.a <= 0.0) { o = vec4(0.0); return; }
    int ch = int(u_p[0]);
    vec3 c = s.rgb;
    if (ch == 0 || ch == 1) c.r = level(c.r);
    if (ch == 0 || ch == 2) c.g = level(c.g);
    if (ch == 0 || ch == 3) c.b = level(c.b);
    o = premul(c, s.a);
    return;
  }
  if (k == 5) { o = premul(s.rgb * u_p[0] + u_p[1], s.a); return; }
  if (k == 6) { o = s.a <= 0.0 ? vec4(0.0) : premul(correct(s.rgb), s.a); return; }
  if (k == 100) { o = vec4(vec3(keyMask(s)), 1.0); return; }
  if (k == 7) {
    float m = clamp(u_p[7] > 0.0 ? texelFetch(u_aux, ip, 0).r : keyMask(s), 0.0, 1.0);
    if (u_p[6] > 0.5) { o = vec4(m, m, m, 1.0); return; }
    vec3 c = s.rgb;
    if (u_p[5] > 1.5) c.b = min(c.b, max(c.r, c.g)); else if (u_p[5] > 0.5) c.g = min(c.g, max(c.r, c.b));
    o = premul(c, min(s.a, m));
    return;
  }
  if (k == 9) { o = premul(mix(s.rgb, vec3((s.r + s.g + s.b) / 3.0), u_p[0]), s.a); return; }
  if (k == 10) {
    vec4 m = straight(texelFetch(u_aux, ip, 0));
    o = premul(m.rgb + luma(s.rgb) - luma(m.rgb), s.a);
    return;
  }
  if (k == 101) {
    vec3 l = s.rgb * step(vec3(u_p[0]), s.rgb);
    float ll = luma(l);
    float b = (1.0 + (u_p[1] - 1.0) * ll * ll * ll * ll) / u_p[1];
    float edge = 1.0;
    if (u_p[5] > 0.0) {
      float ramp = max(1.0, u_p[6]);
      edge = clamp((min(p.x, u_frame.x - p.x) - u_p[5] * u_frame.x * 0.5) / ramp + 0.5, 0.0, 1.0) * clamp((min(p.y, u_frame.y - p.y) - u_p[5] * u_frame.y * 0.5) / ramp + 0.5, 0.0, 1.0);
    }
    o = vec4(l * (b * s.a * edge), 1.0);
    return;
  }
  if (k == 103) {
    vec4 b = u_p[4] > 0.5 ? vec4(0.0) : own;
    vec3 add = texelFetch(u_aux, ip, 0).rgb * u_p[2];
    float a = clamp(b.a + max(add.r, max(add.g, add.b)), 0.0, 1.0);
    o = vec4(clamp(b.rgb + add, 0.0, a), a);
    return;
  }
  if (k == 15) {
    float t = u_time;
    float sy = mod(p.y - fract(u_p[3] * t) * u_frame.y, u_frame.y);
    float sx = p.x;
    if (u_p[2] != 0.0) {
      // Cycles down the screen, how fast each wave runs, its share (TEARS in effects025.ts).
      vec3 waves = sin(2.0 * PI * (u_p[9] * vec3(1.0, 2.7, 6.1) * (p.y / u_frame.y) + fract(t * vec3(0.9, 1.7, 2.3))));
      sx += u_p[2] * dot(waves, vec3(0.6, 0.3, 0.1));
    }
    vec4 c4 = straight(sx < 0.0 || sx > u_frame.x ? vec4(0.0, 0.0, 0.0, own.a) : at(vec2(sx, sy)));
    vec3 c = c4.rgb;
    if (u_p[6] > 0.0) c = mix(c, vec3(hash3(int(floor(p.x / u_p[11])), int(floor(p.y / u_p[11])), int(floor(t * 30.0 + 1e-6)))), u_p[6]);
    c = pow(clamp(c, 0.0, 1.0), 1.0 - u_p[5] * vec3(0.25, 0.4, 0.55));
    float line = 1.0 - u_p[1] * 0.5 * (1.0 - cos(2.0 * PI * floor(p.y) / u_p[8]));
    int stripe = int(floor((floor(p.x) - u_p[7] * floor(floor(p.x) / u_p[7])) / (u_p[7] / 3.0)));
    vec3 grill = vec3(1.0 - 0.75 * u_p[0]);
    grill[min(2, stripe)] = 1.0;
    float top = fract((0.1 + 0.4 * u_p[4]) * t) * (u_frame.y + u_p[10]) - u_p[10];
    float band = u_p[4] > 0.0 && p.y >= top && p.y < top + u_p[10] ? 0.35 * u_p[4] * sin(PI * (p.y - top) / u_p[10]) : 0.0;
    o = premul(c * grill * (line * (1.0 + band)), c4.a);
    return;
  }
  if (k == 16) {
    float y = clamp(luma(s.rgb), 0.0, 1.0);
    float soft = y + (y * y * (3.0 - 2.0 * y) - y) * u_p[0] * 0.6;
    float stretched = min(1.0, soft * (1.0 + 0.35 * u_p[1] * soft));
    float Y = 0.3 * u_p[2] + stretched * (1.0 - 0.3 * u_p[2] - 0.3 * u_p[3]);
    vec3 v = clamp(s.rgb + Y - y, 0.0, 1.0);
    o = premul(mix(v, clamp(Y * u_c[0].rgb, 0.0, 1.0), u_p[4] * Y), s.a);
    return;
  }
  if (k == 104) {
    vec4 g = straight(texelFetch(u_aux, ip, 0));
    float m = luma(g.rgb) * u_p[5];
    o = premul(1.0 - (1.0 - s.rgb) * (1.0 - clamp(g.rgb * m, 0.0, 1.0)), s.a);
    return;
  }
  if (k == 105) {
    float m = (1.0 - softInside(p)) * u_p[8];
    vec4 e = u_p[7] < 1.5 ? texelFetch(u_aux, ip, 0) : u_p[7] < 2.5 ? vec4(0.0, 0.0, 0.0, own.a) : u_p[7] < 3.5 ? vec4(own.a) : vec4(0.0);
    o = mix(own, e, m);
    return;
  }
  o = own;
}`.replaceAll('u_p_xy()', 'vec2(u_p[0], u_p[1])');
