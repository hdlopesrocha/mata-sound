// ---------------------------------------------------------------------------
// Adapted from Amazing VR shaders/common.glsl + stage.frag (2D flat stage).
// WebGL2 / GLSL ES 3.00. The UBO is replaced by uniforms; all effect maths is
// kept verbatim unless marked with a "MATA 2D" comment.
// ---------------------------------------------------------------------------
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex0; // reaction-diffusion (Turing) or Physarum trail (Mycelial)
uniform sampler2D uTex1; // Physarum trail for Aurora Mycelium

uniform float uAspect;
uniform float uTime;
uniform vec3 uPalette[5];
uniform vec4 uSignals;   // A, A1(mass), A2(structure), A3(detail)
uniform vec4 uSignals2;  // MOD, MOD1, MOD2, MOD3
uniform vec4 uEnergies;  // heat, mass, flow, light
uniform float uFxBeat;   // beat pulse
uniform vec4 uAudio;     // bass, mid, high, level
uniform vec2 uAudio2;    // beat envelope, live audio active
uniform vec4 uPointer;   // x, y, drag dx, drag dy
uniform vec4 uMotion;    // gyro, accel, flow, touch
uniform vec4 uAxes;      // detailGain, structureGain, massGain, intensity

float bandBass() { return clamp(uAudio.x, 0.0, 1.0); }
float bandMid() { return clamp(uAudio.y, 0.0, 1.0); }
float bandHigh() { return clamp(uAudio.z, 0.0, 1.0); }
float bandLevel() { return clamp(uAudio.w, 0.0, 1.0); }
float bandBeat() { return clamp(uAudio2.x, 0.0, 1.0); }
float bandActive() { return clamp(uAudio2.y, 0.0, 1.0); }

// MATA 2D controller axes recovered from the mapped signals (0.5 = neutral).
float ctrlD() { return clamp((uSignals.w - 0.5) * 2.0, -1.5, 1.5); }
float ctrlS() { return clamp((uSignals.z - 0.5) * 2.0, -1.5, 1.5); }
float ctrlM() { return clamp((uSignals.y - 0.5) * 2.0, -1.5, 1.5); }

const float MD_PI = 3.141592653589793;
const float MD_TAU = 6.283185307179586;

vec3 pal(float x) {
    x = clamp(x, 0.0, 1.0) * 4.0;
    int i = int(floor(x));
    float f = x - float(i);
    f = f * f * (3.0 - 2.0 * f);
    int j = min(i + 1, 4);
    return mix(uPalette[i].rgb, uPalette[j].rgb, f);
}

vec3 palCyc(float x) {
    x = fract(x) * 4.0;
    int i = int(floor(x)) % 4;
    float f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(uPalette[i].rgb, uPalette[i + 1].rgb, f);
}

mat2 rot2(float a) {
    float c = cos(a), s = sin(a);
    return mat2(c, -s, s, c);
}

float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
}
float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
}
vec3 hash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
}
float hash31(float p) {
    return fract(sin(p * 127.1 + 311.7) * 43758.5453);
}

float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) {
        s += a * vnoise(p);
        p = m * p * 2.03 + 11.7;
        a *= 0.5;
    }
    return s;
}

float fbm3(vec2 p) {
    float s = 0.0, a = 0.5;
    mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
        s += a * vnoise(p);
        p = m * p * 2.07 + 7.3;
        a *= 0.5;
    }
    return s / 0.875;
}

float luma(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
}



// ---------------------------------------------------------------------------
// Shared SDF helpers
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 5 || STAGE_EFFECT == 6
float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}

float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

#if STAGE_EFFECT == 0 || STAGE_EFFECT == 5
vec3 backdropSpace(vec2 p, vec2 uv, float t) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    float r = length(p);
    float a = atan(p.y, p.x);
    float n = fbm3(p * 3.2 + vec2(t * 0.04, -t * 0.03));
    vec3 col = mix(pal(0.0) * 0.035, pal(0.2) * 0.12, smoothstep(0.65, 0.05, r));
    col += pal(0.55) * 0.10 * smoothstep(0.45, 0.85, n) * (0.5 + 0.5 * smoothstep(0.9, 0.1, r));
    // Concentric Zome-like halo behind the portal wall.
    float rings = 0.5 + 0.5 * sin(r * (38.0 + 12.0 * aM) - t * (0.7 + 0.9 * aM) + a * 3.0 + n * 5.0);
    col += pal(0.35) * pow(rings, 6.0) * 0.16 * smoothstep(0.9, 0.25, r) * (0.8 + 0.6 * aH);
    col += pal(0.85) * exp(-r * r * (16.0 + 6.0 * aB)) * (0.10 + 0.24 * aB + 0.08 * aBt);
    // Stars
    vec2 starUV = uv * vec2(uAspect * 120.0, 120.0);
    vec2 cell = floor(starUV);
    vec2 f = fract(starUV) - 0.5;
    float h = hash21(cell);
    col += vec3(0.8, 0.9, 1.0) * step(0.955 - 0.030 * aH, h) * smoothstep(0.18, 0.0, length(f - (hash22(cell) - 0.5) * 0.6))
           * (0.5 + 0.5 * sin(t * (2.0 + 3.0 * aH) + h * 80.0)) * (1.0 + 1.6 * aH);
    col *= 0.92 + 0.14 * aB + 0.10 * aM;
    return col;
}

// ---------------------------------------------------------------------------
// Effect 5 — Zome Portals (layered spherical windows into other worlds)
// ---------------------------------------------------------------------------
vec3 portalWorld(int id, vec2 q, float t) {
    vec3 col = vec3(0.0);
    if (id == 0) {
        // 0 — Ocean at dusk
        float hor = -0.10;
        vec3 sky = mix(pal(0.35), pal(0.65), smoothstep(hor, 0.55, q.y));
        sky += pal(0.2) * 0.25 * fbm3(q * 3.0 + vec2(t * 0.08, 0.0));
        vec2 sp = q - vec2(0.24, 0.20);
        float sr = length(sp);
        sky += pal(0.95) * (exp(-sr * sr * 80.0) * 1.4 + exp(-pow((sr - 0.16) * 26.0, 2.0)) * 0.4);
        if (q.y < hor) {
            float d = hor - q.y;
            float wv = sin(q.x * 14.0 + d * 46.0 - t * 2.4 + sin(q.x * 5.0 + t) * 1.2);
            float wv2 = sin(q.x * 27.0 - d * 72.0 + t * 1.7);
            vec3 water = mix(pal(0.25) * 0.2, pal(0.75), 0.5 + 0.5 * wv);
            water += pal(0.95) * pow(smoothstep(0.55, 1.0, wv * 0.5 + 0.5), 3.0) * 0.9;
            water += pal(0.85) * 0.5 * exp(-pow((q.x - 0.24) * 6.0, 2.0)) * (0.5 + 0.5 * wv2) * (1.0 - d);
            sky = mix(sky, water, smoothstep(0.0, 0.015, d));
        }
        col = sky;
    } else if (id == 1) {
        // 1 — Canyon world
        vec3 sky = mix(pal(0.75), pal(0.4), smoothstep(-0.1, 0.5, q.y));
        sky += pal(0.95) * exp(-pow(length(q - vec2(-0.2, 0.22)) * 5.5, 2.0)) * 1.3;
        float r1 = -0.02 + 0.12 * sin(q.x * 3.2 + 0.5) + 0.04 * sin(q.x * 8.0 + 1.0);
        float r2 = -0.17 + 0.09 * sin(q.x * 4.1 + 2.2) + 0.03 * sin(q.x * 11.0);
        float strat = fbm3(vec2(q.x * 6.0, q.y * 22.0));
        vec3 rock1 = mix(pal(0.15), pal(0.65), strat) * 0.75;
        vec3 rock2 = mix(pal(0.0) * 0.3, pal(0.3), strat) * 0.55;
        if (q.y < r2) col = rock2 * 0.7;
        else if (q.y < r1) col = rock1;
        else col = sky;
        col += pal(0.95) * 0.25 * exp(-max(r1 - q.y, 0.0) * 16.0) * step(r1, q.y);
    } else if (id == 2) {
        // 2 — Aurora sky
        col = mix(pal(0.0) * 0.15, pal(0.15) * 0.3, smoothstep(-0.5, 0.5, q.y));
        col += pal(0.2) * 0.22 * (fbm3(q * 2.5 + t * 0.05));
        for (int i = 0; i < 3; i++) {
            float fi = float(i);
            float yy = 0.10 - 0.15 * fi + 0.12 * sin(q.x * 3.0 + t * 0.5 + fi * 1.7) + 0.05 * sin(q.x * 7.0 - t * 0.8 + fi);
            float band = exp(-pow((q.y - yy - 0.05 * sin(q.x * 13.0 + t * 1.2 + fi)) * (7.0 + fi), 2.0));
            float curtain = 0.55 + 0.45 * pow(0.5 + 0.5 * sin(q.x * 34.0 + fi * 2.0 + t * 0.6), 5.0);
            vec3 ac = (i % 2 == 0) ? pal(0.45 + 0.1 * fi) : pal(0.7 + 0.08 * fi);
            col += mix(pal(0.85), ac, 0.6) * band * curtain * (0.55 + 0.25 * fi);
        }
        // Reflection lake and pines
        float ridge = 0.08 * sin(q.x * 10.0) + 0.12;
        if (q.y < -0.22) {
            vec3 water = mix(pal(0.1) * 0.25, pal(0.55) * 0.55, 0.5 + 0.5 * sin(q.x * 12.0 + q.y * 48.0 - t));
            water += pal(0.45) * 0.3 * exp(-pow((q.y + 0.26) * 12.0, 2.0)) * (0.5 + 0.5 * sin(q.x * 16.0 + t));
            col = mix(water, col * 0.35, 0.25);
        } else if (q.y < -0.22 + ridge) {
            col = mix(col, pal(0.05) * 0.25, 0.8);
        }
    } else if (id == 3) {
        // 3 — Emerald forest
        col = mix(pal(0.45) * 0.25, pal(0.75) * 0.35, smoothstep(-0.45, 0.5, q.y));
        col += pal(0.95) * 0.28 * exp(-pow((q.x - 0.15 - 0.25 * q.y) * 4.0, 2.0)) * (0.6 + 0.4 * fbm3(q * 4.0 + t * 0.05));
        for (int i = 0; i < 5; i++) {
            float fi = float(i);
            vec2 c = vec2(0.36 * sin(fi * 2.3 + 0.5) + 0.08 * sin(t * 0.4 + fi), 0.30 * cos(fi * 1.7 + 0.2));
            float rr = length(q - c);
            col += pal(0.55 + 0.1 * fi) * (exp(-rr * rr * 90.0) + exp(-pow((rr - 0.045) * 55.0, 2.0)) * 0.5) * 0.6;
        }
        float fern = fbm3(vec2(q.x * 14.0 + sin(q.y * 12.0 + t * 0.4), q.y * 5.0));
        if (q.y < -0.22 + 0.08 * sin(q.x * 12.0)) {
            col = mix(pal(0.4) * 0.12, pal(0.7), smoothstep(0.35, 0.75, fern)) * 0.85;
        }
        col += pal(0.6) * 0.22 * exp(-pow((q.y + 0.25) * 12.0, 2.0)) * (0.6 + 0.4 * sin(q.x * 9.0 + t));
    } else {
        // 4 — Prism / magma crystal cavern
        float r = length(q);
        float a = atan(q.y, q.x);
        float shard = 0.5 + 0.5 * sin(a * 9.0 + sin(r * 12.0 - t * 0.8) * 1.5);
        float stri = pow(0.5 + 0.5 * sin(r * 46.0 - a * 7.0 + t * 1.1), 3.0);
        col = palCyc(a / MD_TAU + r * 0.7 + t * 0.03) * (0.35 + 0.65 * shard) * (0.45 + 0.55 * stri);
        col += palCyc(0.35 + a / MD_TAU) * 0.85 * exp(-r * r * 8.0);
        col += vec3(1.0, 0.9, 0.8) * exp(-r * r * 120.0) * 0.9;
    }
    return max(col, 0.0) * 1.15;
}

vec3 fxZomePortals(vec2 p, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    // MATA 2D panorama: raise the portal-spread clamp so five windows fan across the wide frame.
    float sx = clamp(aspect / 1.78, 0.58, 2.6) * (1.0 + 0.15 * aB + 0.08 * ctrlM());
    float sr = clamp(aspect / 1.78, 0.70, 1.06) * (1.0 + 0.22 * aB + 0.07 * aBt) * (1.0 + 0.06 * ctrlM());
    vec3 col = backdropSpace(p, uv, t);
    const float xs[5] = float[5](-0.60, -0.31, 0.0, 0.31, 0.60);
    const float rs[5] = float[5](0.130, 0.185, 0.235, 0.185, 0.130);
    int ids[5] = int[5](0, 1, 2, 3, 4);
    for (int k = 0; k < 5; k++) {
        vec2 c = vec2(xs[k] * sx, 0.015 * sin(t * (0.5 + 0.7 * aM) + float(k) * 1.3) * (1.0 + 0.7 * aH) + 0.028 * ctrlS() * sin(t * 0.9 + float(k) * 1.7));
        float rad = rs[k] * sr;
        float d = sdHexagon(p - c, rad);
        float inner = smoothstep(0.004, -0.006, d);
        if (inner > 0.001) {
            vec2 lq = (p - c) / (rad * 0.93);
            lq = rot2(0.05 * sin(t * (0.3 + 0.5 * aM) + float(k)) + 0.16 * aM + 0.45 * ctrlS()) * lq;
            vec3 world = portalWorld(ids[k], lq * 1.05, t * (1.0 + 0.30 * aM) + float(k) * 4.0 + 0.5 * aM);
            // Glassy curvature highlight inside the window.
            world *= 1.0 - 0.28 * smoothstep(0.55, 1.0, length(lq));
            world += vec3(0.5, 0.6, 0.8) * (0.10 + 0.12 * aH + 0.08 * ctrlD()) * smoothstep(0.2, 0.0, abs(lq.x + 0.35));
            world *= 0.92 + 0.18 * aB + 0.14 * aH + 0.08 * aBt;
            world += pal(0.50 + 0.30 * aM) * 0.06 * aM;
            col = mix(col, world, inner);
        }
        // Carved gilded frame with pulse.
        float pulse = 0.75 + 0.25 * sin(t * (1.4 + 0.8 * aM) + float(k) * 1.9) + 0.18 * uFxBeat + 0.22 * aH + 0.12 * aBt + 0.10 * ctrlD() + 0.06 * ctrlM();
        float frame = exp(-abs(d) * (190.0 - 70.0 * rs[k])) * 1.15;
        float halo = exp(-max(d, 0.0) * 22.0) * (1.0 - inner) * (0.28 + 0.32 * aB);
        col += mix(pal(0.65), pal(0.95), 0.5) * (frame + halo) * pulse;
        if (k == 0 || k == 4) {
            float corner = sdBox(p - c, vec2(rad * 0.86, rad * 0.86));
            col += pal(0.85) * exp(-abs(corner) * 120.0) * 0.3 * inner;
        }
    }
    // Floating portal sigils at the corners.
    for (int k = 0; k < 4; k++) {
        vec2 c = vec2((k % 2 == 0 ? -1.0 : 1.0) * (aspect * 0.5 - 0.11), (k < 2 ? 0.34 : -0.34) + 0.025 * sin(t * 0.6 + float(k)));
        float rr = length(p - c) - 0.055 * (1.0 + 0.25 * aB);
        col += pal(0.35 + 0.15 * float(k) + 0.10 * aM) * (exp(-abs(rr) * 110.0) * 0.8 + exp(-abs(sdHexagon(p - c, 0.035)) * 150.0) * 0.45) * (0.82 + 0.40 * aH + 0.16 * aBt);
    }
    return col;
}
#endif // STAGE_EFFECT == 0 || STAGE_EFFECT == 5

