// GIF en bucle para el .pptx (y para subir a Canva). Coordenadas en pulgadas de la diapositiva.
// Cada GIF lleva transparencia de 1 bit con los bordes suavizados contra el color exacto que tiene debajo (bg).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync, execSync } = require("child_process");

const GPX = 144; // px por pulgada (página de Canva de 1920 × 1080)
const FONTS = path.resolve(__dirname, "../fuentes");
const ICONS = path.join(path.dirname(require.resolve("@material-symbols/svg-500/package.json")), "rounded");
const TMP = path.join(process.env.RAYMOD_TMP || require("os").tmpdir(), "raymod-frames");

const TAU = 2 * Math.PI;
const wave = (t, cycles, phase = 0) => 0.5 - 0.5 * Math.cos(TAU * (cycles * t + phase)); // 0 → 1 → 0
const easeIO = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
const frac = (v) => v - Math.floor(v);
// Mismo perfil que el "float" del HTML: sube con un pequeño sobrepaso (resorte) y vuelve.
function floatK(u) {
  const k = [[0, 0], [0.42, 1.12], [0.58, 1], [1, 0]];
  for (let i = 0; i < 3; i++) if (u <= k[i + 1][0]) {
    const s = (u - k[i][0]) / (k[i + 1][0] - k[i][0]);
    return k[i][1] + (k[i + 1][1] - k[i][1]) * easeIO(s);
  }
  return 0;
}
function shakeDeg(u) {
  const k = [[0, 0], [0.05, -9], [0.1, 8], [0.15, -6], [0.2, 5], [0.25, -3], [0.3, 2], [0.4, 0], [1, 0]];
  for (let i = 0; i < k.length - 1; i++) if (u <= k[i + 1][0]) return k[i][1] + (k[i + 1][1] - k[i][1]) * (u - k[i][0]) / (k[i + 1][0] - k[i][0]);
  return 0;
}
function cookiePts(cx, cy, R, n, a, rot = 0) {
  const pts = [];
  for (let i = 0; i <= 360; i++) {
    const th = (i / 360) * TAU;
    const r = R * (1 - a + a * (Math.cos(n * (th + rot)) + 1) / 2);
    pts.push([cx + r * Math.cos(th), cy + r * Math.sin(th)]);
  }
  return pts;
}
const pathD = (pts) => "M" + pts.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join("L") + "Z";
const lerp = (A, B, k) => A.map((p, i) => [p[0] + (B[i][0] - p[0]) * k, p[1] + (B[i][1] - p[1]) * k]);
const rotPts = (P, cx, cy, ang) => P.map(([x, y]) => [cx + (x - cx) * Math.cos(ang) - (y - cy) * Math.sin(ang), cy + (x - cx) * Math.sin(ang) + (y - cy) * Math.cos(ang)]);
const iconD = {};
const icon = (n) => (iconD[n] ??= fs.readFileSync(path.join(ICONS, n + "-fill.svg"), "utf8").match(/ d="([^"]+)"/)[1]);