// ---------------------------------------------------------------------------
// Effect 6 — Alchemy Pulse stage
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 6
vec3 fxAlchemy(vec2 p, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    float r = length(p);
    float a = atan(p.y, p.x);
    // Dark cosmic vessel.
    vec3 col = pal(0.0) * 0.028;
    col += pal(0.10) * 0.06 * (0.4 + 0.6 * fbm(p * 3.4 + vec2(sin(t * 0.11), cos(t * 0.09))));
    // Swirling plasma field in polar coordinates.
    float swirlAng = a + (0.32 + 0.22 * aM + 0.10 * ctrlS()) * sin(r * (9.0 + 2.5 * aB + 1.5 * ctrlM()) - t * (0.55 + 0.75 * aM));
    vec2 q = vec2(cos(swirlAng), sin(swirlAng)) * (r * 4.2) + vec2(0.0, t * (0.10 + 0.18 * aH));
    float warp = fbm(q + fbm(q * 1.5 + 3.1 + t * (0.06 + 0.10 * aM)) * (1.15 + 0.35 * aB));
    float plasma = smoothstep(0.44 - 0.12 * aB - 0.05 * ctrlM(), 0.80 - 0.10 * aH, warp);
    col += pal(0.30 + 0.12 * aM) * plasma * (0.10 + 0.14 * aH) * smoothstep(0.9, 0.05, r);
    // Four elemental energy arms: Heat (0), Mass (1), Flow (2), Light (3).
    for (int k = 0; k < 4; k++) {
        float fk = float(k);
        float armA = fk * MD_PI * 0.5 + 0.85 + 0.13 * sin(t * (0.30 + 0.55 * aM + 0.35 * ctrlS()) + fk * 1.7) + 0.18 * aM + 0.26 * ctrlS();
        float da = atan(sin(a - armA), cos(a - armA));
        float arm = exp(-pow(da * (2.7 - 0.45 * aB - 0.25 * ctrlD()), 2.0)) * smoothstep(0.86 + 0.08 * aH, 0.05, r)
                  * smoothstep(0.025 + 0.015 * aB, 0.14 + 0.03 * aB, r);
        float flowWave = 0.55 + 0.45 * sin(r * (46.0 + 12.0 * aH + 6.0 * ctrlD()) - t * (2.1 + 1.8 * aM + 1.2 * ctrlS()) + 2.0 * sin(da * 8.0 + fk) + fk * 1.3);
        vec3 ac = pal(0.08 + 0.28 * fk + 0.12 * aM);
        ac = mix(ac, pal(0.96), 0.10 + 0.06 * fk + 0.12 * aH);
        float e = 0.35 + 0.65 * uEnergies[k];
        col += ac * arm * (0.34 + 0.52 * plasma + 0.55 * flowWave * (0.45 + 0.55 * plasma)) * e * (1.38 + 0.22 * aH + 0.14 * aBt);
        // A billowing plume nested along each arm.
        vec2 cp = vec2(cos(armA), sin(armA)) * (0.33 + 0.03 * sin(t * 0.9 + fk * 2.0) + 0.06 * aB);
        vec2 dd = rot2(-armA) * (p - cp);
        float plume = exp(-pow(dd.y / (0.055 + 0.016 * fk + 0.030 * aB + 0.018 * aH), 2.0)) * smoothstep(0.42, 0.0, abs(dd.x));
        col += ac * plume * (0.42 + 0.55 * flowWave) * (0.60 + 0.40 * plasma) * 0.90 * e * (1.0 + 0.20 * aM);
        // Elemental orb at the arm's heart.
        float orr = length(p - cp);
        col += ac * (exp(-orr * orr * (950.0 - 250.0 * aB)) * 1.55 + exp(-pow((orr - (0.045 + 0.020 * aH)) * 55.0, 2.0)) * 0.55)
               * (0.7 + 0.35 * uFxBeat + 0.35 * aBt);
    }
    // Beat rings and the central alchemical sigil.
    float rings = exp(-pow((r - (0.15 + 0.05 * uFxBeat + 0.05 * aB + 0.03 * aBt + 0.035 * ctrlM())) * 28.0, 2.0)) * 0.42;
    rings += exp(-pow((r - (0.30 + 0.05 * aM + 0.03 * ctrlM())) * 24.0, 2.0)) * 0.24;
    rings += exp(-pow((r - (0.50 + 0.06 * aH) + 0.02 * sin(t * (0.5 + 0.6 * aM))) * 18.0, 2.0)) * 0.12;
    col += pal(0.92) * rings * (0.45 + 0.55 * uFxBeat) * (0.5 + 0.5 * smoothstep(0.65, 0.15, r)) * (1.0 + 0.45 * aH);
    float sig = sdHexagon(p, 0.082 + 0.020 * aM + 0.010 * aB);
    col += pal(0.88 + 0.08 * aM) * exp(-abs(sig) * (120.0 + 30.0 * aH)) * 0.85;
    col += pal(0.62) * exp(-pow((r - (0.125 + 0.04 * aB) - 0.02 * sin(a * 3.0 + t * (1.0 + 0.5 * aM))) * 52.0, 2.0)) * 0.55;
    float star = pow(0.5 + 0.5 * cos(a * 8.0 + t * (0.2 + 0.5 * aM)), 10.0) * exp(-r * 8.5);
    col += pal(0.95) * star * (0.38 + 0.35 * aM + 0.25 * aBt);
    // Sparse sparks.
    vec2 sc = uv * vec2(aspect * 70.0, 70.0);
    float sh = hash21(floor(sc));
    col += pal(0.9) * step(0.972 - 0.035 * aH - 0.025 * ctrlD(), sh) * smoothstep(0.2, 0.0, length(fract(sc) - 0.5))
         * (0.45 + 0.45 * sin(t * (3.0 + 3.0 * aM) + sh * 90.0)) * (1.0 + 1.4 * aH);
    col *= 1.0 - 0.32 * pow(length((uv - 0.5) * vec2(1.05, 1.0)) * 1.32, 2.25);
    col *= 0.95 + 0.08 * aB + 0.06 * aM + 0.05 * aH;
    return col;
}
#endif // STAGE_EFFECT == 6
#endif // STAGE_EFFECT == 0 || 5 || 6

// ---------------------------------------------------------------------------
// Effect 7 — Chromatic Breath (G.1, curl-noise chromofluid)
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 7 || STAGE_EFFECT == 16
vec2 curlFlow(vec2 q, float tt, float curlAmt) {
    vec2 v = vec2(0.085 + 0.045 * sin(tt * 0.31), 0.0);
    const float kx[3] = float[3](2.2, 3.6, 5.2);
    const float ky[3] = float[3](2.7, 4.3, 3.4);
    const float am[3] = float[3](0.62, 0.40, 0.24);
    const float sp[3] = float[3](0.42, -0.55, 0.66);
    for (int i = 0; i < 3; i++) {
        float fi = float(i);
        float px = q.x * kx[i] + fi * 1.7 + sp[i] * tt;
        float py = q.y * ky[i] - fi * 0.9 - sp[i] * tt * 0.65;
        v.x += curlAmt * am[i] * ky[i] * sin(px) * cos(py);
        v.y -= curlAmt * am[i] * kx[i] * cos(px) * sin(py);
    }
    // Three bounded vortices with alternating spin.
    for (int i = 0; i < 3; i++) {
        float fi = float(i);
        float ang = fi * MD_TAU * 0.333 + tt * (0.14 + 0.04 * fi);
        vec2 c = vec2(0.25 * cos(ang), 0.27 * sin(ang * 1.13 + 0.7)) + vec2(0.0, 0.05 * sin(tt * 0.4 + fi));
        vec2 d = q - c;
        float rc = 0.14 + 0.03 * fi;
        float qn = length(d) / rc;
        float tang = (2.0 * qn / (1.0 + qn * qn)) / rc;
        float sgn = (i % 2 == 0) ? 1.0 : -1.0;
        float str = sgn * (0.34 + 0.14 * sin(tt * 0.37 + fi * 2.1) + 0.26 * uEnergies.x);
        v += vec2(-d.y, d.x) * tang * str;
        v -= d * tang * 0.10 * (sgn > 0.0 ? 1.0 : 0.4);
    }
    return v;
}

float dyeBase(vec2 q, float tt, int k, float breath) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh();
    float fk = float(k);
    float cy = -0.285 + fk * 0.19;
    cy += 0.072 * sin(q.x * 2.3 - tt * 0.48 + fk * 1.55) + 0.028 * sin(q.x * 5.1 - tt * 1.25 + fk * 2.3);
    float w = max(0.012, 0.070 + 0.028 * sin(q.x * 3.1 + fk * 1.9 + tt * 0.2) + 0.040 * aB - 0.014 * aH + 0.020 * ctrlM());
    float x = (q.y - cy) / max(0.025, w);
    float band = 1.0 / (1.0 + x * x * 1.6);
    band *= band;
    float pulse = 0.5 + 0.5 * sin(q.x * (7.5 + 2.0 * aH + 1.5 * ctrlD()) - tt * (2.3 + 2.4 * breath + 1.6 * aM + 0.8 * ctrlS()) + fk * 1.5 + 0.5 * sin(q.y * 7.0 + fk + 2.0 * aB));
    float puffs = smoothstep(0.18, 0.72, pulse);
    float filx = (q.y - cy - 0.055 * sin(q.x * 4.0 + tt * 0.5 + fk * 2.0)) / (w * 0.36);
    float fil = 1.0 / (1.0 + filx * filx * 2.2);
    return (band * (0.24 + 0.76 * puffs) + fil * (0.36 + 0.10 * aH + 0.08 * ctrlD())) * (0.75 + 0.35 * uEnergies.x + 0.12 * ctrlM())
         * (0.90 + 0.18 * aB + 0.12 * aM);
}

vec3 chromaticBreath(vec2 p, vec2 uv, float t, float strength) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    float breath = 0.5 + 0.5 * sin(t * (1.15 + 0.55 * aM) + 0.7) + 0.16 * aB;
    float curlAmt = 0.86 + 0.45 * uMotion.z + 0.25 * uEnergies.z + 0.12 * sin(t * 0.3) + 0.60 * aM + 0.35 * aB + 0.55 * ctrlS();
    vec2 pos = p * (1.0 + 0.10 * aB + 0.06 * ctrlM());
    vec3 dens = vec3(0.0);
    float dt = 0.078;
    const int STEPS = 5;
    for (int s = 0; s < STEPS; s++) {
        float tt = t - float(s) * dt;
        float wdecay = 1.0 - 0.11 * float(s);
        dens.x += dyeBase(pos, tt, 0, breath) * wdecay;
        dens.y += dyeBase(pos, tt, 1, breath) * wdecay;
        dens.z += dyeBase(pos, tt, 2, breath) * wdecay;
        // The fourth pigment (violet/gold accent) reuses a counter-moving band.
        pos += curlFlow(pos, tt, curlAmt) * dt;
    }
    float d0 = dens.x * 0.178;
    float d1 = dens.y * 0.178;
    float d2 = dens.z * 0.178;
    float d3 = dyeBase(pos * 1.05 + vec2(0.0, 0.01), t - 0.35, 3, breath) * 0.165;
    vec3 col = vec3(0.0);
    col += pal(0.02) * (1.0 - exp(-2.6 * d0));
    col += pal(0.27) * (1.0 - exp(-2.6 * d1));
    col += pal(0.52) * (1.0 - exp(-2.6 * d2));
    col += pal(0.78) * (1.0 - exp(-2.6 * d3));
    float sum = d0 + d1 + d2 + d3;
    col += vec3(1.0, 0.92, 0.78) * smoothstep(0.75, 1.55, sum) * 0.55;
    // Deep cosmic ink backdrop.
    vec3 bg = pal(0.0) * 0.025 + pal(0.15) * 0.05 * (0.5 + 0.5 * fbm(p * 3.0 + vec2(t * 0.03, 0.0)));
    col += bg;
    // Nozzle flare on the left edge, breathing with the clock.
    vec2 noz = vec2(-aspect * 0.5 + 0.055, 0.0);
    vec2 nd = p - noz;
    float flare = exp(-dot(nd, nd) * (90.0 - 25.0 * aB)) * 0.9 + exp(-pow(nd.y * (14.0 + 6.0 * aH), 2.0)) * exp(-max(nd.x, 0.0) * 7.0) * 0.35;
    col += pal(0.95) * flare * (0.55 + 0.45 * breath + 0.22 * aH + 0.12 * aBt + 0.12 * ctrlD()) * 1.2;
    // Importance-sampled sparkles: cell sparkles drifting with the flow.
    vec2 sp = rot2(t * 0.04) * p;
    vec2 sc = sp * vec2(aspect * 78.0, 78.0);
    vec2 cid = floor(sc);
    float h = hash21(cid);
    vec2 off = (hash22(cid + 3.1) - 0.5) * 0.7;
    float tw = 0.55 + 0.45 * sin(t * (2.0 + 3.0 * h) + h * 60.0);
    float star = step(0.905 - 0.045 * aH - 0.03 * ctrlD(), h) * smoothstep(0.17 + 0.05 * aH, 0.0, length(fract(sc) - 0.5 - off));
    float local = smoothstep(0.05, 0.45, sum + 0.25 * fbm(p * 2.0));
    col += pal(0.90 + 0.08 * h) * star * tw * local * (1.1 + 1.8 * h) * (0.7 + 0.5 * breath) * (1.0 + 0.8 * aH + 0.3 * aBt);
    // Flare star cross at the nozzle.
    col += vec3(1.0, 0.92, 0.8) * exp(-abs(nd.y) * 190.0) * exp(-abs(nd.x) * 14.0) * 0.7 * breath;
    // Vignette and grain
    float vig = 1.0 - 0.28 * pow(length(vUv - 0.5) * 1.35, 2.2);
    col *= vig;
    col += (hash21(uv * 1000.0 + t) - 0.5) * 0.015;
    col *= 0.95 + 0.08 * aB + 0.06 * aM + 0.06 * aH;
    return col * strength;
}
#endif // STAGE_EFFECT == 7 / 16

// ---------------------------------------------------------------------------
// Effect 8 — Turing Bloom stage aura (RD texture from G.2)
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 8
vec3 fxTuringAura(vec2 p, vec2 uv, float t) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat(), aLv = bandLevel();
    float r = length(p);
    float a = atan(p.y, p.x);
    float zoom = 1.08 * (1.0 + 0.20 * aB + 0.05 * aBt + 0.10 * ctrlM());
    vec2 suv = p * zoom + 0.5 + vec2(0.05 * sin(t * (0.12 + 0.35 * aM)) + 0.035 * aM, 0.04 * cos(t * 0.1) - 0.025 * aH);
    vec3 rd = texture(uTex0, suv).rgb;
    float B = clamp(rd.g * (0.85 + 0.35 * aB + 0.20 * aM + 0.10 * ctrlD()) + 0.08 * aH, 0.0, 1.25);
    // Eight-lobed petal aura mask.
    float lobes = 0.55 + 0.45 * pow(0.5 + 0.5 * cos(a * (8.0 + 2.0 * aM + 1.5 * ctrlS()) + 0.3 * sin(t * 0.25) + 1.2 * aM), 1.4);
    float aura = smoothstep(0.62 + 0.10 * aB, 0.12, r / (1.0 + 0.12 * aB + 0.08 * ctrlM())) * (0.25 + 0.75 * lobes);
    vec3 col = pal(0.0) * 0.025 + pal(0.1) * 0.06 * fbm(p * 4.0 + t * 0.03);
    // Reaction-diffusion grown patterns glowing in the palettes.
    float pat = smoothstep(0.08 - 0.04 * aH, 0.75, B);
    vec3 cA = mix(pal(0.15 + 0.10 * aM), pal(0.55), smoothstep(0.0, 0.6, B));
    vec3 cB = mix(pal(0.60), pal(0.95 - 0.08 * aM), smoothstep(0.35, 1.0, B));
    float ridge = pow(clamp(1.0 - abs(B - (0.38 + 0.08 * aB)) * (3.2 + 0.8 * aH + 0.8 * ctrlD()), 0.0, 1.0), 3.0);
    col += cA * pat * aura * 0.95 * (0.90 + 0.18 * aB + 0.10 * aLv);
    col += cB * ridge * aura * (0.88 + 0.28 * aH + 0.18 * aBt);
    // Bright corolla rings and central halo.
    col += pal(0.85) * exp(-pow((r - (0.30 + 0.05 * aB + 0.02 * sin(a * 8.0 + t * (0.3 + 0.5 * aM)))) * 28.0, 2.0)) * 0.45 * (1.0 + 0.4 * aBt);
    col += pal(0.98) * exp(-r * r * (65.0 - 20.0 * aB)) * 0.30 * (1.0 + 0.35 * aM);
    col += pal(0.45) * 0.20 * exp(-pow((r - (0.45 + 0.05 * aH)) * 15.0, 2.0)) * (0.5 + 0.5 * sin(a * 6.0 - t * (0.4 + 0.6 * aM))) * (1.0 + 0.6 * aH);
    // Dark corner foliage silhouettes.
    float corner = smoothstep(0.45, 0.95, length(p * vec2(0.85, 1.0)));
    col *= 1.0 - 0.35 * corner;
    return col;
}
#endif // STAGE_EFFECT == 8

// ---------------------------------------------------------------------------
// Effect 9 — Cymatic Corolla (G.3, Chladni nodal sculpture + settling grains)
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 9
vec3 fxCymatic(vec2 p, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    float R = 0.452 * (1.0 + 0.12 * aB + 0.04 * aBt + 0.06 * ctrlM());
    vec3 col = vec3(0.004, 0.005, 0.016);
    // Stage floor behind the lacquer disc.
    float floorR = length(p * vec2(0.9, 1.5));
    col += pal(0.0) * 0.05 * (0.5 + 0.5 * fbm(p * 5.0 + t * (0.02 + 0.03 * aM))) * (0.85 + 0.35 * aB);
    col += pal(0.2 + 0.1 * aM) * 0.08 * exp(-pow((p.y + 0.42) * 9.0, 2.0)) * (1.0 + 0.45 * aB);
    vec2 sc0 = uv * vec2(aspect * 90.0, 90.0);
    float h0 = hash21(floor(sc0));
    col += vec3(0.8, 0.9, 1.0) * step(0.975 - 0.030 * aH, h0) * smoothstep(0.2, 0.0, length(fract(sc0) - 0.5))
         * (0.5 + 0.5 * sin(t * (2.0 + 3.0 * aH) + h0 * 80.0)) * (1.0 + 1.5 * aH);

    vec2 c0 = vec2(0.0, 0.006);
    vec2 dp = p - c0;
    float rr = length(dp) / R;
    // Soft reflection / shadow on the floor.
    float shadow = exp(-pow((rr - 1.04) * 1.4, 2.0));
    col *= 1.0 - 0.35 * smoothstep(1.35, 1.0, rr);
    col += pal(0.2) * 0.10 * exp(-max(rr - 1.0, 0.0) * 5.0) * step(1.0, rr);

    if (rr < 1.08) {
        vec2 q = dp / R;
        float r = length(q);
        float a = atan(q.y, q.x);
        // Lacquer disc base: dark concentric micro-grooves.
        vec3 disc = vec3(0.010, 0.012, 0.024);
        float groove = 0.5 + 0.5 * sin(r * 260.0);
        disc += pal(0.15) * 0.025 * groove * smoothstep(0.2, 0.9, r);
        disc += pal(0.45) * 0.10 * exp(-pow((r - 0.84) * 30.0, 2.0));
        disc += pal(0.9) * 0.02 * fbm(q * 9.0 + 1.3);

        // Three Chladni modes: bass drives mode 1, mid drives mode 2, high drives mode 3.
        vec2 xy = q * 0.86 * (1.0 + 0.04 * aB + 0.03 * ctrlM()) + (0.012 * aM + 0.010 * ctrlS()) * vec2(sin(t * 1.9), cos(t * 1.6));
        float w1 = 0.45 + 0.85 * uSignals.y + 0.35 * uEnergies.x + 0.25 * uFxBeat + 1.25 * aB;
        float w2 = 0.45 + 0.85 * uSignals.z + 0.35 * uEnergies.z + 0.20 * (1.0 - uFxBeat) + 1.25 * aM;
        float w3 = 0.45 + 0.85 * uSignals.w + 0.35 * uEnergies.y + 0.25 * uSignals.x + 1.25 * aH;
        float z1 = cos(1.0 * MD_PI * xy.x) * cos(5.0 * MD_PI * xy.y) - cos(5.0 * MD_PI * xy.x) * cos(1.0 * MD_PI * xy.y);
        float z2 = cos(2.0 * MD_PI * xy.x) * cos(5.0 * MD_PI * xy.y) - cos(5.0 * MD_PI * xy.x) * cos(2.0 * MD_PI * xy.y);
        float z3 = cos(3.0 * MD_PI * xy.x) * cos(6.0 * MD_PI * xy.y) - cos(6.0 * MD_PI * xy.x) * cos(3.0 * MD_PI * xy.y);
        vec3 c1 = pal(0.78 + 0.06 * aM);
        vec3 c2 = pal(0.30 + 0.10 * aM);
        vec3 c3 = pal(0.55 - 0.05 * aB);
        float n1 = exp(-abs(z1) * (22.0 + 10.0 * w1));
        float n2 = exp(-abs(z2) * (22.0 + 10.0 * w2));
        float n3 = exp(-abs(z3) * (20.0 + 8.0 * w3));
        float zc = (z1 * w1 + z2 * w2 * 0.85 + z3 * w3 * 0.75) / (w1 + w2 + w3 + 1e-4);
        float nComb = exp(-abs(zc) * 24.0);
        // Mode contour haze (vibration amplitude |z|).
        disc += c1 * 0.05 * smoothstep(0.15, 0.85, abs(z1)) * w1 * 0.4;
        disc += c2 * 0.05 * smoothstep(0.15, 0.85, abs(z2)) * w2 * 0.4;
        disc += c3 * 0.04 * smoothstep(0.15, 0.85, abs(z3)) * w3 * 0.4;
        // Granular sand locked onto nodal lines: jittered hash grains in polar-ish cells.
        vec2 g1 = q * 190.0;
        vec2 gi = floor(g1), gf = fract(g1) - 0.5;
        vec2 go = (hash22(gi + 3.7) - 0.5) * 0.55;
        float gh = hash21(gi + 11.0);
        float grainDot = smoothstep(0.16, 0.03, length(gf - go));
        float grain = grainDot * step(0.35 - 0.14 * aH, gh);
        vec2 g2 = q * (115.0 + 25.0 * aH + 14.0 * ctrlD()) + 7.3;
        vec2 gi2 = floor(g2), gf2 = fract(g2) - 0.5;
        float grain2 = smoothstep(0.12, 0.02, length(gf2 - (hash22(gi2) - 0.5) * 0.5)) * step(0.55 - 0.12 * aH, hash21(gi2 + 5.0));
        float shimmer = 0.82 + (0.18 + 0.20 * aH) * sin(t * (2.0 + gh * 4.0 + 2.2 * aM) + gh * 60.0);
        // Granular layers follow each mode's nodal set.
        disc += c1 * (n1 * 1.15 + grain * n1 * 2.6 + grain2 * n1 * 4.2) * (0.55 + 0.45 * w1) * shimmer;
        disc += c2 * (n2 * 1.05 + grain * n2 * 2.4 + grain2 * n2 * 3.8) * (0.55 + 0.45 * w2) * shimmer;
        disc += c3 * (n3 * 1.0 + grain * n3 * 2.3 + grain2 * n3 * 3.6) * (0.55 + 0.45 * w3) * shimmer;
        // Combined standing-wave ridge, white-hot on beat.
        disc += mix(c1, vec3(1.0, 0.95, 0.85), 0.45) * nComb * (0.55 + 0.55 * uFxBeat + 0.35 * aBt);
        disc *= 0.92 + 0.14 * aB + 0.10 * aM + 0.10 * aH;
        // Scattered loose grains drifting with vibration.
        float loose = grainDot * step(0.80 - 0.08 * aH, gh) * (1.0 - nComb) * (0.35 + 0.25 * aH)
                    * (0.5 + 0.5 * sin(t * (3.0 + 2.5 * aM) + gh * 30.0));
        disc += mix(c1, c2, gh) * loose;
        // Corolla petal echoes around the plate rim.
        float petals = 0.5 + 0.5 * cos(a * 16.0 + 0.25 * sin(t * 0.5));
        disc += pal(0.85) * exp(-pow((r - (0.90 + 0.035 * petals + 0.02 * aB)) * 55.0, 2.0)) * (0.20 + 0.18 * aH);
        // Double lacquer rim.
        float rim = exp(-pow((r - 0.978) * 160.0, 2.0)) * 1.25;
        float innerRim = exp(-pow((r - 0.935) * 190.0, 2.0)) * 0.55;
        disc += mix(pal(0.65), pal(0.95), 0.55) * (rim + innerRim) * (0.75 + 0.25 * uFxBeat);
        // Circumferential tick marks on the rim.
        float ticks = step(0.92, cos(a * 72.0)) * exp(-pow((r - 0.958) * 180.0, 2.0));
        disc += pal(0.9) * ticks * (0.45 + 0.40 * aH);
        // Soft edge antialiasing of the disc.
        float discAA = smoothstep(1.005, 0.992, rr);
        col = mix(col, disc, discAA);
    }
    // Volumetric bloom painted around the plate rim.
    float halo = exp(-pow((rr - 0.98) * 5.2, 2.0));
    col += pal(0.55 + 0.15 * aM) * (0.12 + 0.12 * aB) * halo * (0.6 + 0.4 * uSignals.x + 0.4 * aBt);
    // Vignette
    col *= 1.0 - 0.35 * pow(length((uv - 0.5) * vec2(1.1, 1.0)) * 1.3, 2.4);
    col += (hash21(uv * 900.0 + t) - 0.5) * 0.012;
    col *= 0.96 + 0.07 * aB + 0.05 * aM + 0.05 * aH;
    return col;
}
#endif // STAGE_EFFECT == 9