// ---------- capas (reciben t ∈ [0,1) y el contexto de coordenadas) ----------
const L = {
  cookie: (o) => (t, c) => {
    const R = c.S(o.d / 2), cx = c.X(o.cx), cy = c.Y(o.cy);
    const rot = (o.spin || 0) * (TAU / o.n) * t;
    return `<path d="${pathD(cookiePts(cx, cy, R, o.n, o.a, rot + (o.rot0 || 0)))}" fill="#${o.color}"/>`;
  },
  // cookie de 7 → trébol → círculo ondulado → cookie de 7, girando
  morph: (o) => (t, c) => {
    const R = c.S(o.d / 2), cx = c.X(o.cx), cy = c.Y(o.cy);
    const seq = [cookiePts(cx, cy, R, 7, 0.14), cookiePts(cx, cy, R, 4, 0.22, Math.PI / 4), cookiePts(cx, cy, R, 12, 0.06)];
    seq.push(seq[0]);
    const seg = Math.min(2, Math.floor(t * 3)), k = easeIO(t * 3 - seg);
    return `<path d="${pathD(rotPts(lerp(seq[seg], seq[seg + 1], k), cx, cy, (o.spin || 0) * (TAU / 7) * t))}" fill="#${o.color}"/>`;
  },
  circle: (o) => (t, c) => {
    let s = 1, dx = 0, dy = 0;
    if (o.pulse) s = 1 + (o.pulse.s - 1) * wave(t, o.pulse.cycles, o.pulse.phase);
    if (o.float) { const f = floatK(frac(t * (o.float.cycles || 1) + (o.float.phase || 0))); dx = (o.float.dx || 0) * f; dy = (o.float.dy || 0) * f; }
    return `<circle cx="${c.X(o.cx + dx).toFixed(1)}" cy="${c.Y(o.cy + dy).toFixed(1)}" r="${(c.S(o.d / 2) * s).toFixed(2)}" fill="#${o.color}"/>`;
  },
  text: (o) => (t, c) => `<text x="${c.X(o.cx).toFixed(1)}" y="${(c.Y(o.cy) + o.size * 2 * 0.36).toFixed(1)}" text-anchor="middle" font-family="${o.font}" font-weight="700" font-size="${o.size * 2}" fill="#${o.color}">${o.text}</text>`,
  icon: (o) => (t, c) => {
    const size = c.S(o.size), x = c.X(o.cx), y = c.Y(o.cy);
    let s = 1, r = 0;
    if (o.pulse) s = 1 + (o.pulse.s - 1) * wave(t, o.pulse.cycles, o.pulse.phase);
    if (o.shake) r = shakeDeg(frac(t * o.shake.cycles));
    const k = (size * s) / 960;
    return `<g transform="translate(${x} ${y}) rotate(${r.toFixed(2)}) scale(${k}) translate(-480 480)"><path d="${icon(o.name)}" fill="#${o.color}"/></g>`;
  },
  rect: (o) => (t, c) => {
    let w = o.w;
    if (o.pulseX) w = o.w * (1 + (o.pulseX.s - 1) * wave(t, o.pulseX.cycles));
    if (o.grow) w = o.w * (1 + (o.grow.s - 1) * wave(t, o.grow.cycles));
    let h = o.h, y = o.y;
    if (o.pulseY) { h = o.h * (1 + (o.pulseY.s - 1) * wave(t, o.pulseY.cycles, o.pulseY.phase)); y = o.y + (o.h - h) / 2; }
    const r = Math.min(o.r ?? Math.min(w, h) / 2, Math.min(w, h) / 2);
    return `<rect x="${c.X(o.x).toFixed(1)}" y="${c.Y(y).toFixed(1)}" width="${c.S(w).toFixed(1)}" height="${c.S(h).toFixed(1)}" rx="${c.S(r).toFixed(1)}" fill="#${o.color}"/>`;
  },
  // Contenedor que cambia el radio de sus esquinas (como el morphR del HTML)
  morphRect: (o) => (t, c) => {
    const st = [[1, 1, 1, 1], [0.4, 1.5, 0.4, 1.5], [1.5, 0.5, 1.5, 0.5]].map((v) => v.map((q) => q * o.r));
    st.push(st[0]);
    const seg = Math.min(2, Math.floor(t * 3)), k = easeIO(t * 3 - seg);
    const R = st[seg].map((v, i) => c.S(Math.min(v + (st[seg + 1][i] - v) * k, Math.min(o.w, o.h) / 2)));
    const x = c.X(o.x), y = c.Y(o.y), w = c.S(o.w), h = c.S(o.h);
    const [a, b, e, d] = R; // sup-izq, sup-der, inf-der, inf-izq
    return `<path d="M${x + a},${y}H${x + w - b}A${b},${b} 0 0 1 ${x + w},${y + b}V${y + h - e}A${e},${e} 0 0 1 ${x + w - e},${y + h}H${x + d}A${d},${d} 0 0 1 ${x},${y + h - d}V${y + a}A${a},${a} 0 0 1 ${x + a},${y}Z" fill="#${o.color}"/>`;
  },
  line: (o) => (t, c) => `<line x1="${c.X(o.x1)}" y1="${c.Y(o.y1)}" x2="${c.X(o.x2)}" y2="${c.Y(o.y2)}" stroke="#${o.color}" stroke-width="${o.lw * 2}"${o.dash ? ' stroke-dasharray="12 9"' : ""}/>`,
  travel: (o) => (t, c) => {
    const u = frac(t * (o.cycles || 1) + (o.phase || 0)), e = o.linear ? u : easeIO(u);
    const op = u < 0.08 ? u / 0.08 : u > 0.88 ? (1 - u) / 0.12 : 1;
    const x = o.x0 + (o.x1 - o.x0) * e, y = o.y0 + (o.y1 - o.y0) * e;
    if (o.rect) return `<rect x="${c.X(x - o.rect.w / 2).toFixed(1)}" y="${c.Y(y - o.rect.h / 2).toFixed(1)}" width="${c.S(o.rect.w)}" height="${c.S(o.rect.h)}" rx="${c.S(o.rect.w / 2)}" fill="#${o.color}" opacity="${op.toFixed(2)}"/>`;
    return `<circle cx="${c.X(x).toFixed(1)}" cy="${c.Y(y).toFixed(1)}" r="${c.S(o.d / 2)}" fill="#${o.color}" opacity="${op.toFixed(2)}"/>`;
  },
  image: (o) => {
    const href = "data:image/png;base64," + fs.readFileSync(o.file).toString("base64");
    return (t, c) => `<image href="${href}" x="${c.X(o.x)}" y="${c.Y(o.y)}" width="${c.S(o.w)}" height="${c.S(o.h)}"/>`;
  },
  // Ondas del filtro espacial sobre polar_base.png (coordenadas del SVG de 1000 × 1000).
  polarWaves: (o) => (t, c) => {
    const k = c.S(o.w) / 1000, ox = c.X(o.x), oy = c.Y(o.y);
    const dir = (deg, r) => [500 - r * Math.cos(deg * Math.PI / 180), 500 - r * Math.sin(deg * Math.PI / 180)];
    const arc = (deg, Ld, color, u, fadeAt) => {
      const [sx, sy] = dir(deg, 395), ang = Math.atan2(500 - sy, 500 - sx), r = 62, da = 0.5;
      const mx = Math.cos(ang) * Ld * u, my = Math.sin(ang) * Ld * u;
      const p0 = [sx + mx + r * Math.cos(ang - da), sy + my + r * Math.sin(ang - da)], p1 = [sx + mx + r * Math.cos(ang + da), sy + my + r * Math.sin(ang + da)];
      const op = u < 0.15 ? u / 0.15 : Math.max(0, 1 - (u - 0.15) / (fadeAt - 0.15));
      return `<path d="M${p0}A${r},${r} 0 0 1 ${p1}" fill="none" stroke="#${color}" stroke-width="11" stroke-linecap="round" opacity="${(0.95 * op).toFixed(2)}"/>`;
    };
    let s = "";
    for (let i = 0; i < 3; i++) { const u = frac(t + i / 3); s += arc(90, 235, o.cIn, u, 1) + arc(215, 120, o.cOut, u, 0.55); }
    const ru = frac(t * 3);
    for (const [x, y] of [[430, 430], [570, 430], [570, 570], [430, 570]])
      s += `<circle cx="${x}" cy="${y}" r="${(34 * (1 + 0.9 * ru)).toFixed(1)}" fill="none" stroke="#${o.cIn}" stroke-width="5" opacity="${(0.85 * (1 - ru)).toFixed(2)}"/>`;
    return `<g transform="translate(${ox} ${oy}) scale(${k})">${s}</g>`;
  },
};

function fontconf() {
  fs.mkdirSync(TMP, { recursive: true });
  const f = path.join(TMP, "fonts.conf");
  fs.writeFileSync(f, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><dir>${FONTS}</dir></fontconfig>`);
  return f;
}

// spec: {name, x, y, w, h, bg, loop (s), fps, layers: [...]}
function renderGif(spec, outDir) {
  const W = Math.round(spec.w * GPX), H = Math.round(spec.h * GPX), n = Math.round(spec.loop * spec.fps);
  const c = { X: (v) => (v - spec.x) * GPX, Y: (v) => (v - spec.y) * GPX, S: (v) => v * GPX };
  const frames = [];
  for (let i = 0; i < n; i++) frames.push(spec.layers.map((f) => f(i / n, c)).join(""));
  const hash = crypto.createHash("md5").update(JSON.stringify([W, H, spec.fps, spec.bg, frames])).digest("hex");
  const out = path.join(outDir, spec.name + ".gif"), hf = path.join(TMP, spec.name + ".hash");
  if (fs.existsSync(out) && fs.existsSync(hf) && fs.readFileSync(hf, "utf8") === hash) return out;
  fs.mkdirSync(outDir, { recursive: true });
  const dir = path.join(TMP, spec.name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  frames.forEach((body, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, "0")}.svg`),
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`));
  execSync(`ls ${dir}/*.svg | xargs -P 8 -I{} rsvg-convert -o {}.png {}`, { env: { ...process.env, FONTCONFIG_FILE: fontconf() } });
  // Color: compuesto sobre el fondo real; opacidad: umbral al 50 %. Paleta con un índice transparente.
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(spec.fps), "-i", path.join(dir, "f%03d.svg.png"),
    "-filter_complex",
    `color=c=0x${spec.bg}:s=${W}x${H}:r=${spec.fps}[bg];[0:v]format=rgba,split[x][y];[bg][x]overlay=shortest=1,format=rgb24[c];`
    + `[y]alphaextract,lutyuv=y='if(gt(val,127),255,0)'[m];[c][m]alphamerge,split[a][b];`
    + `[a]palettegen=reserve_transparent=1:stats_mode=full[p];[b][p]paletteuse=alpha_threshold=128:dither=none`,
    "-loop", "0", out]);
  fs.writeFileSync(hf, hash);
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

module.exports = { L, renderGif, GPX };