// ---------------------------------------------------------------------------
// Effect 10 — Lumen Roots background
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 10
vec3 fxLumenBg(vec2 p, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    float r = length(p * vec2(0.85, 1.0));
    vec3 col = pal(0.0) * 0.035;
    col = mix(col, pal(0.2 + 0.1 * aM) * 0.16, smoothstep(0.85, 0.05, r) * 0.75);
    // Mist layers: mid shifts the eddy speed and density, high sharpens the fine mist.
    float m1 = fbm(p * 2.6 + vec2(t * (0.025 + 0.045 * aM + 0.02 * ctrlS()), -t * (0.04 + 0.03 * aB)));
    float m2 = fbm(p * (5.0 + 1.2 * aH + 0.9 * ctrlD()) + vec2(-t * (0.04 + 0.05 * aM), t * (0.03 + 0.04 * aH)) + 4.2);
    col += pal(0.35) * 0.16 * smoothstep(0.42 - 0.10 * aB - 0.04 * ctrlM(), 0.85, m1) * (0.45 + 0.55 * smoothstep(0.75, 0.05, r)) * (1.0 + 0.20 * aM + 0.12 * ctrlM());
    col += pal(0.62) * 0.11 * smoothstep(0.48, 0.9, m2) * smoothstep(0.95, 0.15, r) * (1.0 + 0.25 * aH + 0.15 * ctrlD());
    col += pal(0.92) * (0.07 + 0.04 * aB) * exp(-r * r * (9.0 - 2.5 * aB));
    // Horizon light bed where the roots take hold.
    float gy = p.y + 0.385;
    col += mix(pal(0.55), pal(0.95), 0.5) * (0.22 + 0.08 * aB + 0.04 * ctrlM()) * exp(-gy * gy * (38.0 - 10.0 * aB)) * (0.65 + 0.35 * sin(p.x * (3.0 + aM) + t * (0.4 + 0.6 * aM)) + 0.15 * aBt);
    col += pal(0.75) * 0.10 * exp(-max(p.y + 0.395, 0.0) * 14.0) * step(p.y, -0.395) * (1.0 + 0.5 * aH);
    // Misty light shafts from above: mid sways them, high brightens their edges.
    float shaftSpread = clamp(aspect / 1.9, 1.0, 3.0);
    for (int i = 0; i < 3; i++) {
        float fi = float(i);
        float sx = (-0.55 + 0.55 * fi) * shaftSpread + 0.12 * sin(t * (0.17 + 0.40 * aM + 0.15 * ctrlS()) + fi * 2.0) + 0.10 * aB * sin(t * 0.8 + fi);
        float beam = exp(-pow((p.x - sx - 0.35 * p.y) * (5.0 + fi + 1.5 * aH + 0.8 * ctrlD()), 2.0)) * smoothstep(-0.5, 0.45, p.y);
        col += pal(0.6 + 0.13 * fi + 0.08 * aM) * beam * (0.12 + 0.10 * aH + 0.05 * ctrlD()) * (0.6 + 0.4 * sin(t * (0.5 + 0.5 * aM) + fi));
    }
    // Ghostly attractor points waiting in the canopy.
    vec2 ac = p * vec2(20.0, 20.0);
    vec2 aid = floor(ac);
    float ah = hash21(aid);
    vec2 af = fract(ac) - 0.5;
    float tw = 0.55 + 0.45 * sin(t * (1.7 + 2.0 * aH) + ah * 70.0);
    float halo = smoothstep(0.22, 0.0, length(af - (hash22(aid) - 0.5) * 0.6)) * step(0.80 - 0.07 * aH - 0.04 * ctrlD(), ah);
    col += mix(pal(0.65 + 0.10 * aM), pal(0.95), ah) * halo * tw * (0.75 + 0.55 * aH) * smoothstep(0.72, 0.2, length(p - vec2(0.0, -0.08)));
    // Floor grid hints.
    float floorLine = exp(-pow(sin((p.x) * (26.0 + 8.0 * aM) + t * 0.1) * 0.5, 2.0)) * smoothstep(-0.39, -0.5, p.y);
    col += pal(0.3) * (0.06 + 0.05 * aB) * floorLine;
    col *= 1.0 - 0.32 * pow(length((uv - 0.5) * vec2(1.05, 1.0)) * 1.3, 2.3);
    col *= 0.93 + 0.14 * aB + 0.10 * aM + 0.08 * aH;
    return col;
}
#endif // STAGE_EFFECT == 10

// ---------------------------------------------------------------------------
// Effect 11 — Mycelial Choir (Physarum transport veins)
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 11
vec3 fxMycelial(vec2 p, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    vec2 tx = vec2(1.0 / 288.0, 1.0 / 162.0);
    // MATA 2D panorama: tile the 288×162 Physarum field horizontally to preserve vein aspect ratio.
    float rep = max(1.0, aspect / 1.78);
    vec2 tuv = vec2(uv.x * rep, uv.y);
    float tr = texture(uTex0, tuv).r;
    float nb = 0.25 * (texture(uTex0, tuv + vec2(tx.x * 1.5, 0.0)).r + texture(uTex0, tuv - vec2(tx.x * 1.5, 0.0)).r
                     + texture(uTex0, tuv + vec2(0.0, tx.y * 1.5)).r + texture(uTex0, tuv - vec2(0.0, tx.y * 1.5)).r);
    // Emphasise bright veins against the darker exploratory mesh; bass thickens veins.
    float v = smoothstep(0.08 - 0.045 * aB - 0.02 * ctrlM(), 0.92, tr + 0.06 * aB + 0.03 * aBt);
    float glow = max(nb - tr * (0.55 - 0.10 * aB), 0.0) * (1.6 + 0.9 * aH + 0.5 * aB + 0.5 * ctrlD());
    vec3 col = pal(0.0) * 0.022;
    col += pal(0.08 + 0.12 * aM) * 0.075 * (0.35 + 0.65 * fbm3(p * 3.5 + t * (0.03 + 0.05 * aM))) * (0.85 + 0.45 * aM);
    // Exploratory fine mesh below the vein threshold (thin, low-intensity web).
    float web = smoothstep(0.07 - 0.03 * aB, 0.42, tr) * (1.0 - smoothstep(0.38, 0.72, tr));
    col += mix(pal(0.24) * 0.72, pal(0.46 + 0.10 * aM) * 0.85, smoothstep(0.1, 0.4, tr)) * web * (0.52 + 0.16 * aM + 0.10 * aH)
         * (0.75 + 0.25 * sin(t * (1.7 + 1.5 * aM) + p.x * 5.0 - p.y * 4.0));
    // Network colour ramp: teal -> cyan -> magenta -> gold.
    vec3 vein = mix(pal(0.18 + 0.08 * aM) * 0.55, pal(0.46), smoothstep(0.16, 0.56, v));
    vein = mix(vein, pal(0.74 - 0.06 * aB), smoothstep(0.56, 0.84, v));
    vein = mix(vein, pal(0.97), smoothstep(0.84, 0.99, v));
    float mask = smoothstep(0.20, 0.66, v);
    float pulse = 0.74 + 0.26 * sin(t * (3.2 + 2.5 * aM + 1.5 * ctrlS()) - v * 22.0 + p.x * 7.0 + p.y * 4.0);
    col += vein * mask * pulse * (0.92 + 0.40 * uEnergies.z) * (0.92 + 0.20 * aB + 0.14 * aM + 0.10 * aBt);
    col += pal(0.58) * glow * 0.52 + pal(0.30 + 0.12 * aH) * glow * 0.20;
    // Travelling nutrient pulses along the brightest veins (high drives sparkle/pulse rate).
    float high = smoothstep(0.60, 0.95, v);
    col += pal(0.95) * high * high * (0.34 + 0.14 * aH + 0.14 * aBt + 0.08 * ctrlD()) * pow(0.5 + 0.5 * sin(t * (4.0 + 3.0 * aH + 2.0 * ctrlD()) - v * 34.0 + p.y * 14.0), 3.0);
    // Dark vignette behind the network.
    col *= 1.0 - 0.30 * pow(length((uv - 0.5) * vec2(1.08, 1.0)) * 1.35, 2.2);
    // Four voices: glowing orbs with halo, positioned to match the trail food sources.
    const vec2 voices[4] = vec2[4](vec2(0.24, 0.34), vec2(0.73, 0.30), vec2(0.52, 0.72), vec2(0.86, 0.74));
    for (int i = 0; i < 4; i++) {
        vec2 c = vec2((voices[i].x - 0.5) * aspect, (0.5 - voices[i].y));
        c += (0.018 + 0.010 * aB + 0.010 * ctrlS()) * vec2(sin(t * (0.33 + 0.4 * aM) + float(i) * 1.7), cos(t * (0.41 + 0.3 * aM) + float(i) * 2.1));
        float rr = length(p - c);
        float beatPulse = 0.75 + 0.25 * sin(t * (2.5 + 2.0 * aM) + float(i) * 1.6) + 0.35 * aBt;
        vec3 oc = pal(0.25 + float(i) * 0.22 + 0.10 * aM);
        float voiceR = 1250.0 - 350.0 * aB - 160.0 * ctrlM();
        col += oc * (exp(-rr * rr * voiceR) * (2.1 + 0.35 * aH) + exp(-pow((rr - (0.045 + 0.022 * aH + 0.010 * ctrlM())) * 48.0, 2.0)) * 0.75) * beatPulse;
        col += vec3(1.0, 0.96, 0.9) * exp(-rr * rr * 5200.0) * (1.1 + 0.35 * aH);
    }
    // Spores / dust motes.
    vec2 sc = uv * vec2(aspect * 80.0, 80.0) + vec2(t * (0.06 + 0.10 * aM), -t * 0.04);
    float h = hash21(floor(sc));
    col += pal(0.7 + 0.1 * aH) * step(0.965 - 0.025 * aH - 0.02 * ctrlD(), h) * smoothstep(0.22, 0.0, length(fract(sc) - 0.5))
         * (0.4 + 0.6 * sin(t * (2.0 + 3.0 * aH) + h * 90.0)) * (1.0 + 0.6 * aH);
    col += (hash21(uv * 1000.0 + t) - 0.5) * 0.012;
    col *= 0.95 + 0.08 * aB + 0.06 * aM + 0.05 * aH;
    return col;
}
#endif // STAGE_EFFECT == 11

// ---------------------------------------------------------------------------
// Effect 12 — Prism Splat backdrop
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 12
vec3 fxSplatBg(vec2 p, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    float r = length(p) * (1.0 + 0.06 * aB + 0.04 * ctrlM());
    vec3 col = mix(pal(0.0) * 0.030, pal(0.02) * 0.010, smoothstep(0.0, 0.85, r));
    col += pal(0.25 + 0.12 * aM) * (0.09 + 0.04 * aB + 0.03 * ctrlM()) * exp(-r * r * (3.6 - 1.0 * aB));
    col += pal(0.55) * 0.07 * (0.4 + 0.6 * fbm(p * (2.6 + 0.8 * aM + 0.5 * ctrlM()) + t * (0.04 + 0.06 * aM) + 2.0)) * smoothstep(0.8, 0.15, r) * (1.0 + 0.20 * aH + 0.12 * ctrlD());
    // Soft prism rings radiating behind the rosette.
    for (int k = 0; k < 3; k++) {
        float fk = float(k);
        float ang = 0.25 * sin(t * (0.17 + 0.45 * aM + 0.25 * ctrlS()) + fk * 2.1) + fk * 0.6 + 0.25 * aM + 0.3 * ctrlS();
        vec2 q = rot2(ang) * p;
        float ringR = (0.44 + 0.07 * fk) * (1.0 + 0.16 * aB + 0.05 * aBt + 0.08 * ctrlM());
        // (ring radius already responds to the mass axis)
        float ring = exp(-pow((length(q * vec2(1.0, 2.6)) - ringR) * (34.0 + 8.0 * aH + 6.0 * ctrlD()), 2.0));
        col += pal(0.28 + 0.28 * fk + 0.08 * aM) * ring * (0.12 + 0.10 * aH) * smoothstep(0.85, 0.25, r);
    }
    vec2 sc = uv * vec2(aspect * 120.0, 120.0);
    vec2 cid = floor(sc);
    float h = hash21(cid);
    vec2 off = (hash22(cid + 1.3) - 0.5) * 0.65;
    col += mix(vec3(0.7, 0.85, 1.0), pal(0.85), step(0.5, h)) * step(0.958 - 0.045 * aH - 0.03 * ctrlD(), h)
           * smoothstep(0.18 + 0.04 * aH, 0.0, length(fract(sc) - 0.5 - off))
           * (0.55 + 0.45 * sin(t * (2.0 + 3.0 * aH) + h * 80.0)) * (0.6 + 1.5 * h) * (1.0 + 0.7 * aH);
    col *= 1.0 - 0.35 * pow(length((uv - 0.5) * vec2(1.05, 1.0)) * 1.35, 2.2);
    col *= 0.95 + 0.08 * aB + 0.06 * aM + 0.05 * aH;
    return col;
}
#endif // STAGE_EFFECT == 12

// ---------------------------------------------------------------------------
// Effect 13 — Einstein Corolla (G.7)
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 13
vec3 paintedSky(vec2 q, float t) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh();
    float r = length(q) * (1.0 + 0.14 * aM + 0.05 * aB);
    float a = atan(q.y, q.x);
    vec3 c = mix(pal(0.0) * 0.10, pal(0.22 + 0.10 * aM) * 0.42, smoothstep(0.75, 0.0, r));
    c += pal(0.10) * 0.28 * fbm3(q * 3.2 + vec2(t * 0.035, 0.0));
    // Concentric painted strata.
    c += pal(0.48) * 0.38 * exp(-pow((r - 0.30) * 22.0, 2.0));
    c += pal(0.62) * 0.30 * exp(-pow((r - 0.60) * 17.0, 2.0));
    c += pal(0.08) * 0.22 * exp(-pow((r - 0.92) * 12.0, 2.0));
    // 12-fold mandala petals.
    float p1 = 0.5 + 0.5 * cos(a * 12.0 + 0.8 * sin(r * 22.0 - t * 0.45) - t * 0.22);
    float ring1 = exp(-pow((r - (0.44 + 0.075 * p1)) * 21.0, 2.0));
    c += mix(pal(0.30), pal(0.80), p1) * ring1 * 1.35;
    // 8-fold counter-rotating petals.
    float p2 = 0.5 + 0.5 * cos(a * 8.0 + 1.3 + t * 0.11);
    float ring2 = exp(-pow((r - (0.80 + 0.085 * p2)) * 16.0, 2.0));
    c += mix(pal(0.55), pal(0.96), p2) * ring2 * 0.95;
    // Bright pearls on the outer ring.
    float pearls = 0.5 + 0.5 * cos(a * 24.0);
    c += pal(0.98) * smoothstep(0.95, 1.0, pearls) * exp(-pow((r - 0.72) * 36.0, 2.0)) * 1.6;
    // Central lotus heart.
    c += pal(0.98) * exp(-pow((r - 0.14) * 30.0, 2.0)) * 0.95;
    c += vec3(1.0, 0.92, 0.80) * exp(-r * r * 190.0) * 2.5;
    c += pal(0.85) * exp(-r * r * 24.0) * 0.32;
    // Soft spiral rays.
    float rays = pow(0.5 + 0.5 * cos(a * 5.0 + r * 16.0 - t * 0.3), 8.0);
    c += pal(0.92) * rays * 0.35 * smoothstep(0.9, 0.2, r);
    // Tiny stars / paint flecks.
    vec2 cell = floor(q * 78.0);
    float hs = hash21(cell);
    vec2 f = fract(q * 78.0) - 0.5;
    vec2 off = (hash22(cell + 4.7) - 0.5) * 0.6;
    c += mix(vec3(0.8, 0.9, 1.0), pal(0.95), step(0.5, hs)) * step(0.935 - 0.04 * aH - 0.025 * ctrlD(), hs)
         * smoothstep(0.16, 0.0, length(f - off)) * (0.55 + 0.45 * sin(t * (2.2 + 2.5 * aH) + hs * 80.0)) * 1.2;
    c *= 0.92 + 0.14 * aB + 0.10 * aM + 0.08 * aH;
    c += pal(0.55 + 0.2 * aM) * 0.05 * aH;
    return c;
}

// Lightweight sky variant for the dispersed red/blue image channels: keeps the rings,
// petals, pearls and rays (which form the chromatic fringes) but omits fbm clouds and stars.
vec3 paintedSkyCheap(vec2 q, float t) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh();
    float r = length(q) * (1.0 + 0.14 * aM + 0.05 * aB);
    float a = atan(q.y, q.x);
    vec3 c = mix(pal(0.0) * 0.10, pal(0.22 + 0.10 * aM) * 0.42, smoothstep(0.75, 0.0, r));
    c += pal(0.48) * 0.38 * exp(-pow((r - 0.30) * 22.0, 2.0));
    c += pal(0.62) * 0.30 * exp(-pow((r - 0.60) * 17.0, 2.0));
    float p1 = 0.5 + 0.5 * cos(a * 12.0 + 0.8 * sin(r * 22.0 - t * 0.45) - t * 0.22);
    float ring1 = exp(-pow((r - (0.44 + 0.075 * p1)) * 21.0, 2.0));
    c += mix(pal(0.30), pal(0.80), p1) * ring1 * 1.35;
    float p2 = 0.5 + 0.5 * cos(a * 8.0 + 1.3 + t * 0.11);
    float ring2 = exp(-pow((r - (0.80 + 0.085 * p2)) * 16.0, 2.0));
    c += mix(pal(0.55), pal(0.96), p2) * ring2 * 0.95;
    float pearls = 0.5 + 0.5 * cos(a * 24.0);
    c += pal(0.98) * smoothstep(0.95, 1.0, pearls) * exp(-pow((r - 0.72) * 36.0, 2.0)) * 1.6;
    c += pal(0.98) * exp(-pow((r - 0.14) * 30.0, 2.0)) * 0.95;
    c += vec3(1.0, 0.92, 0.80) * exp(-r * r * 190.0) * 2.5;
    c += pal(0.85) * exp(-r * r * 24.0) * 0.32;
    float rays = pow(0.5 + 0.5 * cos(a * 5.0 + r * 16.0 - t * 0.3), 8.0);
    c += pal(0.92) * rays * 0.35 * smoothstep(0.9, 0.2, r);
    c *= 0.92 + 0.14 * aB + 0.10 * aM + 0.08 * aH;
    return c;
}

vec3 fxEinstein(vec2 p, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    // Lens centre follows the pointer (wand ray) or drifts gently.
    vec2 ptr = (uPointer.xy - 0.5) * vec2(aspect, -1.0);
    vec2 drift = vec2(0.055 * sin(t * (0.21 + 0.35 * aM)), 0.035 * cos(t * 0.17)) + 0.025 * aB * vec2(sin(t * 1.1), cos(t * 0.9))
               + 0.045 * ctrlS() * vec2(sin(t * (0.7 + 0.3 * aM)), cos(t * 0.6));
    vec2 lensC = drift + ptr * (0.22 + 0.40 * uMotion.w) + 0.02 * vec2(uPointer.z, -uPointer.w) * 4.0;
    float thetaE = 0.155 + 0.040 * uSignals.y + 0.020 * sin(t * 0.4) + 0.035 * uEnergies.x + 0.025 * uFxBeat + 0.095 * aB + 0.045 * aBt + 0.045 * ctrlM();
    float disp = 0.55 + 0.35 * sin(t * (0.19 + 0.30 * aM + 0.15 * ctrlS())) + 0.30 * uEnergies.w + 0.50 * aH + 0.35 * ctrlD();
    vec2 d = p - lensC;
    float r = length(d);
    float shadowR = thetaE * 0.33;
    vec3 col = vec3(0.0);
    for (int c = 0; c < 3; c++) {
        float k = 1.0 + (float(c) - 1.0) * 0.085 * disp;
        float te2 = thetaE * thetaE * k * k;
        vec2 beta = d * (1.0 - te2 / max(r * r, 1e-5));
        vec3 s = (c == 1) ? paintedSky(beta, t) : paintedSkyCheap(beta, t);
        // MATA 2D fix: the source factor was inverted (sky zeroed outside the shadow); the
        // effect identity requires the painted mandala sky to be visible around the lens.
        float block = smoothstep(shadowR * 0.86, shadowR * 1.06, r);
        if (c == 0) col.r = s.r * block;
        else if (c == 1) col.g = s.g * block;
        else col.b = s.b * block;
    }
    // Faint secondary-image magnification inside the ring.
    float inner = smoothstep(shadowR * 1.04, shadowR * 1.3, r) * smoothstep(thetaE * 1.02, thetaE * 0.7, r);
    col += pal(0.55) * inner * 0.10;
    // Photon ring + warm halo.
    float ringW = thetaE * 0.022 + 0.0012 + 0.0025 * aH + 0.0015 * ctrlD();
    float ring = exp(-pow((r - shadowR * 1.13) / ringW, 2.0));
    col += mix(pal(0.82 + 0.10 * aM), pal(0.98), 0.6) * ring * 2.3 * (0.85 + 0.25 * uFxBeat) * (0.90 + 0.22 * aB + 0.16 * aH + 0.12 * aBt);
    col += pal(0.78) * (0.28 + 0.09 * aB) * exp(-max(r - shadowR, 0.0) * 26.0);
    col += pal(0.45 + 0.12 * aM) * (0.16 + 0.06 * aH) * exp(-pow((r - thetaE) / (thetaE * 0.045 + 0.002), 2.0));
    // Accretion stream: sheared elliptical ribbon orbiting the shadow.
    vec2 sp = rot2(0.42 - t * (0.16 + 0.38 * aM) + 0.25 * aM) * d;
    float er = length(sp * vec2(1.0, 3.25 - 0.35 * aH)) - thetaE * 1.62;
    float streamBand = exp(-pow(er / (thetaE * (0.105 + 0.045 * aB) + 0.003), 2.0));
    float swA = atan(sp.y, sp.x);
    float strands = 0.55 + 0.45 * fbm3(vec2(swA * 2.6 + t * (0.7 + 0.5 * aM), length(sp) * 16.0 - t * (1.35 + 0.8 * aH)));
    float front = smoothstep(-0.55, 0.45, -sp.y - 0.2 * sp.x); // sheared arc appears to pass behind
    col += pal(0.62 + 0.10 * aM) * streamBand * strands * 0.85 * (0.45 + 0.55 * front) * (0.90 + 0.20 * aB + 0.14 * aH);
    col += pal(0.96) * exp(-pow(er / (thetaE * 0.032 + 0.0015), 2.0)) * strands * 0.75 * (0.35 + 0.65 * front) * (0.85 + 0.35 * aH + 0.18 * aBt);
    // Darken the shadow core again after adding the halo/stream edge.
    col *= smoothstep(shadowR * 0.68, shadowR * 1.02, r) * 0.97 + 0.03;
    // Keep the shadow black but leave photon ring intact.
    col += mix(pal(0.82), pal(0.98), 0.6) * ring * 1.8 * (0.85 + 0.25 * uFxBeat) * (0.90 + 0.18 * aB + 0.16 * aH);
    // Drifting star dust in front of the lensing plane.
    vec2 sc = uv * vec2(aspect * 100.0, 100.0) + vec2(t * (0.03 + 0.05 * aM), t * 0.017);
    float h = hash21(floor(sc));
    col += vec3(0.85, 0.92, 1.0) * step(0.972 - 0.025 * aH - 0.02 * ctrlD(), h) * smoothstep(0.2, 0.0, length(fract(sc) - 0.5))
         * (0.5 + 0.5 * sin(t * (2.5 + 3.0 * aH) + h * 90.0)) * (1.0 + 0.7 * aH);
    col *= 1.0 - 0.24 * pow(length((uv - 0.5) * vec2(1.04, 1.0)) * 1.3, 2.2);
    col *= 0.95 + 0.08 * aB + 0.06 * aM + 0.05 * aH;
    return col;
}
#endif // STAGE_EFFECT == 13

// ---------------------------------------------------------------------------
// Effect 14 — Parallax Zome (G.8, sheared depth layers + refocus filmstrip)
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 14
float pzRoundBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec3 pzFar(vec2 q, float t) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh();
    float horizon = -0.135;
    float skyH = clamp((q.y - horizon) / 0.58, 0.0, 1.0);
    vec3 topCol = pal(0.02) * 0.34;
    vec3 midCol = pal(0.17 + 0.06 * aM) * 0.56;
    vec3 horCol = pal(0.62 + 0.05 * aM) * 0.78;
    vec3 sky = mix(horCol, midCol, smoothstep(0.0, 0.42, skyH));
    sky = mix(sky, topCol, smoothstep(0.26, 1.0, skyH));
    sky += pal(0.92) * 0.15 * exp(-abs(q.y - horizon) * 12.0);

    // Stars in the upper sky - high frequencies lift density and twinkle.
    vec2 scc = q * vec2(64.0, 88.0) + vec2(t * 0.005, 0.0);
    vec2 sid = floor(scc);
    float sh = hash21(sid + 3.0);
    vec2 sf = fract(scc) - 0.5;
    float star = step(0.972 - 0.022 * aH, sh) * smoothstep(0.16, 0.02, length(sf - (hash22(sid) - 0.5) * 0.5));
    sky += mix(vec3(0.75, 0.86, 1.0), pal(0.95), step(0.5, sh)) * star
         * (0.8 + 0.5 * sin(t * (2.0 + 2.5 * aH) + sh * 80.0))
         * smoothstep(0.05, 0.34, q.y - horizon) * (0.65 + 0.75 * aH);

    // Layered cloud bands; mid drives drift, high sharpens detail.
    vec2 cq = vec2(q.x * (1.7 + 0.25 * aM) + 2.4 + t * (0.02 + 0.03 * aM),
                   q.y * (5.2 + 0.8 * aH) + 1.1);
    float cl1 = fbm3(cq);
    float clMask = smoothstep(0.50, 0.78, cl1) * smoothstep(horizon + 0.02, horizon + 0.16, q.y)
                 * (1.0 - smoothstep(0.28, 0.52, q.y) * 0.55);
    vec3 cloudCol = mix(pal(0.34 + 0.06 * aM) * 0.50, pal(0.88) * 0.88,
                        smoothstep(horizon + 0.04, horizon + 0.30, q.y));
    sky = mix(sky, cloudCol, clMask * 0.62);
    float cl2 = fbm3(vec2(q.x * 3.1 - 1.2 - t * (0.04 + 0.03 * aM),
                          q.y * 9.0 + 2.0 + t * (0.02 + 0.04 * aH)));
    sky += pal(0.82) * 0.17 * smoothstep(0.58, 0.84, cl2)
         * smoothstep(horizon + 0.06, horizon + 0.20, q.y) * smoothstep(0.52, 0.30, q.y);

    // Sun mandala at (0.36, 0.21); bass opens the halo, high sharpens the ring.
    vec2 sp = q - vec2(0.30, 0.205 + 0.006 * sin(t * (0.4 + 0.4 * aM)));
    float sr = length(sp);
    float sa = atan(sp.y, sp.x);
    float pulse = 0.6 + 0.4 * uFxBeat;
    sky += pal(0.90) * exp(-sr * sr * (18.0 - 5.0 * aB)) * (0.50 + 0.22 * pulse + 0.16 * aB);
    float disc = smoothstep(0.078 + 0.010 * aB + 0.005 * aH, 0.064 + 0.010 * aB, sr);
    sky = mix(sky, mix(pal(0.94), vec3(1.0, 0.96, 0.86), 0.35), disc * 0.92);
    float petals = 0.5 + 0.5 * cos(sa * (16.0 + 2.0 * aM) + t * (0.15 + 0.35 * aM) + aM);
    float ring = exp(-pow((sr - (0.118 + 0.030 * petals + 0.020 * aB + 0.008 * pulse)) * (46.0 - 8.0 * aH), 2.0));
    sky += mix(pal(0.70), pal(0.98), petals) * ring * (0.90 + 0.22 * aH);
    sky += pal(0.85) * exp(-pow((sr - (0.190 + 0.022 * aB)) * 36.0, 2.0)) * (0.32 + 0.12 * aH);
    float beads = pow(0.5 + 0.5 * cos(sa * 12.0 - t * 0.5), 12.0) * exp(-pow((sr - 0.205) * 70.0, 2.0));
    sky += pal(0.96) * beads * (0.55 + 0.35 * aH);

    // Distant layered ridges around the horizon.
    float r1 = horizon + 0.060 + 0.085 * fbm3(vec2(q.x * 1.25 + 5.0, 0.4))
             + 0.028 * sin(q.x * 5.2 + 0.7 + t * (0.05 + 0.06 * aM));
    float r2 = horizon + 0.025 + 0.058 * fbm3(vec2(q.x * 2.45 + 1.4, 2.2))
             + 0.018 * sin(q.x * 9.0 + 1.3);
    float m1 = smoothstep(r1 + 0.008, r1 - 0.008, q.y);
    float m2 = smoothstep(r2 + 0.006, r2 - 0.008, q.y);
    vec3 farRidge = mix(pal(0.11 + 0.05 * aM) * 0.36, pal(0.02) * 0.26, smoothstep(horizon, horizon + 0.12, q.y));
    sky = mix(sky, farRidge, m1 * 0.93);
    sky = mix(sky, pal(0.01) * 0.24 + pal(0.08) * 0.06, m2 * 0.95);
    // Low mist band softens the shoreline.
    sky += pal(0.78 + 0.06 * aM) * 0.10 * exp(-pow((q.y - horizon - 0.025) * 16.0, 2.0));

    // Shimmering lake below the horizon.
    if (q.y < horizon) {
        float d = horizon - q.y;
        float depthT = clamp(d / 0.42, 0.0, 1.0);
        vec3 water = mix(pal(0.08 + 0.04 * aM) * 0.30, pal(0.0) * 0.13, smoothstep(0.0, 0.52, depthT));
        water += pal(0.52 + 0.05 * aM) * 0.16 * exp(-d * 8.0);
        float rip = fbm3(vec2(q.x * (3.4 + 0.4 * aH) + t * (0.05 + 0.04 * aM),
                              q.y * (30.0 - 4.0 * aH) - t * (0.18 + 0.12 * aM)));
        water += pal(0.72 + 0.05 * aH) * 0.20 * smoothstep(0.55, 0.85, rip) * (1.0 - smoothstep(0.0, 0.24, depthT));
        float colMask = exp(-pow((q.x - 0.30) * (9.0 + 1.5 * aB), 2.0));
        float shimmer = 0.5 + 0.5 * sin(q.y * (110.0 + 20.0 * aM) - t * (3.0 + 2.0 * aM) + q.x * 16.0);
        water += pal(0.96) * colMask * (0.42 + 0.26 * shimmer) * exp(-d * 3.4) * (0.85 + 0.22 * aB + 0.16 * aH);
        water += pal(0.90 + 0.05 * aM) * 0.10 * exp(-d * 28.0);
        // Stylised broken ripple streaks across the lake.
        float wave = sin(q.y * (118.0 + 20.0 * aM) + 7.0 * sin(q.x * 6.5 + 1.4) + t * (1.6 + 1.0 * aM));
        float breakUp = 0.55 + 0.45 * smoothstep(0.32, 0.68, fbm3(vec2(q.x * 2.2 + t * 0.04, q.y * 9.0 + 1.7)));
        float streak = smoothstep(0.86, 0.995, 0.5 + 0.5 * wave) * breakUp
                     * smoothstep(0.0, 0.05, d) * (1.0 - smoothstep(0.16, 0.42, d));
        water += pal(0.72 + 0.10 * aH) * streak * (0.16 + 0.08 * aH + 0.05 * aB);
        water *= 1.0 - 0.22 * smoothstep(0.45, 1.0, depthT);
        // Soft misty shoreline: fade the lake in over the ridge base so there is no hard seam.
        float fog = exp(-d * 16.0);
        water = mix(water, pal(0.74 + 0.05 * aM) * 0.34 + pal(0.94) * 0.08, 0.35 * fog * (0.6 + 0.4 * aH));
        float shore = smoothstep(0.0, 0.075, d);
        sky = mix(sky, water, shore);
    }
    return max(sky, 0.0);
}

vec4 pzMid(vec2 q, float t) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh();
    vec3 col = vec3(0.0);
    float alpha = 0.0;

    // Two faceted floating Zome island plateaus.
    for (int i = 0; i < 2; i++) {
        float fi = float(i);
        float side = (i == 0) ? -1.0 : 1.0;
        vec2 c = vec2(side * (0.43 - 0.02 * fi),
                      (i == 0 ? 0.105 : -0.005) + 0.035 * sin(t * (0.30 + 0.35 * aM) + fi * 1.9)
                      + 0.018 * aB * sin(t * 0.9 + fi));
        float width = (i == 0 ? 0.195 : 0.155) * (1.0 + 0.10 * aB);
        float depth = (i == 0 ? 0.155 : 0.120) * (1.0 + 0.12 * aH);
        vec2 d = q - c;
        float topY = 0.020 * (1.0 - 0.78 * smoothstep(0.0, width, abs(d.x)))
                   + 0.007 * sin(d.x * 30.0 + fi * 2.1 + t * 0.3);
        float yy = d.y - topY;
        float ax = abs(d.x) / max(width, 1e-4);
        float ay = -yy / max(depth, 1e-4);
        float bodySd = max(ax + 0.62 * pow(min(ax, 1.3), 1.5) + max(ay, 0.0) - 1.0, yy);
        float m = smoothstep(0.014, -0.010, bodySd) * step(yy, 0.025);
        if (m > 0.002) {
            float facet = 0.5 + 0.5 * sin((d.x * 34.0 + fi * 2.0));
            float strata = 0.5 + 0.5 * sin((yy * 130.0 + facet * 2.2 + fi * 1.4));
            vec3 ic = mix(pal(0.16 + 0.08 * aM) * 0.40, pal(0.52) * 0.72, smoothstep(-depth * 0.55, 0.0, yy));
            ic += pal(0.90) * 0.34 * exp(-abs(yy - 0.002) * 85.0) * (0.8 + 0.28 * aH);
            ic += pal(0.58) * 0.10 * facet * smoothstep(-depth, -depth * 0.2, yy);
            ic += pal(0.95) * 0.30 * smoothstep(0.75, 1.0, strata) * smoothstep(0.0, -depth * 0.65, yy) * (0.7 + 0.45 * aH);
            ic *= 0.88 + 0.18 * aB + 0.12 * aM + 0.10 * aH;
            col = mix(col, ic, m);
            alpha = max(alpha, m);
        }
    }

    // Central 8/12-fold Zome rosette mandala.
    vec2 rq = q - vec2(0.0, 0.015 + 0.010 * sin(t * (0.4 + 0.3 * aM)));
    float r = length(rq) / (1.07 + 0.06 * aB + 0.02 * sin(t * (1.1 + 0.4 * aM)));
    float a = atan(rq.y, rq.x);
    float petals8 = 0.5 + 0.5 * cos(a * 8.0 + 0.25 * sin(t * (0.35 + 0.3 * aM)) + 0.3 * aM);
    float petals12 = 0.5 + 0.5 * cos(a * 12.0 - t * (0.16 + 0.2 * aM) + 0.7);
    float ring1 = exp(-pow((r - (0.068 + 0.055 * petals8 + 0.016 * aB)) * 46.0, 2.0));
    float ring2 = exp(-pow((r - (0.168 + 0.055 * petals12 + 0.024 * aB)) * 38.0, 2.0));
    float ring3 = exp(-pow((r - (0.258 + 0.022 * petals8 + 0.028 * aB)) * 44.0, 2.0));
    float spokes = pow(0.5 + 0.5 * cos(a * 16.0 + 0.3 * aM), 48.0) * smoothstep(0.06, 0.10, r) * smoothstep(0.30, 0.24, r);
    float disc = smoothstep(0.292, 0.245, r) * (0.48 + 0.10 * sin(t * 0.8));
    vec3 rcBase = mix(pal(0.32 + 0.10 * aM), pal(0.84), smoothstep(0.0, 0.26, r));
    vec3 rc = mix(pal(0.55 + 0.10 * aM), pal(0.96), petals8) * ring1 * 0.98;
    rc += mix(pal(0.42), pal(0.90), petals12) * ring2 * 0.78;
    rc += pal(0.84 + 0.05 * aM) * ring3 * 0.62;
    rc *= 0.85 + 0.22 * aH;
    rc += pal(0.92) * spokes * (0.30 + 0.18 * aH);
    rc += pal(0.98) * exp(-r * r * 160.0) * (0.90 + 0.16 * aB);
    rc += pal(0.80) * exp(-r * r * 30.0) * 0.34;
    col = mix(col, rcBase * 0.20, disc * 0.62);
    alpha = max(alpha, disc * 0.62);
    float ringMask = clamp(ring1 + ring2 + ring3 + spokes * 0.55 + exp(-r * r * 160.0), 0.0, 1.0);
    col = mix(col, rc, ringMask * 0.92);
    alpha = max(alpha, ringMask * 0.92);

    // Two satin luminous ribbons weaving across the scene.
    for (int k = 0; k < 2; k++) {
        float fk = float(k);
        float yy = (0.085 - 0.195 * fk)
                 + 0.105 * (1.0 + 0.18 * aM) * sin(q.x * (3.2 + 0.3 * aM) + t * (0.45 + 0.35 * aM) + fk * 2.4)
                 + 0.032 * sin(q.x * 6.0 - t * (0.6 + 0.4 * aH) + fk * 1.9);
        float width = 0.025 + 0.011 * fk + 0.009 * aM;
        float dist = (q.y - yy) / width;
        float band = exp(-dist * dist * 1.8) * smoothstep(1.12, 0.55, abs(q.x));
        float core = exp(-pow(dist * 3.2, 2.0));
        vec3 rbc = mix(palCyc(0.60 + 0.22 * fk + 0.12 * sin(q.x * 2.2 + t * (0.35 + 0.3 * aM))) * 1.10,
                       pal(0.97), core * 0.5);
        rbc *= 0.82 + 0.20 * aH + 0.09 * aB;
        col = mix(col, rbc, band * 0.78);
        alpha = max(alpha, band * 0.78);
    }

    // Floating glowing orbs with crisp cores.
    for (int i = 0; i < 3; i++) {
        float fi = float(i);
        vec2 oc = vec2(-0.44 + 0.42 * fi,
                       0.205 - 0.115 * mod(fi, 2.0) + 0.028 * sin(t * (0.45 + 0.35 * aM) + fi * 1.8)
                       + 0.014 * aB * sin(t * 1.0 + fi));
        float orr = length(q - oc);
        float rad = 0.028 + 0.007 * sin(fi * 2.2) + 0.007 * aH;
        float orb = smoothstep(rad, rad * 0.70, orr);
        vec3 ocCol = pal(0.42 + 0.18 * fi + 0.08 * aM);
        col = mix(col, ocCol * (1.35 + 0.30 * aB), orb * 0.90);
        alpha = max(alpha, orb * 0.90);
        col += ocCol * exp(-orr * orr * 220.0) * (0.50 + 0.25 * aH);
        col += pal(0.98) * smoothstep(rad * 0.42, 0.0, orr) * 0.55;
    }
    return vec4(col, alpha);
}

vec4 pzNearSample(vec2 q, float t, float aperture) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh();
    vec3 col = vec3(0.0);
    float alpha = 0.0;
    float soft = 0.005 + aperture * 0.075;
    // Two compact sweeping foreground leaves framing the lower corners.
    for (int i = 0; i < 2; i++) {
        float fi = float(i);
        float side = (i == 0) ? -1.0 : 1.0;
        vec2 a = vec2(side * (0.66 + 0.02 * sin(t * (0.3 + 0.3 * aM) + fi)), -0.46);
        vec2 b = vec2(side * (0.46 + 0.030 * sin(t * 0.26 + fi * 1.8)) * (1.0 - 0.04 * aB),
                      -0.08 + 0.035 * cos(t * (0.30 + 0.3 * aM) + fi));
        vec2 ab = b - a;
        float L = max(length(ab), 1e-4);
        vec2 dir = ab / L;
        vec2 nrm = vec2(-dir.y, dir.x);
        vec2 rel = q - a;
        float s = dot(rel, dir) / L;
        float v = dot(rel, nrm);
        float sc = clamp(s, 0.0, 1.0);
        float bow = 0.052 * side * sin(sc * 3.14159)
                  + 0.016 * sin(t * (0.40 + 0.35 * aM) + fi * 1.6) * sin(sc * 3.14159);
        v -= bow;
        float width = (0.060 + 0.018 * aB) * pow(max(0.0, sin(3.14159 * sc)), 0.88)
                    * (1.0 + 0.08 * aH * sin(sc * 8.0 + t * (0.9 + 0.4 * aM) + fi));
        float edgeD = abs(v) - width;
        float leaf = smoothstep(soft + 0.014, -soft, edgeD) * step(-0.02, s) * (1.0 - step(1.02, s));
        if (leaf > 0.002) {
            float vein = smoothstep(0.013 + soft, 0.003, abs(v));
            float sv = abs(fract(s * (9.0 + 2.0 * aH) - abs(v) * (18.0 + 4.0 * aM) + fi * 0.4) - 0.5);
            float sideVein = smoothstep(0.44, 0.50, sv) * smoothstep(0.0, 0.20, abs(v)) * 0.42;
            float rim = smoothstep(0.009 + soft * 0.5, 0.0, abs(edgeD + soft * 0.35)) * 0.65;
            vec3 dark = pal(0.05) * 0.35;
            vec3 lit = pal(0.40 + 0.08 * aM) * 0.62;
            vec3 tip = pal(0.78 + 0.04 * aH) * 0.86;
            vec3 lc = mix(dark, lit, smoothstep(0.0, 0.62, sc));
            lc = mix(lc, tip, smoothstep(0.58, 0.98, sc) * 0.60);
            lc *= 0.64 + 0.42 * smoothstep(0.0, 0.04, width - abs(v));
            lc += pal(0.94) * (vein * 0.26 + sideVein * 0.18) * (0.7 + 0.22 * aH);
            lc += pal(0.88) * rim * 0.28;
            lc += pal(0.78) * 0.10 * exp(-pow((v - width * 0.62) * 30.0, 2.0)) * smoothstep(0.1, 0.5, sc);
            lc *= 0.88 + 0.14 * aB + 0.09 * aM + 0.08 * aH;
            col = mix(col, lc, leaf * 0.92);
            alpha = max(alpha, leaf * 0.92);
        }
    }
    // Foreground bokeh orbs with aperture-dependent defocus.
    for (int i = 0; i < 4; i++) {
        float fi = float(i);
        vec2 c = vec2(-0.72 + 0.48 * fi + 0.05 * sin(t * (0.22 + 0.3 * aM) + fi * 1.3),
                      (mod(fi, 2.0) < 0.5 ? 0.30 : -0.30) + 0.060 * cos(t * (0.27 + 0.35 * aM) + fi * 2.0));
        float rr = length(q - c);
        float rad = (0.026 + 0.012 * sin(fi * 2.1 + 1.0)) * (1.0 + 0.26 * aH + 0.10 * aB + aperture * 0.7);
        float b = smoothstep(rad + soft * 1.8, rad - soft * 0.5, rr);
        vec3 bc = pal(0.45 + 0.12 * fi + 0.08 * aM);
        float ring = exp(-pow((rr - rad * 0.82) * 60.0, 2.0));
        vec3 bcol = bc * (0.42 + 0.34 * smoothstep(rad, 0.0, rr)) + pal(0.98) * 0.30 * exp(-rr * rr * 250.0) + bc * ring * 0.40;
        bcol *= 0.85 + 0.18 * aB + 0.16 * aH;
        col = mix(col, bcol, b * 0.72);
        alpha = max(alpha, b * 0.72);
    }
    return vec4(col, alpha);
}

vec3 pzScene(vec2 p, float vt, float focusWave, float t, float aperture) {
    // MATA 2D panorama: mid and near layers are scattered wider with aspect while the far sky spans the frame.
    float wide = clamp(uAspect / 2.1, 1.0, 2.6);
    // Distinct disparity per depth: far 0.12, mid 0.52, near 1.0.
    vec3 far = pzFar(p + vec2(-vt * 0.12 * 0.30, -vt * 0.12 * 0.035), t);
    vec4 mid = pzMid(vec2(p.x / wide, p.y) + vec2(-vt * 0.52 * 0.36, -vt * 0.52 * 0.050), t);
    vec4 near = pzNearSample(vec2(p.x / wide * 0.9, p.y) + vec2(-vt * 0.42, -vt * 0.050), t, aperture);
    vec3 col = mix(far, mid.rgb, mid.a);
    col = mix(col, near.rgb, near.a);
    // Subtle refocus bloom/haze around the focal plane.
    col += pal(0.72 + 0.08 * bandMid()) * 0.035 * focusWave * (0.6 + 0.4 * bandLevel());
    // Gentle lenticular sheen.
    col *= 1.0 + 0.022 * sin(p.x * 150.0 + vt * 8.0);
    col *= 0.94 + 0.08 * bandBass() + 0.06 * bandMid() + 0.05 * bandHigh() + 0.03 * ctrlD() + 0.03 * ctrlM();
    return max(col, 0.0);
}

vec3 fxParallax(vec2 pFull, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    float stripH = 0.170;
    float mainBottom = 1.0 - stripH;
    vec3 col = vec3(0.008, 0.010, 0.024);
    if (uv.y < mainBottom) {
        // Main refocused view.
        vec2 muv = vec2(uv.x, uv.y / mainBottom);
        vec2 mp = vec2((muv.x - 0.5) * aspect, (0.5 - muv.y) * 0.86) * (1.0 + 0.05 * aB + 0.02 * aBt + 0.04 * ctrlM());
        float vt = clamp((uPointer.x - 0.5) * 1.8 + 0.12 * sin(t * (0.23 + 0.35 * aM + 0.2 * ctrlS()))
                         + 0.28 * uMotion.z * sin(t * (0.5 + 0.3 * aM)) + (uEnergies.z - 0.3) * 0.25
                         + 0.42 * aB * sin(t * (1.0 + 0.5 * aM)) + 0.22 * aM + 0.35 * ctrlS(), -1.25, 1.25);
        float focusWave = 0.5 + 0.5 * sin(t * (0.31 + 0.40 * aM) + aM);
        float aperture = clamp(0.015 + 0.085 * focusWave + 0.04 * uEnergies.y + 0.08 * aB + 0.05 * aH + 0.05 * ctrlM(), 0.015, 0.22);
        col = pzScene(mp, vt, focusWave, t, aperture);
        // Frame shading: gentle vignette and inner shadow near the divider.
        col *= 1.0 - 0.20 * pow(length((muv - 0.5) * vec2(1.0, 1.05)) * 1.30, 2.2);
        col *= mix(1.0, 0.70, smoothstep(mainBottom - 0.09, mainBottom, uv.y));
        // Divider bar with gold accent.
        float sep = smoothstep(0.016, 0.004, abs(uv.y - mainBottom));
        col = mix(col, vec3(0.010, 0.013, 0.032), sep);
        col += pal(0.80 + 0.08 * aM) * exp(-abs(uv.y - mainBottom) * 900.0) * (0.95 + 0.30 * aB + 0.18 * aBt);
    } else {
        // 8-view light-field filmstrip with rounded cards.
        float lv = (uv.y - mainBottom) / stripH;
        col = mix(vec3(0.010, 0.013, 0.030), vec3(0.020, 0.024, 0.055), lv);
        float cu = uv.x * 8.0;
        int ci = clamp(int(floor(cu)), 0, 7);
        float cellX = fract(cu);
        vec2 c = vec2(cellX, lv);
        vec2 cc = c - 0.5;
        vec2 halfBox = vec2(0.5 - 0.030, 0.5 - 0.130);
        float sd = pzRoundBox(cc, halfBox, 0.065);
        float mask = smoothstep(0.010, -0.006, sd);
        vec2 iuv = vec2(cc.x / max(halfBox.x, 1e-3) * 0.5 + 0.5,
                        cc.y / max(halfBox.y, 1e-3) * 0.5 + 0.5);
        float cellAspect = max(0.4, (aspect / 8.0) / stripH);
        float spanX = 0.96 + 0.03 * aB;
        float spanY = spanX / cellAspect;
        vec2 cp = vec2((iuv.x - 0.5) * 2.0 * spanX, (0.5 - iuv.y) * 2.0 * spanY);
        float vtCell = clamp((float(ci) / 3.5 - 1.0) * (0.95 + 0.05 * sin(t * (0.3 + 0.4 * aM)))
                             + 0.16 * aB * sin(t * 1.2 + float(ci)), -1.3, 1.3);
        vec3 vc = pzScene(cp, vtCell, 0.5, t, 0.012);
        int activeIdx = clamp(int(floor(clamp(uPointer.x, 0.0, 0.9999) * 8.0)), 0, 7);
        bool isActive = (ci == activeIdx);
        vc *= isActive ? (1.06 + 0.08 * aBt) : (0.66 + 0.04 * aH);
        if (isActive) vc += pal(0.55 + 0.15 * aM) * 0.05;
        col = mix(col, vc, mask);
        // Rounded border; the active light-field view gets a bright accent frame and halo.
        float border = exp(-abs(sd) * (isActive ? 70.0 : 150.0));
        vec3 borderCol = isActive ? pal(0.92 + 0.04 * aM) * (1.10 + 0.30 * aH + 0.20 * aB + 0.18 * aBt)
                                  : pal(0.42) * 0.34;
        col += borderCol * border * (isActive ? 1.0 : 0.85);
        if (isActive) col += pal(0.85 + 0.08 * aM) * 0.09 * exp(-abs(sd) * 22.0);
    }
    return max(col, 0.0);
}
#endif // STAGE_EFFECT == 14

// Effect 15 — Dreamweave (G.9, procedural style-injection approximation)
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 15
vec3 dwContent(vec2 q, float t) {
    float horizon = -0.09;
    // MATA 2D panorama: mirror the sun and storybook tree further apart on ultra-wide frames.
    float hx = clamp(uAspect / 2.0, 1.0, 2.6);
    vec3 skyTop = vec3(0.055, 0.065, 0.20);
    vec3 skyHor = vec3(0.90, 0.46, 0.25);
    vec3 col;
    if (q.y > horizon) {
        float h = clamp((q.y - horizon) / 0.58, 0.0, 1.0);
        col = mix(skyHor, skyTop, pow(h, 0.72));
        // Warm cloud bands.
        float cl = fbm3(vec2(q.x * 2.6 + 1.7 + t * 0.025, q.y * 6.5 + 0.3));
        float cm = smoothstep(0.48, 0.78, cl) * smoothstep(horizon + 0.0, horizon + 0.16, q.y) * smoothstep(0.5, 0.12, q.y);
        col = mix(col, mix(vec3(0.98, 0.62, 0.46), vec3(0.42, 0.30, 0.56), h), cm * 0.68);
        // Sun disc, halo and reflection column.
        vec2 sp = q - vec2(0.29 * hx + 0.10 * ctrlS(), 0.155 + 0.05 * ctrlM());
        float sr = length(sp);
        col += vec3(1.0, 0.86, 0.62) * (smoothstep(0.070, 0.056, sr) * 1.25 + exp(-pow((sr - 0.10) * 30.0, 2.0)) * 0.35);
        col += vec3(1.0, 0.55, 0.28) * exp(-sr * sr * 26.0) * 0.45;
        // Far mountain ridges.
        float r1 = horizon + 0.055 + 0.085 * fbm3(vec2(q.x * 2.2 + 4.0, 0.0)) + 0.035 * sin(q.x * 7.0 + 1.0);
        float r2 = horizon + 0.020 + 0.070 * fbm3(vec2(q.x * 3.1 + 9.0, 2.0)) + 0.03 * sin(q.x * 11.0 + 2.4);
        if (q.y < r1) col = mix(vec3(0.24, 0.20, 0.42), vec3(0.40, 0.28, 0.46), smoothstep(r1 - 0.10, r1, q.y));
        if (q.y < r2) col = mix(vec3(0.08, 0.11, 0.25), vec3(0.19, 0.18, 0.36), smoothstep(r2 - 0.08, r2, q.y));
        if (q.y < horizon) {
            // Lake with ripples and a sun reflection column.
            float d = horizon - q.y;
            vec3 water = mix(vec3(0.05, 0.17, 0.28), vec3(0.10, 0.36, 0.42), smoothstep(0.0, 0.32, d));
            float rip = sin(q.y * 118.0 - t * 1.6 + sin(q.x * 16.0 + q.y * 36.0) * 1.4);
            water += vec3(0.25, 0.52, 0.62) * 0.22 * smoothstep(0.3, 1.0, rip);
            float column = exp(-pow((q.x - 0.29 * hx - 0.10 * ctrlS()) * (9.0 - 4.0 * d), 2.0)) * exp(-d * 2.2);
            float glint = 0.45 + 0.55 * sin(q.y * 170.0 - t * 2.0 + q.x * 20.0);
            water += vec3(1.0, 0.70, 0.40) * column * glint * 0.95;
            // Horizon glow line.
            water += vec3(1.0, 0.78, 0.52) * exp(-d * 62.0) * 0.75;
            col = water;
        }
        // Storybook tree silhouette with blossom canopy.
        float treeX = -0.27 * hx - 0.08 * ctrlS();
        float trunkX = treeX + 0.045 * sin((q.y + 0.26) * 7.0);
        float trunkW = 0.030 * (1.0 - smoothstep(-0.26, 0.04, q.y) * 0.45);
        float trunk = smoothstep(trunkW, trunkW * 0.55, abs(q.x - trunkX)) * step(horizon - 0.13, q.y) * step(q.y, 0.06);
        // Branches.
        float br = 0.0;
        for (int i = 0; i < 3; i++) {
            float fi = float(i);
            float sx = (i == 0 ? -1.0 : (i == 1 ? 1.0 : 0.25));
            vec2 a = vec2(treeX, 0.015 - 0.025 * fi);
            vec2 d = q - a;
            float ang = (i == 0 ? 0.65 : (i == 1 ? 2.50 : 1.90));
            vec2 l = rot2(-ang) * d;
            br = max(br, smoothstep(0.014, 0.004, abs(l.y)) * step(0.0, l.x) * step(l.x, 0.14) * smoothstep(0.14, 0.10, l.x));
        }
        float canopy = 0.0;
        vec2 cd = q - vec2(treeX, 0.135);
        float r = length(cd * vec2(1.0, 0.86));
        float a = atan(cd.y, cd.x);
        float blob = 0.150 + 0.040 * cos(a * 7.0 + 0.4) + 0.028 * fbm3(cd * 9.0 + 2.0);
        canopy = smoothstep(blob, blob - 0.022, r);
        float leafTex = fbm3(cd * 26.0 + 5.0);
        vec3 canopyCol = mix(vec3(0.04, 0.16, 0.14), vec3(0.16, 0.42, 0.27), leafTex);
        // Warm rim light from the sun side.
        canopyCol += vec3(0.95, 0.55, 0.30) * 0.45 * smoothstep(0.02, 0.24, q.x - treeX) * smoothstep(0.0, 0.15, q.y - 0.10);
        if (q.y < horizon + 0.004) {
            // Tree reflection in the lake (soft, rippled).
            vec2 rf = vec2(q.x, 2.0 * horizon - q.y);
            float refl = smoothstep(0.16, 0.0, length((rf - vec2(treeX, 0.135)) * vec2(1.0, 0.86)));
            col = mix(col, vec3(0.02, 0.08, 0.11), refl * 0.30 * (0.7 + 0.3 * sin(q.y * 130.0 + t * 1.5)));
        }
        col = mix(col, vec3(0.09, 0.055, 0.045), max(trunk, br));
        col = mix(col, canopyCol, canopy);
        // Blossom dots.
        vec2 bc = cd * 26.0;
        vec2 bi = floor(bc);
        float bh = hash21(bi + 7.0);
        vec2 bf = fract(bc) - 0.5;
        float bl = smoothstep(0.20, 0.04, length(bf - (hash22(bi) - 0.5) * 0.5));
        float blossom = bl * step(0.55, bh) * canopy;
        col = mix(col, mix(vec3(1.0, 0.55, 0.68), vec3(1.0, 0.86, 0.68), step(0.78, bh)), blossom * 0.92);
    } else {
        col = vec3(0.03, 0.06, 0.16);
    }
    return col;
}

vec3 fxDreamweave(vec2 p, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    // Style strength: touch drag + mid boost dream blend; bass widens the swirl.
    float style = clamp(0.66 + 0.20 * sin(t * (0.27 + 0.30 * aM)) + 0.22 * (uPointer.y - 0.5) * 2.0 * (0.3 + 0.7 * uMotion.w)
                        + 0.25 * (uMotion.z - 0.2) + 0.14 * aM + 0.14 * aB * sin(t * 0.8)
                        + 0.14 * ctrlS() + 0.06 * ctrlM(), 0.38, 1.0);
    vec2 q = p;
    // Two passes of swirl warp + domain flow.
    for (int i = 0; i < 2; i++) {
        float fi = float(i);
        vec2 d = q - vec2(0.05, 0.01);
        float r = length(d);
        float ang = style * (0.46 + 0.20 * fi + 0.24 * aB + 0.16 * aH + 0.12 * ctrlM()) * exp(-r * r * 1.25)
                  + 0.14 * style * sin(q.x * 6.0 + q.y * 4.0 + t * (0.16 + 0.28 * aM) + fi);
        q = vec2(0.05, 0.01) + rot2(ang) * d;
        q += style * (0.034 + 0.022 * aH) * vec2(sin(q.y * 11.0 + t * (0.25 + 0.35 * aM) + fi), cos(q.x * 9.0 - t * 0.22 + fi));
    }
    vec3 clean = dwContent(p, t);
    vec3 warped = dwContent(q, t);
    float L = luma(warped);
    // Jewel palette transfer.
    vec3 jewel = pal(0.08 + 0.10 * aH + 0.86 * smoothstep(0.04, 0.72, L)) * (0.50 + 0.90 * L) * (0.92 + 0.16 * aB + 0.08 * aM + 0.08 * aBt);
    vec3 chroma = warped - vec3(L);
    jewel += chroma * 0.42;
    // Structure lock: clean edges re-enter the dream as a glow between the two samples.
    float edge = clamp(length(clean - warped) * 2.2 + length(clean - warped) * 0.9, 0.0, 1.6);
    vec3 styl = jewel;
    // Ornamental swirl strokes following the flow field.
    float flow = fbm3(q * 3.4 + vec2(t * (0.05 + 0.08 * aM), -t * 0.04));
    float swirl = sin((q.x * 0.8 + q.y * 1.1) * (15.0 + 4.0 * aH) + flow * 16.0 + length(q) * 14.0 - t * (0.30 + 0.55 * aM));
    float strokes = smoothstep(0.88 - 0.04 * aH, 0.995, 0.5 + 0.5 * swirl);
    float maskR = smoothstep(0.10, 0.35, L) * smoothstep(0.80, 0.30, length(q * vec2(0.85, 1.0)));
    styl += mix(pal(0.72 + 0.1 * aM), pal(0.98), flow) * strokes * (0.48 + 0.20 * aH + 0.12 * aBt) * maskR;
    // Irises / rosettes around sampled points.
    vec2 ic = q * 13.5 + vec2(1.3, 2.7);
    vec2 iid = floor(ic);
    vec2 ifc = fract(ic) - 0.5;
    float ih = hash21(iid + 9.0);
    float ir = length(ifc);
    float ia = atan(ifc.y, ifc.x);
    float rose = exp(-pow((ir - 0.19 - 0.065 * cos(5.0 * ia + ih * 9.0 + t * 0.3)) * 26.0, 2.0));
    rose += exp(-ir * ir * 900.0) * 1.5;
    float irisMask = step(0.84 - 0.04 * aH - 0.03 * ctrlD(), ih) * smoothstep(0.40, 0.22, ir);
    styl = mix(styl, pal(0.55 + 0.4 * ih + 0.1 * aM) * 1.8 * (1.0 + 0.15 * aB), rose * irisMask * (0.9 + 0.15 * aH));
    // Star flecks.
    vec2 sc = q * vec2(aspect * 54.0, 54.0);
    vec2 sid = floor(sc);
    float sh = hash21(sid + 3.1);
    vec2 sf = fract(sc) - 0.5;
    float star = step(0.90 - 0.035 * aH - 0.03 * ctrlD(), sh) * (exp(-abs(sf.x) * 34.0) * exp(-abs(sf.y) * 6.0) + exp(-abs(sf.y) * 34.0) * exp(-abs(sf.x) * 6.0));
    styl += mix(vec3(1.0, 0.95, 0.85), pal(0.9), 0.5) * star * (0.55 + 0.45 * sin(t * (2.0 + 3.0 * aH) + sh * 70.0)) * 0.9 * (1.0 + 0.6 * aH);
    // Edge glow and tonal bands preserved from the clean scene.
    styl += mix(pal(0.92), vec3(0.8, 0.95, 1.0), 0.35) * edge * (0.55 + 0.24 * aH + 0.10 * aB);
    styl *= 0.86 + 0.20 * hash21(floor(p * 70.0) + floor(t * 3.0));
    // Blend clean -> dream.
    float blend = smoothstep(0.20, 0.92, style);
    vec3 col = mix(clean, styl, blend);
    // Dreamy veil and glow.
    col += pal(0.88) * (0.10 + 0.04 * aM) * smoothstep(0.55, 0.90, flow) * blend;
    col *= 1.0 - 0.30 * pow(length((uv - 0.5) * vec2(1.05, 1.0)) * 1.35, 2.25);
    col += (hash21(uv * 950.0 + t) - 0.5) * 0.015;
    // Style meter ticks at the top-left edge (subtle visual feedback while dragging).
    float meterTop = 1.0 - vUv.y; // MATA 2D: WebGL vUv is bottom-up; keep the style meter at the top-left edge.
    float meter = step(vUv.x, style * 0.16) * step(meterTop, 0.012) * smoothstep(0.006, 0.002, abs(meterTop - 0.006));
    col += pal(0.9) * meter * (0.4 + 0.15 * aM) * step(0.02, uMotion.w + 0.03);
    col *= 0.93 + 0.14 * aB + 0.10 * aM + 0.08 * aH;
    return col;
}
#endif // STAGE_EFFECT == 15

// ---------------------------------------------------------------------------
// Effect 16 — Aurora Mycelium capstone (G.10)
// ---------------------------------------------------------------------------
#if STAGE_EFFECT == 0 || STAGE_EFFECT == 16
float chladniCombined(vec2 xy, float t) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh();
    float z1 = cos(1.0 * MD_PI * xy.x) * cos(5.0 * MD_PI * xy.y) - cos(5.0 * MD_PI * xy.x) * cos(1.0 * MD_PI * xy.y);
    float z2 = cos(2.0 * MD_PI * xy.x) * cos(5.0 * MD_PI * xy.y) - cos(5.0 * MD_PI * xy.x) * cos(2.0 * MD_PI * xy.y);
    float z3 = cos(3.0 * MD_PI * xy.x) * cos(6.0 * MD_PI * xy.y) - cos(6.0 * MD_PI * xy.x) * cos(3.0 * MD_PI * xy.y);
    return (0.45 + 0.55 * aB + 0.25 * ctrlM()) * z1 + (0.35 * sin(t * (0.35 + 0.4 * aM + 0.2 * ctrlS())) + 0.45 * aM + 0.30 * ctrlS()) * z2 + (0.30 + 0.55 * aH + 0.25 * ctrlD()) * z3;
}

vec3 fxAurora(vec2 p, vec2 uv, float t) {
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat(), aLv = bandLevel();
    // 1. Distant ink clouds (Chromatic Breath, dimmed as a backdrop).
    vec3 col = chromaticBreath(p, uv, t, 0.46);
    // 2. Turing Bloom aura behind the canopy.
    vec2 auv = p * (0.95 + 0.14 * aB + 0.04 * aBt + 0.06 * ctrlM()) + vec2(0.5, 0.47) + vec2(0.04 * sin(t * (0.11 + 0.3 * aM)), 0.03 * cos(t * 0.09)) + vec2(0.03 * aM, 0.02 * aH);
    float B = clamp(texture(uTex0, auv).g * (0.86 + 0.32 * aB + 0.18 * aM + 0.10 * ctrlD()) + 0.05 * aH, 0.0, 1.25);
    float ar = length(p * (1.0 + 0.10 * aB + 0.05 * ctrlM()) - vec2(0.0, 0.04));
    float aa = atan(p.y - 0.04, p.x);
    float lobe = 0.55 + 0.45 * pow(0.5 + 0.5 * cos(aa * (8.0 + 2.0 * aM + 1.5 * ctrlS()) + 0.3 * sin(t * 0.25) + 1.0 * aM), 1.4);
    float aura = smoothstep(0.58 + 0.10 * aB, 0.10, ar) * (0.25 + 0.75 * lobe) * smoothstep(0.05, 0.65, B);
    vec3 auraCol = mix(pal(0.42 + 0.10 * aM), pal(0.92), smoothstep(0.2, 1.0, B));
    auraCol += pal(0.98) * pow(clamp(1.0 - abs(B - (0.36 + 0.08 * aB)) * (3.0 + 0.8 * ctrlD()), 0.0, 1.0), 3.0) * (0.7 + 0.5 * aH);
    col += auraCol * aura * (0.56 + 0.12 * aH + 0.07 * aLv + 0.06 * ctrlD()) * (0.90 + 0.15 * aM);
    // 3. Cymatic stage in perspective at the bottom.
    vec2 cp = p - vec2(0.0, -0.315);
    float cr = length(cp / vec2(0.47, 0.125));
    if (cr < 1.15) {
        vec2 cq = cp / vec2(0.47, 0.125);
        vec2 xy = cq * 0.82;
        // Perspective warp narrows further away.
        xy.x *= 1.0 / (1.0 + 0.25 * cq.y);
        xy *= (1.0 + 0.10 * aB + 0.04 * aBt + 0.06 * ctrlM());
        float z = chladniCombined(xy, t);
        float lines = exp(-abs(z) * (24.0 + 6.0 * aH + 4.0 * ctrlD()));
        vec3 stage = mix(pal(0.82 + 0.08 * aM), pal(0.95), 0.4) * lines * (0.75 + 0.5 * uFxBeat + 0.4 * aBt);
        stage += pal(0.55) * 0.32 * exp(-pow((length(cq) - (0.93 + 0.08 * aB + 0.05 * ctrlM())) * 24.0, 2.0));
        stage += pal(0.38) * (0.30 + 0.20 * aH) * exp(-length(cq) * 3.2);
        stage *= 0.92 + 0.14 * aB + 0.10 * aM + 0.10 * aH;
        // Sand-like glitter.
        vec2 gcell = cq * (80.0 + 20.0 * ctrlD());
        float gh = hash21(floor(gcell) + 4.0);
        stage += pal(0.9) * step(0.72 - 0.04 * ctrlD(), gh) * smoothstep(0.3, 0.05, length(fract(gcell) - 0.5)) * lines * 1.3;
        float stageMask = smoothstep(1.06, 0.98, cr);
        col = mix(col, col * 0.72 + stage * 0.88, stageMask);
        col += stage * smoothstep(1.25, 0.98, cr) * 0.22;
    }
    // 4. Mycelial ground network in the lower third (tiled horizontally across the panorama).
    float groundRep = max(1.0, aspect / 1.78);
    vec2 muv = vec2(uv.x * groundRep, clamp((uv.y - 0.61) / 0.37, 0.0, 1.0));
    float tr = texture(uTex1, muv).r;
    float trHalo = 0.25 * (texture(uTex1, muv + vec2(0.012, 0.0)).r + texture(uTex1, muv - vec2(0.012, 0.0)).r
                         + texture(uTex1, muv + vec2(0.0, 0.02)).r + texture(uTex1, muv - vec2(0.0, 0.02)).r);
    float fade = smoothstep(0.60, 0.72, uv.y) * smoothstep(1.0, 0.92, uv.y);
    float vv = smoothstep(0.08 - 0.04 * aB - 0.02 * ctrlM(), 0.88, tr + 0.05 * aB);
    vec3 veinCol = mix(pal(0.26 + 0.08 * aM) * 0.55, pal(0.88), smoothstep(0.20, 0.80, vv));
    col += veinCol * smoothstep(0.14, 0.62, vv) * fade * (0.72 + 0.30 * sin(t * (2.8 + 2.4 * aM + 1.5 * ctrlS()) - tr * 18.0 + p.x * 8.0)) * (0.92 + 0.18 * aB + 0.12 * aH);
    col += pal(0.90) * max(trHalo - tr * 0.35, 0.0) * fade * (0.55 + 0.18 * aH + 0.10 * aB + 0.10 * ctrlD());
    // 5. Drifting bokeh and star dust.
    vec2 bc = p * 24.0;
    vec2 bid = floor(bc);
    float bh = hash21(bid + 8.0);
    vec2 bf = fract(bc) - 0.5;
    float orbs = smoothstep(0.16 + 0.04 * aH, 0.02, length(bf - (hash22(bid) - 0.5) * 0.5)) * step(0.93 - 0.05 * aH - 0.03 * ctrlD(), bh);
    col += pal(0.55 + 0.4 * bh + 0.08 * aM) * orbs * (0.25 + 0.30 * sin(t * (1.5 + 2.5 * aH) + bh * 50.0)) * (1.0 + 0.5 * aH + 0.15 * aBt);
    // Subtle vignette.
    col *= 1.0 - 0.28 * pow(length((uv - 0.5) * vec2(1.04, 1.0)) * 1.32, 2.2);
    col *= 0.92 + 0.14 * aB + 0.10 * aM + 0.08 * aH;
    return col;
}
#endif // STAGE_EFFECT == 16

// ---------------------------------------------------------------------------
// 2D stage entry point (panoramic viewport mapped to Amazing VR p-space)
// ---------------------------------------------------------------------------
void main() {
    vec2 p = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5);
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    float T = uTime;
    vec3 col = vec3(0.0);
#if STAGE_EFFECT == 5
    col = fxZomePortals(p, uv, T);
#elif STAGE_EFFECT == 6
    col = fxAlchemy(p, uv, T);
#elif STAGE_EFFECT == 7
    col = chromaticBreath(p, uv, T, 1.0);
#elif STAGE_EFFECT == 8
    col = fxTuringAura(p, uv, T);
#elif STAGE_EFFECT == 9
    col = fxCymatic(p, uv, T);
#elif STAGE_EFFECT == 10
    col = fxLumenBg(p, uv, T);
#elif STAGE_EFFECT == 11
    col = fxMycelial(p, uv, T);
#elif STAGE_EFFECT == 12
    col = fxSplatBg(p, uv, T);
#elif STAGE_EFFECT == 13
    col = fxEinstein(p, uv, T);
#elif STAGE_EFFECT == 14
    col = fxParallax(p, uv, T);
#elif STAGE_EFFECT == 15
    col = fxDreamweave(p, uv, T);
#elif STAGE_EFFECT == 16
    col = fxAurora(p, uv, T);
#else
    col = vec3(0.0);
#endif
    outColor = vec4(max(col, 0.0), 1.0);
}
