// La cadena de audio de RAY-MOD, paso a paso: genera cadena_audio.pptx (con GIF para Canva), cadena_audio.html,
// las vistas previas y los GIF. Basado en el generador de docs/presentacion/fuente/deck.js.
// Uso: node deck.js <carpeta docs/presentacion>
const fs = require("fs");
const path = require("path");
const pptxgen = require("pptxgenjs");
const JSZip = require("jszip");
const { execFileSync } = require("child_process");

const OUT = path.resolve(process.argv[2]);
const G = path.join(OUT, "graficos");
const FONTS = path.resolve(__dirname, "../fuentes");
const W = 13.333, H = 7.5;

// Paleta de la pantalla (display/src/theme.h). Sin "#" para pptxgenjs.
const C = {
  primary: "A8C8FF", onPrimary: "0A305F", pc: "284777", opc: "D6E3FF",
  secondary: "BEC6DC", onSecondary: "283141", sc: "3E4759", osc: "DAE2F9",
  tertiary: "DCBCE0", onTertiary: "3F2844", tc: "573E5C", otc: "FAD8FD",
  surface: "111318", scl: "191C20", scn: "1D2024", sch: "282A2F", schh: "33353A",
  on: "E2E2E9", onv: "C4C6D0", outline: "8E9099", ov: "44474E",
  ok: "A8C8FF", okC: "284777", okT: "D6E3FF",
  warn: "F5BF48", warnC: "5B4300", warnT: "FFDF9E",
  anom: "FFB783", anomC: "6E3900", anomT: "FFDCC4",
  fail: "FFB4AB", failC: "93000A", failT: "FFDAD6",
};
const F = { h: "Google Sans", b: "Google Sans", m: "Google Sans Code" };

// ---------- modelo de la diapositiva ----------
const deck = [];
let cur;
const slide = (notes) => { cur = { items: [], notes }; deck.push(cur); return cur; };
const add = (o) => { cur.items.push(o); return o; };
const rect = (x, y, w, h, fill, o = {}) => add({ t: "rect", x, y, w, h, fill, ...o });
const pill = (x, y, w, h, fill, o = {}) => rect(x, y, w, h, fill, { r: Math.min(w, h) / 2, ...o });
const ell = (x, y, w, h, fill, o = {}) => add({ t: "ell", x, y, w, h, fill, ...o });
const img = (x, y, w, h, file, o = {}) => add({ t: "img", x, y, w, h, file, ...o });
const line = (x1, y1, x2, y2, color, lw = 2, o = {}) => add({ t: "line", x1, y1, x2, y2, color, lw, ...o });
// runs: texto o [{t, ...estilo, br:true para nuevo párrafo después}]
const txt = (x, y, w, h, runs, o = {}) => add({ t: "text", x, y, w, h,
  runs: typeof runs === "string" ? [{ t: runs }] : runs,
  font: F.b, size: 16, color: C.on, bold: false, align: "left", valign: "top", ls: 1, ...o });

const GL = require("./gifs").L;
const gifI = (spec, o = {}) => add({ t: "gif", bg: C.surface, ...spec, ...o });
const kicker = (x, y, s, color = C.primary, o = {}) => txt(x, y, 9, 0.3, s.toUpperCase(), { size: 13, bold: true, cs: 2, color, ...o });
const header = (k, title) => { // k: nombre de la sección, solo para leer el código
  txt(0.6, 0.62, 10.6, 0.9, title, { font: F.h, size: 42, bold: true, anim: 1 });
};
const footer = (n) => {
  cur.progress = true;   // la barra de avance se agrega al final, cuando ya se sabe el total
  txt(0.6, 6.98, 4, 0.3, "RAY-MOD · CADENA DE AUDIO", { size: 12, bold: true, cs: 1, color: C.outline });
  txt(11.7, 6.98, 1.0, 0.3, String(deck.length).padStart(2, "0"), { font: F.m, size: 12, color: C.outline, align: "right" });
};
// Texto centrado sobre una forma
const label = (x, y, w, h, runs, o = {}) => txt(x, y, w, h, runs, { align: "center", valign: "middle", ...o });

// ======================= Animaciones del mecanismo =======================
// anim(): un elemento que se dibuja cuadro por cuadro (t ∈ [0,1)). En el .pptx va como GIF en bucle;
// en el HTML, como una tira de cuadros SVG que avanza con una animación CSS (se puede pausar y capturar).
// svgI: diagrama fijo (SVG inline en el HTML, PNG en el .pptx). Las piezas que se mueven van en MV(...)
// y solo se animan con transformaciones CSS (translate/rotate/scale/opacity): nada se redibuja por cuadro.
const svgI = (name, x, y, w, h, draw, o = {}) => add({ t: "svg", name, x, y, w, h, draw, ...o });
const MV = (cls, vars, inner) => `<g class="mv mv-${cls}" style="${vars}">${inner}</g>`;
const HID = "opacity:0;";                                   // no se ve en la versión fija; la animación lo muestra
const ST = (inner) => `<g class="stonly">${inner}</g>`;   // solo en la versión fija (pptx y vistas previas)
const ORG = (c, x, y) => `transform-box:view-box;transform-origin:${c.X(x).toFixed(1)}px ${c.Y(y).toFixed(1)}px;`;
const PX_ = (v) => `${v.toFixed(1)}px`;
const DAT = JSON.parse(fs.readFileSync(path.join(__dirname, "datos.json"), "utf8"));
// Punto que sigue a una onda: sube y baja senoidal con las mismas reglas .mv que la onda que se desliza
// (mismo arranque, duración y avance lineal), así no se desfasan al cambiar de diapositiva.
let KF_N = 0;
const sineKF = (amp, phase, dur, off = 0) => {   // translateY = off + amp·sin(2πt/dur + phase)
  const name = `kf${KF_N++}`, n = 96;
  let k = "";
  for (let i = 0; i <= n; i++) k += `${((i / n) * 100).toFixed(3)}%{translate:0 ${(off + amp * Math.sin(2 * Math.PI * (i / n) + phase)).toFixed(2)}px}`;
  cur.css = (cur.css || "") + `@keyframes ${name}{${k}}`;
  return `animation-name:${name};--d:${dur}s;`;
};
const K = (n) => "#" + C[n];
const TAU = 2 * Math.PI;
const fr = (v) => v - Math.floor(v);
const P = (c, x, y) => `${c.X(x).toFixed(1)},${c.Y(y).toFixed(1)}`;
// Curva y = yc − amp·f(x) muestreada entre x0 y x1 (pulgadas)
const curve = (c, x0, x1, yc, amp, f, n = 140) => {
  let d = "";
  for (let i = 0; i <= n; i++) { const x = x0 + ((x1 - x0) * i) / n; d += (i ? "L" : "M") + P(c, x, yc - amp * f(x)); }
  return d;
};
const path_ = (d, color, w = 4, o = "") => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${o}/>`;
const dot = (c, x, y, r, color, o = "") => `<circle cx="${c.X(x).toFixed(1)}" cy="${c.Y(y).toFixed(1)}" r="${c.S(r).toFixed(1)}" fill="${color}" ${o}/>`;
const seg = (c, x1, y1, x2, y2, color, w = 3, o = "") => `<line x1="${c.X(x1).toFixed(1)}" y1="${c.Y(y1).toFixed(1)}" x2="${c.X(x2).toFixed(1)}" y2="${c.Y(y2).toFixed(1)}" stroke="${color}" stroke-width="${w}" stroke-linecap="round" ${o}/>`;
const box_ = (c, x, y, w, h, r, color, o = "") => `<rect x="${c.X(x).toFixed(1)}" y="${c.Y(y).toFixed(1)}" width="${c.S(w).toFixed(1)}" height="${c.S(h).toFixed(1)}" rx="${c.S(r).toFixed(1)}" fill="${color}" ${o}/>`;
const tx = (c, x, y, s, size, color, o = "") => `<text x="${c.X(x).toFixed(1)}" y="${c.Y(y).toFixed(1)}"${o.includes("font-family") ? "" : " font-family=\"Google Sans\""} font-size="${size * 2}" fill="${color}" ${o}>${s}</text>`;
const cookieD = (c, cx, cy, R, n, a, rot = 0) => {
  let d = "";
  for (let i = 0; i <= 360; i++) {
    const th = (i / 360) * TAU, r = R * (1 - a + a * (Math.cos(n * (th + rot)) + 1) / 2);
    d += (i ? "L" : "M") + P(c, cx + r * Math.cos(th), cy + r * Math.sin(th));
  }
  return d + "Z";
};
// Dirección en pantalla para un ángulo de la convención (0° izq, 90° frente = arriba, 180° der, 270° atrás)
const dirS = (deg) => [-Math.cos((deg * Math.PI) / 180), -Math.sin((deg * Math.PI) / 180)];
const smooth = (u) => u * u * (3 - 2 * u);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Mic: círculo con número; resaltado h ∈ [0,1]
const micG = (c, x, y, r, n, h = 0) =>
  (h > 0 ? dot(c, x, y, r * (1.25 + 0.35 * h), K("opc"), `opacity="${(0.55 * h).toFixed(2)}"`) : "")
  + dot(c, x, y, r, K("primary")) + tx(c, x, y + r * 0.36, n, r * 72 * 0.85, K("onPrimary"), 'text-anchor="middle" font-family="Google Sans Code" font-weight="700"');

// Frentes de onda plana que cruzan un cuadrado de micrófonos; los micrófonos se encienden al pasar el frente.
function planeWave(c, cx, cy, half, srcDeg, t, { reach = 2.6, clip = "", fronts = 3, labels = true } = {}) {
  const [ux, uy] = dirS(srcDeg), vx = -ux, vy = -uy, px = -vy, py = vx;
  const mics = [[cx - half, cy - half, "1"], [cx + half, cy - half, "2"], [cx - half, cy + half, "3"], [cx + half, cy + half, "4"]];
  let s = "", hits = [0, 0, 0, 0];
  for (let k = 0; k < fronts; k++) {
    const sk = -reach + fr(t + k / fronts) * 2 * reach;
    const op = clamp(1 - Math.abs(sk) / reach, 0, 1);
    const ax = cx + vx * sk, ay = cy + vy * sk;
    s += ST(seg(c, ax - px * reach * 1.3, ay - py * reach * 1.3, ax + px * reach * 1.3, ay + py * reach * 1.3, K("opc"), 6, `opacity="${(0.85 * op).toFixed(2)}" ${clip}`));
    mics.forEach(([mx, my], i) => { const d = (mx - cx) * vx + (my - cy) * vy - sk; hits[i] = Math.max(hits[i], clamp(1 - Math.abs(d) / 0.18, 0, 1)); });
  }
  s += path_(`M${P(c, cx - half, cy - half)}L${P(c, cx + half, cy - half)}L${P(c, cx + half, cy + half)}L${P(c, cx - half, cy + half)}Z`, K("opc"), 3, 'stroke-dasharray="10 8" opacity="0.7"');
  mics.forEach(([mx, my, n], i) => (s += micG(c, mx, my, 0.3, labels ? n : "", 0)));
  return s;
}
// Frentes de onda que se desplazan (CSS) y anillos que se encienden al pasar por cada micrófono
function waveMotion(c, cx, cy, half, srcDeg, { reach, T = 4, n = 3, clipId, L, rMic = 0.3 }) {
  const [ux, uy] = dirS(srcDeg), vx = -ux, vy = -uy, px = -vy, py = vx;
  let s = `<g clip-path="url(#${clipId})">`;
  for (let k = 0; k < n; k++) {
    const ax = cx - vx * reach, ay = cy - vy * reach;
    s += MV("travel", `--d:${T}s;--dl:${(-k * T / n).toFixed(3)}s;--tx:${PX_(c.S(vx * 2 * reach))};--ty:${PX_(c.S(vy * 2 * reach))};${HID}`,
      seg(c, ax - px * L, ay - py * L, ax + px * L, ay + py * L, K("opc"), 6));
  }
  s += "</g>";
  const per = T / n;
  [[cx - half, cy - half], [cx + half, cy - half], [cx - half, cy + half], [cx + half, cy + half]].forEach(([mx, my]) => {
    const frac = ((mx - cx) * vx + (my - cy) * vy + reach) / (2 * reach);
    s += MV("flash", `--d:${per.toFixed(4)}s;--dl:${((frac * T) % per).toFixed(3)}s;${HID}`, dot(c, mx, my, rMic * 1.6, K("opc"), 'opacity="0.55"'));
  });
  return s;
}

// ======================= Gráficas con datos =======================
const hex2 = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
const ramp = (stops) => (v) => {
  v = clamp(v, 0, 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(v)), f = v - i, a = hex2(stops[i]), b = hex2(stops[i + 1]);
  return "#" + a.map((x, k) => Math.round(x + (b[k] - x) * f).toString(16).padStart(2, "0")).join("");
};
const rampMel = ramp([C.surface, "1A2A44", C.pc, "4F79B8", C.primary, C.opc]);
const rampVoto = ramp([C.scn, C.schh, C.pc, C.primary, C.opc]);      // −1 … 1
// Mapa de calor: M[fila][col], fila 0 abajo
function heat(c, x, y, w, h, M, color, { flip = true } = {}) {
  const R = M.length, Cn = M[0].length, cw = w / Cn, rh = h / R;
  let s = "";
  M.forEach((row, i) => row.forEach((v, j) => {
    const yy = flip ? y + h - (i + 1) * rh : y + i * rh;
    s += `<rect x="${c.X(x + j * cw).toFixed(1)}" y="${c.Y(yy).toFixed(1)}" width="${(c.S(cw) + 0.6).toFixed(1)}" height="${(c.S(rh) + 0.6).toFixed(1)}" fill="${color(v)}"/>`;
  }));
  return s;
}
const T_ = (M) => M[0].map((_, j) => M.map((r) => r[j]));      // trasponer
// Polar en dB (−30…0) con anillos
function polarDb(c, cx, cy, R, vals, stepDeg, col) {
  let s = "";
  for (const db of [0, -10, -20]) s += `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R * (1 + db / 30))}" fill="none" stroke="${K("ov")}" stroke-width="${db === 0 ? 2.5 : 1.5}" ${db ? 'stroke-dasharray="5 6"' : ""}/>`;
  const [ax, ay] = dirS(60), [bx, by] = dirS(120);
  s += `<path d="M${P(c, cx, cy)}L${P(c, cx + ax * R, cy + ay * R)}A${c.S(R)},${c.S(R)} 0 0 1 ${P(c, cx + bx * R, cy + by * R)}Z" fill="${K("pc")}" opacity="0.5"/>`;
  let d = "";
  vals.forEach((v, i) => { const [x, y] = dirS(i * stepDeg), r = R * (1 + Math.max(-30, v) / 30); d += (i ? "L" : "M") + P(c, cx + x * r, cy + y * r); });
  return s + `<path d="${d}Z" fill="${col}" fill-opacity="0.18" stroke="${col}" stroke-width="4" stroke-linejoin="round"/>`;
}

// =============================== 1. Portada ===============================
slide(`Esta presentación explica, desde cero, qué le pasa al sonido desde que entra a los cuatro micrófonos hasta que sale una sola señal limpia hacia el autoencoder.

La cadena tiene cinco pasos que corren en el Cortex-M7 cada 32 milisegundos: captura, DOA (de dónde viene el sonido), beamforming (sumar los micrófonos apuntando al motor), máscara por dirección con compuerta (quitar lo que viene de otro lado) y diezmado (bajar de 48 a 16 kHz).

Cada término técnico se define la primera vez que aparece, y al final hay un glosario. En la animación, los frentes de onda de un sonido cruzan el arreglo: cada micrófono se enciende cuando el frente lo alcanza, y no todos a la vez. De esa diferencia de tiempos sale todo lo demás.`);

img(7.85, 0.75, 5.1, 5.1, "cookie12_pc.png", { anim: 2, fx: { k: "spin", dur: 96 } });
svgI("portada", 7.85, 0.75, 5.1, 5.1, (c) => {
  const cx = 10.4, cy = 3.3;
  return `<clipPath id="cpPortada"><circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(2.4)}"/></clipPath>`
    + waveMotion(c, cx, cy, 1.0, 60, { reach: 2.5, clipId: "cpPortada", L: 3.3 })
    + planeWave(c, cx, cy, 1.0, 60, 0.3, { reach: 2.5, clip: 'clip-path="url(#cpPortada)"' });
}, { anim: 2 });
kicker(0.7, 1.25, "RAY-MOD · procesamiento de audio en el Cortex-M7", C.primary, { anim: 1 });
txt(0.7, 1.6, 7.0, 0.85, "La cadena de audio,", { font: F.h, size: 42, bold: true, anim: 1 });
txt(0.62, 2.35, 7.2, 1.6, "paso a paso", { font: F.h, size: 88, bold: true, color: C.primary, anim: 1 });
txt(0.7, 4.1, 6.5, 1.3, "De cuatro micrófonos a una sola señal que solo trae lo que viene del motor: DOA, beamforming, máscara por dirección, compuerta y diezmado.",
  { size: 19, color: C.onv, ls: 1.1, anim: 2 });
{
  let x = 0.7;
  for (const [t, w, fill, col] of [["4 × INMP441", 2.0, C.sc, C.osc], ["48 kHz → 16 kHz", 2.3, C.pc, C.opc], ["bloques de 32 ms", 2.3, C.schh, C.on]]) {
    pill(x, 5.85, w, 0.56, fill, { anim: 3 });
    label(x, 5.85, w, 0.56, t, { size: 15, bold: true, color: col, anim: 3 });
    x += w + 0.18;
  }
}

// =============================== 2. Panorama ===============================
slide(`El arreglo son cuatro micrófonos INMP441 en las esquinas de un cuadrado de 102 milímetros entre centros, que es la distancia que tienen en la PCB. El 1 está adelante a la izquierda, el 2 adelante a la derecha, el 3 atrás a la izquierda y el 4 atrás a la derecha.

Los ángulos se miden vistos desde arriba y en sentido horario: 0° es la izquierda, 90° el frente, 180° la derecha y 270° atrás. El punto que gira en la animación recorre esa convención.

El INMP441 es un micrófono MEMS digital: no entrega un voltaje, sino directamente números, por un bus llamado I2S. El microcontrolador junta 1536 muestras de cada micrófono, que a 48 000 muestras por segundo son 32 milisegundos. A eso le llamamos un bloque, y todo el procesamiento corre una vez por bloque: unas 31 veces por segundo.`);
header("Panorama", "Cuatro micrófonos, un cuadrado");
svgI("convencion", 1.45, 2.45, 3.7, 3.7, (c) => {
  const cx = 3.3, cy = 4.3, R = 1.75;
  const [a0x, a0y] = dirS(12), [a1x, a1y] = dirS(70);
  let s = `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R)}" fill="none" stroke="${K("ov")}" stroke-width="4" stroke-dasharray="12 10"/>`;
  s += `<path d="M${P(c, cx + a0x * (R + 0.18), cy + a0y * (R + 0.18))}A${c.S(R + 0.18)},${c.S(R + 0.18)} 0 0 1 ${P(c, cx + a1x * (R + 0.18), cy + a1y * (R + 0.18))}" fill="none" stroke="${K("primary")}" stroke-width="5" stroke-linecap="round" opacity="0.8"/>`;
  const [hx, hy] = [cx + a1x * (R + 0.18), cy + a1y * (R + 0.18)];
  s += path_(`M${P(c, hx - 0.16, hy - 0.02)}L${P(c, hx, hy)}L${P(c, hx - 0.06, hy + 0.15)}`, K("primary"), 5);
  s += ST(dot(c, cx - R, cy, 0.13, K("primary")));
  return s + MV("spin", `--d:8s;${ORG(c, cx, cy)}${HID}`, dot(c, cx - R, cy, 0.13, K("primary")));
}, { anim: 2 });
{
  const cx = 3.3, cy = 4.3, h = 1.1, d = 0.62;
  line(cx - h, cy - h, cx + h, cy - h, C.outline, 2, { anim: 2 });
  line(cx + h, cy - h, cx + h, cy + h, C.outline, 2, { anim: 2 });
  line(cx + h, cy + h, cx - h, cy + h, C.outline, 2, { anim: 2 });
  line(cx - h, cy + h, cx - h, cy - h, C.outline, 2, { anim: 2 });
  for (const [x, y, n] of [[cx - h, cy - h, "1"], [cx + h, cy - h, "2"], [cx - h, cy + h, "3"], [cx + h, cy + h, "4"]]) {
    ell(x - d / 2, y - d / 2, d, d, C.primary, { anim: 3 });
    label(x - d / 2, y - d / 2, d, d, n, { font: F.m, size: 20, bold: true, color: C.onPrimary, anim: 3 });
  }
  label(cx - 1.0, cy - h + 0.12, 2.0, 0.3, "102 mm", { font: F.m, size: 13, color: C.onv, anim: 3 });
  label(cx - 0.9, 1.9, 1.8, 0.5, [{ t: "90°", bold: true, size: 18, br: true }, { t: "frente", size: 12, color: C.onv }], { anim: 3 });
  label(cx - 0.9, 6.15, 1.8, 0.5, [{ t: "270°", bold: true, size: 18, br: true }, { t: "atrás", size: 12, color: C.onv }], { anim: 3 });
  label(0.55, cy - 0.3, 0.9, 0.6, [{ t: "0°", bold: true, size: 18, br: true }, { t: "izq.", size: 12, color: C.onv }], { anim: 3 });
  label(5.15, cy - 0.3, 0.9, 0.6, [{ t: "180°", bold: true, size: 18, br: true }, { t: "der.", size: 12, color: C.onv }], { anim: 3 });
}
rect(6.35, 1.85, 6.35, 1.45, C.sch, { r: 0.4, anim: 4 });
txt(6.7, 2.0, 5.7, 0.4, "INMP441", { size: 18, bold: true, anim: 4 });
txt(6.7, 2.42, 5.7, 0.8, "Micrófono MEMS digital: entrega cada muestra ya convertida en un número de 24 bits, por I2S.", { size: 14, color: C.onv, ls: 1.05, anim: 4 });
rect(6.35, 3.45, 6.35, 1.6, C.pc, { r: 0.4, anim: 5 });
txt(6.7, 3.55, 2.4, 0.9, "1536", { font: F.m, size: 44, bold: true, color: C.primary, anim: 5 });
txt(9.2, 3.62, 3.3, 1.3, "muestras por micrófono a 48 kHz = 32 ms: un bloque. Todo corre una vez por bloque.", { size: 14, color: C.opc, ls: 1.05, anim: 5 });
rect(6.35, 5.2, 6.35, 1.5, C.sch, { r: 0.4, anim: 6 });
txt(6.7, 5.33, 5.7, 0.4, "Ángulos", { size: 18, bold: true, anim: 6 });
txt(6.7, 5.75, 5.7, 0.85, "Vista desde arriba, en sentido horario: 0° izquierda, 90° frente, 180° derecha, 270° atrás.", { size: 14, color: C.onv, ls: 1.05, anim: 6 });
footer();

// =========================== 3. La cadena completa ===========================
slide(`Este es el mapa de toda la cadena. Cada 32 ms entra un bloque de 1536 muestras de cada uno de los cuatro micrófonos y sale un bloque de 512 muestras de una sola señal a 16 kHz, que es lo que escucha el autoencoder.

1. Captura: el periférico SAI recibe los cuatro micrófonos por I2S y el DMA los copia a la memoria.
2. DOA (dirección de llegada): con SRP-PHAT calcula de qué ángulo viene el sonido dominante y qué tan seguro está.
3. Beamforming: suma los cuatro micrófonos alineados hacia el enfoque, es decir, hacia el motor. Sale una sola señal, el haz.
4. Máscara por dirección y compuerta: parte el haz en bandas de frecuencia y apaga las que vienen de fuera del arco de interés. La compuerta usa el resultado del DOA.
5. Diezmado: baja de 48 a 16 kHz para que el autoencoder trabaje con menos datos.

El punto que recorre el riel de abajo es un bloque avanzando por la cadena: azul mientras está a 48 kHz y morado al final, a 16 kHz.`);
header("La cadena", "Del micrófono al autoencoder");
{
  const steps = [
    ["1", "Captura", "SAI + DMA", "4 × 1536 muestras"],
    ["2", "DOA", "SRP-PHAT", "ángulo y confianza"],
    ["3", "Beamforming", "delay-and-sum", "una señal: el haz"],
    ["4", "Máscara + compuerta", "por dirección", "el haz sin lo de fuera del arco"],
    ["5", "Diezmado ×3", "FIR antialias", "512 muestras a 16 kHz"],
  ];
  steps.forEach(([n, t, s, o], i) => {
    const x = 0.6 + i * 2.45, a = 2 + i, last = i === 4;
    rect(x, 2.0, 2.3, 3.25, last ? C.tc : i === 3 ? C.pc : C.sch, { r: 0.45, anim: a });
    ell(x + 0.25, 2.25, 0.62, 0.62, last ? C.tertiary : C.primary, { anim: a });
    label(x + 0.25, 2.25, 0.62, 0.62, n, { font: F.m, size: 20, bold: true, color: last ? C.onTertiary : C.onPrimary, anim: a });
    txt(x + 0.25, 3.05, 1.9, 0.75, t, { size: 18, bold: true, color: last ? C.otc : C.on, ls: 1.0, anim: a });
    txt(x + 0.25, 3.85, 1.9, 0.35, s, { size: 13, color: last ? C.otc : C.onv, anim: a });
    txt(x + 0.25, 4.3, 1.9, 0.8, [{ t: "sale: ", bold: true }, { t: o }], { size: 13, color: last ? C.otc : C.on, ls: 1.05, anim: a });
  });
}
svgI("riel", 0.6, 5.55, 12.1, 0.62, (c) =>
  box_(c, 0.6, 5.62, 12.1, 0.48, 0.24, K("pc")) + box_(c, 10.4, 5.62, 2.3, 0.48, 0.24, K("tc"))
  + ST(dot(c, 5.4, 5.86, 0.16, K("opc")))
  + MV("travel", `--d:8s;--tx:${PX_(c.S(11.6))};--ty:0px;${HID}`, dot(c, 0.85, 5.86, 0.16, K("opc"))), { anim: 7 });
txt(0.85, 5.62, 4, 0.48, [{ t: "48", font: F.m, bold: true }, { t: " kHz · 4 canales" }], { size: 13, color: C.opc, valign: "middle", anim: 7 });
txt(10.55, 5.62, 2.0, 0.48, [{ t: "16", font: F.m, bold: true }, { t: " kHz · 1 canal" }], { size: 13, color: C.otc, valign: "middle", anim: 7 });
txt(0.6, 6.32, 12, 0.35, "El DOA no modifica el audio: su resultado lo usa la compuerta del paso 4 y la bandera de interferencia.", { size: 13, color: C.onv, anim: 8 });
footer();

// =========================== 4. Muestra y frecuencia de muestreo ===========================
slide(`Primero, qué es una muestra. El sonido es una onda de presión que cambia continuamente. El micrófono no la guarda entera: la mide muchas veces por segundo y entrega un número cada vez. Cada uno de esos números es una muestra.

La frecuencia de muestreo dice cuántas muestras por segundo se toman. Aquí son 48 kHz: 48 000 muestras por segundo, una cada 20.8 microsegundos. En la animación, la línea vertical es el reloj de muestreo avanzando: a su izquierda ya quedaron los puntos medidos.

Hay un límite que conviene tener desde ahora, el de Nyquist: con una frecuencia de muestreo dada solo se pueden representar frecuencias hasta la mitad. A 48 kHz, hasta 24 kHz. A 16 kHz, que es a donde bajaremos al final, solo hasta 8 kHz. Lo que esté por encima no desaparece: se disfraza de otra frecuencia más baja. Eso se llama aliasing y lo veremos en el diezmado.`);
header("Conceptos base", "Muestra y frecuencia de muestreo");
rect(0.6, 1.85, 7.5, 4.85, C.sch, { r: 0.45, anim: 2 });
svgI("muestreo", 0.8, 2.1, 7.1, 4.35, (c) => {
  const x0 = 1.0, x1 = 7.7, yc = 4.1, A = 1.45, f = (x) => 0.75 * Math.sin(1.35 * x) + 0.35 * Math.sin(3.1 * x + 1);
  let s = seg(c, x0, yc, x1, yc, K("ov"), 2) + path_(curve(c, x0, x1, yc, A, f), K("onv"), 3, 'opacity="0.55"');
  for (let x = x0; x <= x1 + 1e-6; x += 0.28) {
    const y = yc - A * f(x);
    s += MV("flash", `--d:4s;--dl:${(4 * (x - x0) / (x1 - x0)).toFixed(2)}s;${HID}`, dot(c, x, y, 0.17, K("opc"), 'opacity="0.55"'));
    s += seg(c, x, yc, x, y, K("primary"), 3) + dot(c, x, y, 0.07, K("primary"));
  }
  return s + MV("slide", `--d:4s;--tx:${PX_(c.S(x1 - x0))};--ty:0px;${HID}`, seg(c, x0, 2.25, x0, 5.95, K("tertiary"), 3, 'stroke-dasharray="8 7"'));
}, { anim: 2 });
txt(1.0, 6.05, 6.9, 0.4, "presión del aire (gris) · muestras tomadas (azul)", { size: 12, color: C.onv, anim: 3 });
txt(8.45, 1.9, 4.25, 0.4, "Muestra", { size: 20, bold: true, anim: 3 });
txt(8.45, 2.32, 4.25, 1.0, "El valor de la presión medido en un instante; el micrófono lo entrega como un número.", { size: 14, color: C.onv, ls: 1.05, anim: 3 });
txt(8.45, 3.35, 4.25, 0.4, "Frecuencia de muestreo", { size: 20, bold: true, anim: 4 });
txt(8.45, 3.77, 4.25, 0.7, "Cuántas muestras por segundo: 48 kHz = 48 000.", { size: 14, color: C.onv, ls: 1.05, anim: 4 });
txt(8.45, 4.4, 4.25, 0.75, [{ t: "20.8", font: F.m, bold: true }, { t: " µs", bold: true }], { size: 34, color: C.primary, anim: 4 });
txt(8.45, 5.08, 4.25, 0.35, "entre una muestra y la siguiente", { size: 13, color: C.onv, anim: 4 });
rect(8.45, 5.55, 4.25, 1.15, C.tc, { r: 0.35, anim: 5 });
txt(8.7, 5.62, 3.8, 1.0, [{ t: "Nyquist: ", bold: true }, { t: "solo cabe hasta la mitad de la frecuencia de muestreo: 24 kHz a 48 kHz, 8 kHz a 16 kHz." }], { size: 13, color: C.otc, valign: "middle", ls: 1.05, anim: 5 });
footer();

// =========================== 5. I2S, SAI y DMA ===========================
slide(`Ahora, cómo llegan esas muestras al microcontrolador.

I2S es un protocolo para audio digital. Usa tres señales: un reloj de bits (SCK, aquí a 3.072 MHz, que es 64 veces 48 kHz), un reloj de palabra (WS, a 48 kHz, que indica si toca el canal izquierdo o el derecho) y una línea de datos. En cada línea de datos van dos micrófonos: uno configurado como izquierdo y otro como derecho. Por eso hay dos líneas: SD A lleva al 1 y al 2, y SD B al 3 y al 4.

SAI es el periférico del STM32 que habla I2S. Tiene dos bloques: el A es el maestro y genera los relojes, y el B trabaja síncrono con él, usando exactamente los mismos relojes. Esto es crítico: como todo lo que sigue se basa en diferencias de tiempo de fracciones de milisegundo entre micrófonos, los cuatro deben medirse en el mismo instante. Con un reloj compartido no hay desfase entre canales.

DMA es un controlador que copia datos del periférico a la memoria sin usar el procesador. Trabaja en doble buffer: mientras llena una mitad, el M7 procesa la otra. Cada vez que una mitad se llena, hay un bloque nuevo de 32 ms listo.`);
header("Conceptos base", "Cómo llegan: I2S, SAI y DMA");
svgI("i2s", 2.05, 1.85, 10.65, 3.35, (c) => {
  let s = `<clipPath id="cpSck"><rect x="${c.X(2.15)}" y="${c.Y(1.9)}" width="${c.S(2.55)}" height="${c.S(0.4)}"/></clipPath>`;
  s += `<clipPath id="cpSd"><rect x="${c.X(2.15)}" y="${c.Y(2.5)}" width="${c.S(2.55)}" height="${c.S(2.2)}"/></clipPath>`;
  s += `<clipPath id="cpDma"><rect x="${c.X(7.0)}" y="${c.Y(3.4)}" width="${c.S(1.3)}" height="${c.S(0.4)}"/></clipPath>`;
  // reloj SCK: onda cuadrada que corre (se desplaza un periodo por ciclo)
  let d = "";
  for (let i = 0; i <= 70; i++) { const x = 2.15 - 0.16 + i * 0.04, v = Math.floor(i / 2) % 2; d += (i ? "L" : "M") + P(c, x, 2.05 + (v ? 0 : 0.14)); }
  s += `<g clip-path="url(#cpSck)">` + MV("slide", `--d:1s;--tx:${PX_(c.S(0.16))};--ty:0px;`, path_(d, K("tertiary"), 3)) + "</g>";
  s += tx(c, 2.15, 2.42, "SCK y WS (los mismos para los 4)", 11, K("tertiary"));
  for (const [y, lbl] of [[2.95, "SD A"], [4.3, "SD B"]]) {
    s += seg(c, 2.15, y, 4.7, y, K("ov"), 5);
    let bits = "";
    for (let k = -1; k < 7; k++) { const x = 2.2 + k * 0.42; bits += box_(c, x - 0.05, y - 0.09, 0.1, 0.18, 0.03, K("primary"), `opacity="${k % 2 ? 1 : 0.55}"`); }
    s += `<g clip-path="url(#cpSd)">` + MV("slide", `--d:1s;--tx:${PX_(c.S(0.84))};--ty:0px;`, bits) + "</g>";
    s += tx(c, 3.15, y - 0.17, lbl, 12, K("onv"), 'font-weight="700"');
  }
  s += seg(c, 7.0, 3.6, 8.3, 3.6, K("ov"), 5);
  let dm = "";
  for (let k = -1; k < 4; k++) dm += dot(c, 7.05 + k * 0.4, 3.6, 0.07, K("opc"));
  s += `<g clip-path="url(#cpDma)">` + MV("slide", `--d:1s;--tx:${PX_(c.S(0.4))};--ty:0px;`, dm) + "</g>";
  for (let h = 0; h < 2; h++) {
    const y = 2.55 + h * 1.25;
    s += box_(c, 8.6, y, 3.95, 0.9, 0.2, K("sch"));
    s += ST(h === 0 ? box_(c, 8.6, y, 3.95, 0.9, 0.2, K("pc")) : "");
    s += MV("fill", `--d:2s;--dl:${h}s;${HID}`, box_(c, 8.6, y, 3.95, 0.9, 0.2, K("pc")));
    s += tx(c, 8.8, y + 0.36, `mitad ${h + 1}`, 12, K("on"), 'font-weight="700"');
    s += tx(c, 8.8, y + 0.68, "1536 muestras × 4 · se llenan por turnos", 11, K("onv"));
  }
  return s;
}, { anim: 3 });
{
  const mics = [["1", "izq.", 2.65], ["2", "der.", 3.25], ["3", "izq.", 4.0], ["4", "der.", 4.6]];
  for (const [n, s, y] of mics) {
    pill(0.6, y - 0.24, 1.45, 0.48, C.sch, { anim: 2 });
    ell(0.66, y - 0.19, 0.38, 0.38, C.primary, { anim: 2 });
    label(0.66, y - 0.19, 0.38, 0.38, n, { font: F.m, size: 14, bold: true, color: C.onPrimary, anim: 2 });
    txt(1.12, y - 0.24, 0.9, 0.48, s, { size: 13, color: C.onv, valign: "middle", anim: 2 });
  }
  rect(4.75, 2.0, 2.2, 3.05, C.pc, { r: 0.4, anim: 4 });
  txt(4.95, 2.12, 1.9, 0.45, "SAI1", { size: 22, bold: true, color: C.opc, anim: 4 });
  pill(4.95, 2.7, 1.8, 0.5, C.primary, { anim: 4 });
  label(4.95, 2.7, 1.8, 0.5, "A · maestro", { size: 13, bold: true, color: C.onPrimary, anim: 4 });
  pill(4.95, 4.05, 1.8, 0.5, C.sc, { anim: 4 });
  label(4.95, 4.05, 1.8, 0.5, "B · síncrono", { size: 13, bold: true, color: C.osc, anim: 4 });
  txt(4.95, 3.3, 1.8, 0.6, "mismo reloj", { size: 12, color: C.opc, align: "center", valign: "middle", anim: 4 });
  txt(7.05, 3.15, 1.4, 0.35, "DMA", { size: 15, bold: true, align: "center", anim: 5 });
}
const defs5 = [
  ["I2S", "protocolo de audio digital: reloj de bits (SCK, 3.072 MHz), reloj de palabra (WS, 48 kHz: izquierdo o derecho) y una línea de datos."],
  ["SAI", "el periférico que habla I2S. El bloque B usa los relojes del A: los 4 micrófonos se miden en el mismo instante."],
  ["DMA", "copia las muestras a la memoria sin usar el procesador, en doble buffer: mientras llena una mitad, el M7 procesa la otra."],
];
defs5.forEach(([t, d], i) => {
  const x = 0.6 + i * 4.1;
  rect(x, 5.35, 3.9, 1.4, C.sch, { r: 0.35, anim: 6 + i });
  txt(x + 0.25, 5.42, 3.45, 1.28, [{ t: t + ": ", bold: true, color: C.primary }, { t: d }], { size: 13, color: C.on, valign: "middle", ls: 1.05, anim: 6 + i });
});
footer();

// =========================== 6. Frecuencia, longitud de onda, fase ===========================
slide(`La frecuencia es cuántas veces por segundo se repite la onda, en hertz. La longitud de onda, lambda, es cuánto mide un ciclo en el aire: lambda es igual a la velocidad del sonido entre la frecuencia, con c = 343 metros por segundo.

La animación está a escala: la barra morada mide lo mismo que el lado del arreglo, 102 mm. Un sonido de 500 Hz tiene una longitud de onda de unos 69 cm: es mucho más grande que el arreglo, así que los cuatro micrófonos ven casi el mismo punto de la onda. Uno de 3 kHz mide unos 11 cm, parecido al arreglo: ahí cada micrófono ve un punto muy distinto del ciclo. Esta comparación entre el tamaño del arreglo y la longitud de onda explica casi todos los límites que veremos.

La fase es en qué punto del ciclo va la onda, medida en grados o radianes: 360 grados es un ciclo completo. Abajo hay dos copias del mismo tono, una retrasada respecto a la otra: el retraso se ve como un desfase. Un retardo tau equivale a un giro de fase de 2·pi·f·tau: el mismo retardo es poca fase en graves y mucha fase en agudos. La máscara por dirección mide justamente esa fase.`);
header("Conceptos base", "Frecuencia, longitud de onda y fase");
rect(0.6, 1.85, 7.6, 3.25, C.sch, { r: 0.45, anim: 2 });
svgI("lambda", 0.75, 2.0, 7.3, 2.95, (c) => {
  const x0 = 1.0, scale = 6.6 / 0.70, xm = (m) => x0 + m * scale, x1 = xm(0.70);
  let s = `<clipPath id="cpLam"><rect x="${c.X(x0)}" y="${c.Y(2.2)}" width="${c.S(x1 - x0)}" height="${c.S(2.3)}"/></clipPath><g clip-path="url(#cpLam)">`;
  for (const [yc, f, col, T] of [[2.75, 500, "primary", 4], [4.1, 3000, "tertiary", 4 / 6]]) {
    const lam = (343 / f) * scale;
    s += MV("slide", `--d:${T.toFixed(4)}s;--tx:${PX_(c.S(lam))};--ty:0px;`, path_(curve(c, x0 - lam, x1, yc, 0.32, (x) => Math.sin(TAU * (x - x0) / lam), 400), K(col), 4));
  }
  s += "</g>" + box_(c, x0, 4.62, 0.102 * scale, 0.14, 0.07, K("tertiary"));
  for (let cm = 0; cm <= 70; cm += 10) s += seg(c, xm(cm / 100), 4.82, xm(cm / 100), 4.9, K("ov"), 2);
  return s;
}, { anim: 2 });
txt(1.0, 2.05, 6.0, 0.35, [{ t: "500 Hz", bold: true, color: C.primary }, { t: " · λ ≈ 69 cm" }], { size: 13, color: C.onv, anim: 3 });
txt(1.0, 3.4, 6.0, 0.35, [{ t: "3 kHz", bold: true, color: C.tertiary }, { t: " · λ ≈ 11 cm" }], { size: 13, color: C.onv, anim: 3 });
txt(2.15, 4.5, 3.5, 0.35, "← 102 mm: el lado del arreglo", { size: 12, color: C.onv, anim: 3 });
rect(0.6, 5.25, 7.6, 1.5, C.sch, { r: 0.45, anim: 4 });
svgI("fase", 0.75, 5.35, 7.3, 1.3, (c) => {
  const x0 = 2.6, x1 = 7.8, ph = 1.1, per = 1.7;
  let s = `<clipPath id="cpFase"><rect x="${c.X(x0)}" y="${c.Y(5.4)}" width="${c.S(x1 - x0)}" height="${c.S(1.2)}"/></clipPath><g clip-path="url(#cpFase)">`;
  s += MV("slide", `--d:2s;--tx:${PX_(c.S(per))};--ty:0px;`,
    path_(curve(c, x0 - per, x1, 6.0, 0.42, (x) => Math.sin(TAU * (x - x0) / per)), K("primary"), 4)
    + path_(curve(c, x0 - per, x1, 6.0, 0.42, (x) => Math.sin(TAU * (x - x0) / per - ph)), K("tertiary"), 4));
  return s + "</g>" + seg(c, x0 + per / 4, 5.5, x0 + per / 4 + (ph / TAU) * per, 5.5, K("on"), 3);
}, { anim: 4 });
txt(0.9, 5.4, 1.65, 1.2, [{ t: "Fase", bold: true, size: 16, br: true }, { t: "el mismo tono, retrasado: se ve como desfase" }], { size: 12, color: C.onv, ls: 1.05, anim: 4 });
txt(8.5, 1.9, 4.2, 0.4, "Frecuencia (f)", { size: 19, bold: true, anim: 5 });
txt(8.5, 2.3, 4.2, 0.7, "Cuántas veces por segundo se repite la onda, en hertz (Hz).", { size: 14, color: C.onv, ls: 1.05, anim: 5 });
txt(8.5, 3.1, 4.2, 0.4, "Longitud de onda (λ)", { size: 19, bold: true, anim: 6 });
txt(8.5, 3.5, 4.2, 0.4, "Cuánto mide un ciclo en el aire:", { size: 14, color: C.onv, anim: 6 });
txt(8.5, 3.92, 4.2, 0.55, "λ = c / f", { font: F.m, size: 26, bold: true, color: C.primary, anim: 6 });
txt(8.5, 4.48, 4.2, 0.35, "c = 343 m/s", { font: F.m, size: 14, color: C.onv, anim: 6 });
txt(8.5, 5.0, 4.2, 0.4, "Fase", { size: 19, bold: true, anim: 7 });
txt(8.5, 5.4, 4.2, 1.3, "En qué punto del ciclo va la onda (360° = un ciclo). Un retardo τ se ve como un giro de fase de 2π·f·τ.", { size: 14, color: C.onv, ls: 1.05, anim: 7 });
footer();

// =========================== 7. FFT, bins, ventana, STFT ===========================
slide(`Para trabajar por frecuencias se usa la FFT, la transformada rápida de Fourier. Toma un trozo de N muestras y calcula de qué frecuencias está hecho: cuánta energía y qué fase tiene cada una. El resultado se llama espectro. La FFT no da frecuencias continuas sino escalones fijos, los bins o bandas, separados fs / N: 23.4 Hz con N = 2048 a 48 kHz, como en el DOA, y 46.9 Hz con N = 1024, como en la máscara.

Todo el audio de esta diapositiva es real: clips de 16 kHz del haz de la placa, de los que se usarán para entrenar el autoencoder (pc/model/data/normal). Arriba, 16 ms (256 muestras) de un clip de música (${DAT.clips.musica}); abajo, un clip de los motores en modo impresora 3D (${DAT.clips.impresora}).

Arriba, la ventana de Hann. La FFT supone que el trozo se repite sin fin, así que si el trozo empieza y termina en valores distintos, en la unión hay un salto. Ese salto no es parte del sonido, pero la FFT lo ve y reparte energía falsa por todo el espectro: es la fuga espectral. La solución es multiplicar el trozo, muestra por muestra, por la campana de Hann, que vale cero en los bordes y uno en el centro. El producto ya empieza y termina en cero. La línea que recorre los tres paneles marca la misma muestra en los tres. A la derecha, el espectro del mismo trozo sin ventana, morado, y con ventana, azul: con la ventana los picos de las notas quedan angostos y entre ellos el piso baja varios decibeles; sin ventana la fuga rellena los huecos.

Abajo, la STFT, transformada de Fourier de tiempo corto: la campana de 1024 muestras (64 ms) se desliza 512 muestras cada vez, la mitad, y cada posición da una FFT, que se dibuja como una columna: el color es el nivel de cada frecuencia, de 50 Hz a 4 kHz en escala mel. Columna tras columna se arma el espectrograma, que es el espectro a lo largo del tiempo. Se ven los patrones que se repiten del modo impresora.`);
header("Conceptos base", "Del tiempo a la frecuencia: FFT y STFT");
const defs7 = [
  ["FFT", "de qué frecuencias está hecho un trozo de N muestras: su espectro."],
  ["Bin (banda)", "cada frecuencia de la FFT, separadas fs / N: 23.4 Hz (N = 2048, DOA), 46.9 Hz (N = 1024, máscara)."],
  ["Ventana de Hann", "campana que lleva los bordes del trozo a cero: sin saltos falsos, sin fuga espectral."],
  ["STFT", "FFT de trozos traslapados, uno tras otro: el espectrograma."],
];
defs7.forEach(([t, d], i) => {
  rect(0.6, 1.85 + i * 1.23, 3.55, 1.1, C.sch, { r: 0.35, anim: 2 + i });
  txt(0.8, 1.88 + i * 1.23, 3.2, 1.04, [{ t: t + ": ", bold: true, color: C.primary }, { t: d }], { size: 12, color: C.on, valign: "middle", ls: 1.03, anim: 2 + i });
});
rect(4.35, 1.85, 8.35, 2.4, C.sch, { r: 0.4, anim: 3 });
svgI("hann", 4.4, 1.9, 8.25, 2.3, (c) => {
  const H = DAT.hann, N = H.trozo.length, w = 1.75, yc = 3.05, A = 0.6, xs = [4.55, 6.6, 8.65];
  const hann = (i) => 0.5 - 0.5 * Math.cos(TAU * i / N);
  const plot = (x0, f, col, wd = 2) => { let d = ""; for (let i = 0; i < N; i++) d += (i ? "L" : "M") + P(c, x0 + (w * i) / (N - 1), yc - A * f(i)); return path_(d, col, wd); };
  let s = "";
  xs.forEach((x0) => (s += seg(c, x0, yc, x0 + w, yc, K("ov"), 1.5)));
  s += plot(xs[0], (i) => H.trozo[i], K("onv"));
  s += plot(xs[1], (i) => 2 * hann(i) - 1, K("tertiary"), 3);   // campana de 0 a 1 dibujada a todo lo alto
  s += tx(c, xs[1] - 0.12, yc + A + 0.05, "0", 10, K("onv"), 'font-family="Google Sans Code"') + tx(c, xs[1] - 0.12, yc - A + 0.08, "1", 10, K("onv"), 'font-family="Google Sans Code"');
  s += plot(xs[2], (i) => H.trozo[i] * hann(i), K("primary"));
  // bordes: salto en el original, cero en el producto
  for (const xe of [xs[0], xs[0] + w]) s += dot(c, xe, yc - A * H.trozo[xe === xs[0] ? 0 : N - 1], 0.06, K("fail"));
  for (const xe of [xs[2], xs[2] + w]) s += dot(c, xe, yc, 0.06, K("primary"));
  s += tx(c, xs[1] - 0.15, yc + 0.1, "×", 16, K("on"), 'text-anchor="middle" font-weight="700"') + tx(c, xs[2] - 0.15, yc + 0.1, "=", 16, K("on"), 'text-anchor="middle" font-weight="700"');
  // la misma muestra en los tres paneles
  let ln = "";
  xs.forEach((x0) => (ln += seg(c, x0, yc - A - 0.05, x0, yc + A + 0.05, K("on"), 2, 'opacity="0.8"')));
  s += MV("slide", `--d:4s;--tx:${PX_(c.S(w))};--ty:0px;${HID}`, ln);
  // espectro sin / con ventana, 0–4 kHz
  const x0 = 10.75, x1 = 12.5, yT = 2.4, yB = 3.7, Xf = (i, n) => x0 + ((x1 - x0) * i) / (n - 1), Yd = (db) => yT + (-db / 80) * (yB - yT);
  const sp = (v, col, wd) => { let d = ""; v.forEach((db, i) => (d += (i ? "L" : "M") + P(c, Xf(i, v.length), Yd(db)))); return path_(d, col, wd); };
  s += seg(c, x0, yB, x1, yB, K("ov"), 1.5) + sp(H.sin, K("tertiary"), 2) + sp(H.con, K("primary"), 2.2);
  s += tx(c, x0, yB + 0.22, "0", 9, K("onv"), 'font-family="Google Sans Code"') + tx(c, x1, yB + 0.22, "4 kHz", 9, K("onv"), 'font-family="Google Sans Code" text-anchor="end"');
  s += tx(c, x0 - 0.06, yT + 0.05, "0", 9, K("onv"), 'font-family="Google Sans Code" text-anchor="end"') + tx(c, x0 - 0.06, yB, "−80", 9, K("onv"), 'font-family="Google Sans Code" text-anchor="end"');
  return s;
}, { anim: 3 });
const cap7 = (x, w, s, col = C.onv) => txt(x, 1.95, w, 0.3, s, { size: 11, color: col, anim: 3 });
cap7(4.55, 1.9, "trozo real (16 ms)");
cap7(6.6, 1.9, "ventana de Hann");
cap7(8.65, 1.9, "producto");
txt(10.7, 1.95, 1.95, 0.3, [{ t: "sin", color: C.tertiary, bold: true }, { t: " / " }, { t: "con", color: C.primary, bold: true }, { t: " ventana (dB)" }], { size: 11, color: C.onv, anim: 3 });
txt(4.55, 3.82, 1.9, 0.3, [{ t: "● ", color: C.fail }, { t: "bordes ≠ 0: salto" }], { size: 11, color: C.onv, anim: 4 });
txt(8.65, 3.82, 1.9, 0.3, [{ t: "● ", color: C.primary }, { t: "bordes en 0" }], { size: 11, color: C.onv, anim: 4 });
rect(4.35, 4.4, 8.35, 2.35, C.sch, { r: 0.4, anim: 6 });
svgI("stft", 4.4, 4.45, 8.25, 2.25, (c) => {
  const S_ = DAT.stft, NC = S_.spec[0].length, x0 = 5.05, x1 = 12.45, yc = 5.1, A = 0.26, yT = 5.55, yB = 6.6;
  const nS = 1024 + 512 * (NC - 1), hop = ((x1 - x0) * 512) / nS, wW = ((x1 - x0) * 1024) / nS;
  const ev = S_.env, ne = ev.length;
  let d = "";
  for (let i = 0; i < ne; i++) d += (i ? "L" : "M") + P(c, x0 + ((x1 - x0) * i) / (ne - 1), yc - A * ev[i]);
  for (let i = ne - 1; i >= 0; i--) d += "L" + P(c, x0 + ((x1 - x0) * i) / (ne - 1), yc + A * ev[i]);
  let s = `<path d="${d}Z" fill="${K("onv")}" opacity="0.55"/>`;
  // columna k: centrada en el centro de su ventana, ancho = salto
  const cx0 = x0 + hop / 2;
  s += heat(c, cx0, yT, hop * NC, yB - yT, S_.spec, rampMel);
  s += tx(c, x0 - 0.05, yT + 0.12, "4 kHz", 9, K("onv"), 'text-anchor="end"') + tx(c, x0 - 0.05, yB, "50 Hz", 9, K("onv"), 'text-anchor="end"');
  // tapa que se corre una columna por paso: el espectrograma se arma columna por columna
  const step = `--d:8s;--n:${NC};--tx:${PX_(c.S(hop * NC))};--ty:0px;`;
  s += `<clipPath id="cpStft"><rect x="${c.X(cx0).toFixed(1)}" y="${c.Y(yT - 0.02).toFixed(1)}" width="${c.S(hop * NC + 0.03).toFixed(1)}" height="${c.S(yB - yT + 0.04).toFixed(1)}"/></clipPath>`;
  s += `<g clip-path="url(#cpStft)">` + MV("step", step + HID, box_(c, cx0 + hop, yT - 0.02, hop * NC + 0.1, yB - yT + 0.04, 0, K("sch"))) + "</g>";
  // ventana, flecha y marco de la columna que se calcula ahora
  let wnd = box_(c, x0, yc - A - 0.06, wW, 2 * A + 0.12, 0.04, K("primary"), 'opacity="0.16"');
  wnd += path_(curve(c, x0, x0 + wW, yc + A + 0.06, 2 * A + 0.12, (x) => 0.5 - 0.5 * Math.cos(TAU * (x - x0) / wW), 40), K("primary"), 2.5);
  wnd += seg(c, x0 + wW / 2, yc + A + 0.08, x0 + wW / 2, yT - 0.05, K("primary"), 2);
  wnd += box_(c, cx0, yT - 0.02, hop, yB - yT + 0.04, 0.01, "none", `stroke="${K("on")}" stroke-width="2"`);
  s += MV("step", step, wnd);
  return s;
}, { anim: 6 });
txt(4.6, 4.47, 8, 0.3, "STFT de un clip real (impresora 3D): la ventana de 1024 muestras avanza 512 y cada posición da una columna", { size: 11, color: C.onv, anim: 6 });
footer();

// =========================== 7b. Un espectro real ===========================
slide(`Antes de seguir, espectros de verdad. Son dos clips reales de 10 s de los que se usarán para entrenar el autoencoder (pc/model/data/normal): ${DAT.clips.musica}, los motores tocando una canción, y ${DAT.clips.impresora}, los motores en modo impresora 3D. Son el haz que sale de la placa a 16 kHz, así que ya pasaron por toda la cadena: beamforming, máscara, compuerta y diezmado.

Arriba está el espectro promedio de cada clip, de 0 a 8 kHz, en decibeles respecto a su máximo. Cada nota o cada movimiento es una frecuencia de pasos de un motor, y cada paso es un golpe corto que deja armónicos más arriba. La energía casi toda queda en graves: en la música ${DAT.clip_bandas.musica[0]} % entre 0 y 1 kHz, ${DAT.clip_bandas.musica[1]} % entre 1 y 2, ${DAT.clip_bandas.musica[2]} % entre 2 y 4 y ${DAT.clip_bandas.musica[3]} % entre 4 y 8 kHz; en el modo impresora ${DAT.clip_bandas.impresora[0]}, ${DAT.clip_bandas.impresora[1]}, ${DAT.clip_bandas.impresora[2]} y ${DAT.clip_bandas.impresora[3]} %. Arriba de 2 kHz casi no hay energía en estos clips, y arriba de 4 kHz prácticamente nada: lo que importa del motor cae en las bandas donde la máscara decide.

Abajo, el espectrograma log-mel de cada clip completo: el tiempo va hacia la derecha, la frecuencia hacia arriba en escala mel, que se parece a cómo oímos (más detalle en graves que en agudos), y el color es el nivel. Es el mismo tipo de imagen que recibe el autoencoder. En la música se ven las notas cambiando; en el modo impresora, movimientos que se repiten. La línea que avanza solo marca el tiempo.`);
header("Conceptos base", "Un espectro real: los motores");
rect(0.6, 1.85, 12.1, 2.45, C.sch, { r: 0.45, anim: 2 });
const CLIPC = { musica: C.primary, impresora: C.tertiary };
svgI("espectro", 0.7, 1.9, 11.9, 2.35, (c) => {
  const x0 = 1.45, x1 = 12.3, yT = 2.3, yB = 3.5, X = (f) => x0 + (f / 8000) * (x1 - x0), Y = (db) => yT + (-db / 60) * (yB - yT);
  const bands = [[0, 1000, C.pc], [1000, 2000, "324F7E"], [2000, 4000, C.sc], [4000, 8000, C.tc]];
  let s = "";
  bands.forEach(([a, b, col], i) => {
    s += box_(c, X(a), yT, X(b) - X(a), yB - yT, 0.02, "#" + col, 'opacity="0.55"');
    s += `<text x="${c.X((X(a) + X(b)) / 2).toFixed(1)}" y="${c.Y(4.08).toFixed(1)}" font-family="Google Sans" font-size="22" font-weight="700" text-anchor="middle"><tspan fill="${K("primary")}">${DAT.clip_bandas.musica[i].toFixed(1)} %</tspan><tspan fill="${K("onv")}"> · </tspan><tspan fill="${K("tertiary")}">${DAT.clip_bandas.impresora[i].toFixed(1)} %</tspan></text>`;
  });
  for (const k of ["impresora", "musica"]) {
    let d = "";
    DAT.clip_espectro[k].forEach((db, i) => (d += (i ? "L" : "M") + P(c, X((i + 0.5) * 50), Y(db))));
    s += path_(d, "#" + CLIPC[k], 2.6);
  }
  s += seg(c, x0, yB, x1, yB, K("ov"), 2);
  for (const f of [0, 1, 2, 4, 8]) s += tx(c, X(f * 1000) - 0.06, yB + 0.2, String(f), 10, K("onv"), 'font-family="Google Sans Code"');
  for (const db of [0, -30, -60]) s += tx(c, x0 - 0.45, Y(db) + 0.05, String(db), 10, K("onv"), 'font-family="Google Sans Code"');
  return s;
}, { anim: 2 });
txt(0.95, 1.92, 11.5, 0.3, [{ t: "espectro promedio (dB) · kHz · % = energía de cada banda · " }, { t: "música", color: C.primary, bold: true }, { t: " · " }, { t: "impresora 3D", color: C.tertiary, bold: true }], { size: 11, color: C.onv, anim: 3 });
const melClip = (k, x, lbl, g) => {
  rect(x, 4.45, 5.95, 2.3, C.sch, { r: 0.45, anim: g });
  svgI("mel_" + k, x + 0.1, 4.5, 5.75, 2.2, (c) => {
    const M = DAT.clip_logmel[k], x0 = x + 0.75, x1 = x + 5.75, yT = 4.85, yB = 6.6;
    let s = heat(c, x0, yT, x1 - x0, yB - yT, M, rampMel);
    s += tx(c, x0 - 0.06, yT + 0.12, "8 kHz", 9, K("onv"), 'text-anchor="end"') + tx(c, x0 - 0.06, yB, "50 Hz", 9, K("onv"), 'text-anchor="end"');
    s += `<clipPath id="cpMel${k}"><rect x="${c.X(x0)}" y="${c.Y(yT)}" width="${c.S(x1 - x0)}" height="${c.S(yB - yT)}"/></clipPath>`;
    return s + `<g clip-path="url(#cpMel${k})">` + MV("slide", `--d:8s;--tx:${PX_(c.S(x1 - x0))};--ty:0px;${HID}`, seg(c, x0, yT, x0, yB, K("on"), 2.5)) + "</g>";
  }, { anim: g });
  txt(x + 0.3, 4.5, 5.5, 0.3, lbl, { size: 11, color: C.onv, anim: g });
};
melClip("musica", 0.6, [{ t: "Música", bold: true, color: C.primary }, { t: " · log-mel de los 10 s (64 bandas mel)" }], 4);
melClip("impresora", 6.75, [{ t: "Impresora 3D", bold: true, color: C.tertiary }, { t: " · log-mel de los 10 s (64 bandas mel)" }], 5);
footer();

// =========================== 8. Llegada a destiempo ===========================
slide(`Aquí está la idea central. Si la fuente está lejos, comparada con el tamaño del arreglo, el sonido llega como una onda plana: frentes rectos y paralelos que avanzan en una sola dirección. En la animación viene desde 45°, entre la izquierda y el frente.

El micrófono más cercano a la fuente oye el frente primero. Aquí es el 1; el 2 y el 3 lo oyen al mismo tiempo, porque están a la misma distancia del frente, y el 4 al final. En la línea de tiempo de abajo se ve el orden de llegada.

El adelanto de cada micrófono se calcula como el producto punto entre su posición y la dirección hacia la fuente, dividido entre la velocidad del sonido: tau = (p · u) / c.

En números: entre dos micrófonos de un mismo lado, a 102 mm, el máximo es 0.30 ms, que a 48 kHz son 14.3 muestras. En diagonal, a 144 mm, son 0.42 ms o 20.2 muestras. Son diferencias pequeñísimas: por eso hace falta muestrear los cuatro con el mismo reloj. El DOA busca retardos hasta ±24 muestras, que cubren la diagonal con margen.`);
header("El mecanismo", "Por qué el sonido llega a destiempo");
rect(0.6, 1.85, 6.4, 4.9, C.sch, { r: 0.45, anim: 2 });
svgI("destiempo", 0.7, 1.95, 6.2, 4.7, (c) => {
  const cx = 3.8, cy = 3.35, h = 0.95, reach = 1.9, T = 4, n = 2;
  let s = `<clipPath id="cpDest"><rect x="${c.X(0.8)}" y="${c.Y(2.05)}" width="${c.S(6.0)}" height="${c.S(2.95)}" rx="${c.S(0.3)}"/></clipPath>`;
  s += waveMotion(c, cx, cy, h, 45, { reach, T, n, clipId: "cpDest", L: 2.5 });
  s += planeWave(c, cx, cy, h, 45, 0.62, { reach, fronts: 2, clip: 'clip-path="url(#cpDest)"' });
  // línea de tiempo: llegada real a cada micrófono (adelanto en muestras respecto al centro)
  const advS = DAT.adv45_muestras, tl0 = 1.6, tl1 = 6.6, y0 = 5.3, xT = (a) => 4.1 - a * 0.2;
  s += seg(c, tl0, y0 + 0.95, tl1, y0 + 0.95, K("ov"), 2);
  advS.forEach((a, i) => {
    const y = y0 + i * 0.22;
    s += tx(c, 1.05, y + 0.07, `mic ${i + 1}`, 10, K("onv")) + seg(c, tl0, y, tl1, y, K("ov"), 1.5, 'opacity="0.5"');
    s += dot(c, xT(a), y, 0.07, K("primary")) + tx(c, xT(a) + 0.12, y + 0.06, `${a > 0 ? "+" : ""}${a.toFixed(1)}`, 9, K("onv"), 'font-family="Google Sans Code"');
  });
  return s;
}, { anim: 2 });
txt(0.95, 2.0, 3.0, 0.35, "fuente a 45°", { size: 13, color: C.onv, anim: 3 });
txt(7.3, 1.9, 5.4, 0.4, "Onda plana", { size: 19, bold: true, anim: 3 });
txt(7.3, 2.3, 5.4, 0.7, "Una fuente lejana llega con frentes rectos y paralelos. El micrófono más cercano la oye primero.", { size: 14, color: C.onv, ls: 1.05, anim: 3 });
rect(7.3, 3.15, 5.4, 1.35, C.pc, { r: 0.4, anim: 4 });
txt(7.6, 3.22, 4.9, 0.6, "τᵢ = (pᵢ · u) / c", { font: F.m, size: 26, bold: true, color: C.primary, anim: 4 });
txt(7.6, 3.82, 4.9, 0.62, "pᵢ: posición del micrófono · u: dirección hacia la fuente · c = 343 m/s", { size: 12, color: C.opc, ls: 1.05, anim: 4 });
for (const [i, big, small] of [[0, "14.3", "muestras en un lado (102 mm, 0.30 ms)"], [1, "20.2", "muestras en diagonal (144 mm, 0.42 ms)"]]) {
  const y = 4.7 + i * 0.85;
  txt(7.3, y, 1.6, 0.7, big, { font: F.m, size: 30, bold: true, color: C.primary, anim: 5 + i });
  txt(8.95, y + 0.08, 3.75, 0.6, small, { size: 13, color: C.onv, ls: 1.05, valign: "middle", anim: 5 + i });
}
txt(7.3, 6.42, 5.4, 0.35, "a 48 kHz · el DOA busca hasta ±24 muestras", { size: 12, color: C.outline, anim: 7 });
footer();

// =========================== 9. GCC-PHAT ===========================
slide(`Para saber de dónde viene el sonido primero hay que medir el retardo entre cada par de micrófonos. Con cuatro micrófonos hay seis pares.

La herramienta es la correlación cruzada: se toma la señal de un micrófono, se desliza respecto a la del otro y en cada posición se mide cuánto se parecen. Donde más se parecen está el retardo verdadero. En la animación, la copia gris se desliza, la curva de abajo se va dibujando y el pico cae en el retardo real.

En el firmware esto se hace en frecuencia, que es más rápido: se calcula la FFT de 2048 muestras de cada micrófono, con ventana de Hann, y para cada bin se multiplica un espectro por el conjugado del otro. Eso es la correlación cruzada generalizada, GCC.

PHAT, transformación de fase, significa dividir cada bin entre su magnitud y quedarse solo con la fase. Así un tono muy fuerte no domina el resultado y el pico sale afilado. Solo se usa la banda de 200 a 2500 Hz, que son 98 bins.

Un detalle de eficiencia: como el retardo físico nunca pasa de ±24 muestras, el GCC se evalúa solo en esos 49 retardos, sin calcular una transformada inversa completa.`);
header("DOA", "Comparar un par: GCC-PHAT");
rect(0.6, 1.85, 6.6, 4.9, C.sch, { r: 0.45, anim: 2 });
svgI("gcc", 0.7, 1.95, 6.4, 4.7, (c) => {
  const G = DAT.gcc, names = ["1–2", "1–3", "1–4", "2–3", "2–4", "3–4"];
  let s = "";
  G.curvas.forEach((cv, p) => {
    const col = p % 2, row = Math.floor(p / 2), x0 = 0.95 + col * 3.05, x1 = x0 + 2.7, yb = 2.95 + row * 1.35, Hh = 0.75;
    const xl = (l) => x0 + ((l + 24) / 48) * (x1 - x0);
    s += seg(c, x0, yb, x1, yb, K("ov"), 2) + seg(c, xl(0), yb - Hh - 0.05, xl(0), yb + 0.05, K("ov"), 1.2, 'stroke-dasharray="4 4"');
    s += seg(c, xl(G.esperado[p]), yb - Hh - 0.05, xl(G.esperado[p]), yb + 0.05, K("tertiary"), 2.5);
    let d = "";
    cv.forEach((v, i) => (d += (i ? "L" : "M") + P(c, xl(i - 24), yb - Hh * Math.max(-0.3, v))));
    s += path_(d, K("primary"), 3.5);
    const ip = cv.indexOf(Math.max(...cv));
    s += dot(c, xl(ip - 24), yb - Hh * cv[ip], 0.06, K("on"));
    s += tx(c, x0, yb - Hh - 0.12, `par ${names[p]}`, 11, K("on"), 'font-weight="700"');
    s += tx(c, x1 - 1.35, yb - Hh - 0.12, `pico en ${ip - 24 > 0 ? "+" : ""}${ip - 24}`, 10, K("onv"), 'font-family="Google Sans Code"');
    s += `<clipPath id="cpG${p}"><rect x="${c.X(x0)}" y="${c.Y(yb - Hh - 0.05)}" width="${c.S(x1 - x0)}" height="${c.S(Hh + 0.1)}"/></clipPath>`;
    s += `<g clip-path="url(#cpG${p})">` + MV("slide", `--d:4s;--tx:${PX_(c.S(x1 - x0))};--ty:0px;${HID}`, seg(c, x0, yb - Hh, x0, yb, K("on"), 2, 'opacity="0.6"')) + "</g>";
  });
  return s;
}, { anim: 2 });
txt(0.95, 6.32, 6.1, 0.35, "GCC-PHAT de los 6 pares, de −24 a +24 muestras (simulación: fuente a 120°; morado = retardo esperado)", { size: 11, color: C.onv, anim: 3 });
const steps9 = [
  ["Correlación cruzada", "cuánto se parecen las dos señales si una se retrasa l muestras. El pico dice el retardo."],
  ["En frecuencia: GCC", "FFT de 2048 con Hann; por bin, Xᵢ · Xⱼ* (un espectro por el conjugado del otro)."],
  ["PHAT", "divide cada bin entre su magnitud y deja solo la fase: lo fuerte no tapa a lo demás y el pico sale afilado."],
  ["Solo lo posible", "banda de 200 a 2500 Hz (98 bins) y 49 retardos (±24), sin transformada inversa completa."],
];
steps9.forEach(([t, d], i) => {
  const y = 1.85 + i * 1.23;
  ell(7.45, y + 0.12, 0.46, 0.46, C.primary, { anim: 3 + i });
  label(7.45, y + 0.12, 0.46, 0.46, String(i + 1), { font: F.m, size: 15, bold: true, color: C.onPrimary, anim: 3 + i });
  txt(8.1, y, 4.6, 0.38, t, { size: 17, bold: true, anim: 3 + i });
  txt(8.1, y + 0.4, 4.6, 0.75, d, { size: 13, color: C.onv, ls: 1.05, anim: 3 + i });
});
footer();

// =========================== 10. SRP-PHAT ===========================
slide(`Con los seis GCC listos se busca la dirección. SRP-PHAT significa potencia de respuesta dirigida con PHAT, y la idea es probar todas las direcciones.

Para cada uno de los 360 ángulos, de grado en grado, se calcula qué retardo tendría cada par si el sonido viniera de ahí, se lee el valor del GCC de ese par en ese retardo, interpolando entre muestras, y se suman los seis. En la animación, el rayo barre los ángulos y la curva se va formando: es grande donde los seis pares coinciden.

El ángulo con la suma más alta es el DOA. Para afinar por debajo de un grado se ajusta una parábola entre el pico y sus dos vecinos.

La confianza es el pico dividido entre seis: vale 1 si los seis pares coinciden perfectamente y es baja si no hay una fuente clara. El resultado solo se considera válido si la confianza es al menos 0.30 y el nivel promedio de los micrófonos es al menos −70 dBFS. dBFS son decibeles respecto al máximo que el sistema puede representar, que es 0 dBFS.

En la prueba en la PC con fuentes simuladas, el error máximo fue de 1.79 grados, y con solo ruido la confianza fue 0.09, muy por debajo del umbral.`);
header("DOA", "Juntar los 6 pares: SRP-PHAT");
svgI("srp", 0.6, 1.8, 5.2, 5.2, (c) => {
  const cx = 3.2, cy = 4.4, R = 2.2, Pv = DAT.srp.P, mn = Math.min(...Pv), mx = Math.max(...Pv), pk = DAT.srp.pico;
  const rr = (v) => R * (0.25 + 0.75 * (v - mn) / (mx - mn));
  let s = `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R)}" fill="none" stroke="${K("ov")}" stroke-width="3" stroke-dasharray="10 9"/>`;
  s += `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R * 0.25)}" fill="none" stroke="${K("ov")}" stroke-width="2" opacity="0.6"/>`;
  s += MV("spin", `--d:4s;${ORG(c, cx, cy)}${HID}`, seg(c, cx, cy, cx - R * 1.03, cy, K("tertiary"), 3, 'opacity="0.55"'));
  let d = "";
  Pv.forEach((v, g) => { const [x, y] = dirS(g); d += (g ? "L" : "M") + P(c, cx + x * rr(v), cy + y * rr(v)); });
  s += `<path d="${d}Z" fill="${K("pc")}" fill-opacity="0.35" stroke="${K("primary")}" stroke-width="4"/>`;
  const h = 0.4, mics = [[cx - h, cy - h], [cx + h, cy - h], [cx - h, cy + h], [cx + h, cy + h]];
  mics.forEach(([x, y], i) => (s += micG(c, x, y, 0.14, String(i + 1))));
  const [px, py] = dirS(pk);
  s += MV("glow", "--d:2s;--o0:0.5;", dot(c, cx + px * rr(Pv[pk]), cy + py * rr(Pv[pk]), 0.12, K("tertiary")));
  s += tx(c, cx + px * rr(Pv[pk]) - 1.55, cy + py * rr(Pv[pk]) - 0.05, `pico = DOA (${pk}°)`, 12, K("on"), 'font-weight="700"');
  return s;
}, { anim: 2 });
txt(5.95, 1.85, 6.75, 1.2, "Para cada uno de los 360 ángulos (de 1° en 1°): el retardo que tendría cada par, el valor de su GCC en ese retardo y la suma de los 6.", { size: 15, color: C.on, ls: 1.08, anim: 3 });
txt(5.95, 3.05, 6.75, 0.75, "El ángulo con la suma más alta es el DOA; una parábola entre el pico y sus vecinos afina por debajo de 1°.", { size: 15, color: C.onv, ls: 1.08, anim: 4 });
rect(5.95, 4.0, 3.25, 1.45, C.pc, { r: 0.4, anim: 5 });
txt(6.2, 4.08, 2.9, 0.55, "pico / 6", { font: F.m, size: 22, bold: true, color: C.primary, anim: 5 });
txt(6.2, 4.65, 2.9, 0.7, "confianza: 1 si los 6 pares coinciden", { size: 13, color: C.opc, ls: 1.05, anim: 5 });
rect(9.35, 4.0, 3.35, 1.45, C.sch, { r: 0.4, anim: 6 });
txt(9.6, 4.08, 3.0, 1.3, [{ t: "Válido", bold: true, size: 16, br: true }, { t: "confianza ≥ 0.30 y nivel ≥ −70 dBFS" }], { size: 13, color: C.on, ls: 1.05, anim: 6 });
txt(5.95, 5.6, 6.75, 0.7, [{ t: "dBFS: ", bold: true }, { t: "decibeles respecto al máximo que el sistema puede representar (0 dBFS)." }], { size: 13, color: C.onv, ls: 1.05, anim: 7 });
txt(5.95, 6.3, 6.75, 0.45, `Gráfica: simulación con fuente a 120° (pico en ${DAT.srp.pico}°, confianza ${DAT.srp.conf}). En test_host: error máximo 1.79°; solo ruido, 0.09.`, { size: 12, color: C.outline, anim: 8 });
footer();

// =========================== 11. Dentro o fuera del arco ===========================
slide(`El usuario elige en la pantalla hacia dónde apuntar, el enfoque, y qué tan ancho es el arco de interés, la apertura. Por defecto, enfoque 90°, es decir el frente, y apertura 60°. El arco va del enfoque menos la mitad de la apertura al enfoque más la mitad: de 60° a 120°.

Un bloque se marca como fuera cuando el DOA es válido y su ángulo cae fuera del arco. En la animación, la flecha del DOA se mueve: azul cuando está dentro, gris cuando está fuera.

Para que el detector no quede ciego sin avisar, el M7 guarda un bit por bloque de los últimos 64 bloques, que son unos 2 segundos: 1 si el bloque estuvo fuera. Si más de 32 de esos bits están en 1, es decir más de la mitad, se levanta la bandera de interferencia. Abajo se ve ese registro: los bits entran por la derecha y salen por la izquierda.`);
header("DOA", "¿Dentro o fuera del arco?");
svgI("arco", 0.6, 1.8, 5.2, 5.2, (c) => {
  const cx = 3.2, cy = 4.4, R = 2.1;
  const [ax, ay] = dirS(60), [bx, by] = dirS(120);
  let s = `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R)}" fill="none" stroke="${K("ov")}" stroke-width="3" stroke-dasharray="10 9"/>`;
  s += `<path d="M${P(c, cx, cy)}L${P(c, cx + ax * R, cy + ay * R)}A${c.S(R)},${c.S(R)} 0 0 1 ${P(c, cx + bx * R, cy + by * R)}Z" fill="${K("pc")}"/>`;
  const arrow = seg(c, cx, cy, cx, cy - R * 0.92, K("on"), 7) + dot(c, cx, cy - R * 0.92, 0.13, K("on"));
  s += ST(`<g transform="rotate(60 ${c.X(cx)} ${c.Y(cy)})">${arrow}</g>`);
  s += MV("swing", `--d:4s;--a0:-110deg;--a1:110deg;${ORG(c, cx, cy)}${HID}`, arrow);
  return s + dot(c, cx, cy, 0.09, K("on"));
}, { anim: 2 });
label(2.1, 2.0, 2.2, 0.4, "enfoque ± apertura/2", { size: 13, bold: true, color: C.opc, anim: 3 });
txt(5.95, 1.85, 6.75, 0.4, "Enfoque y apertura", { size: 19, bold: true, anim: 3 });
txt(5.95, 2.27, 6.75, 0.75, "Los elige el usuario en la pantalla; por defecto 90° (frente) y 60°: el arco va de 60° a 120°.", { size: 14, color: C.onv, ls: 1.05, anim: 3 });
txt(5.95, 3.1, 6.75, 0.4, "Fuera", { size: 19, bold: true, anim: 4 });
txt(5.95, 3.52, 6.75, 0.45, "El DOA es válido y su ángulo cae fuera del arco.", { size: 14, color: C.onv, anim: 4 });
rect(5.95, 4.2, 6.75, 2.55, C.sch, { r: 0.4, anim: 5 });
txt(6.25, 4.3, 6.2, 0.4, "Bandera de interferencia", { size: 17, bold: true, anim: 5 });
txt(6.25, 4.7, 6.2, 0.7, "Un bit por bloque de los últimos 64 (≈ 2 s). Si más de 32 son «fuera», avisa.", { size: 13, color: C.onv, ls: 1.05, anim: 5 });
svgI("bits", 6.2, 5.45, 6.25, 1.15, (c) => {
  const n = 64, w = 6.05 / n;
  const bit = (k) => { const v = Math.sin(k * 12.9898) * 43758.5453; const r = v - Math.floor(v); return r < 0.25 + 0.6 * (0.5 - 0.5 * Math.cos(TAU * (k % 64) / 64)); };
  let cells = "";
  for (let i = 0; i < 2 * n; i++) cells += box_(c, 6.3 + i * w, 5.55, w * 0.78, 0.38, 0.02, bit(i % n) ? K("tertiary") : K("ov"));
  let s = `<clipPath id="cpBits"><rect x="${c.X(6.3)}" y="${c.Y(5.5)}" width="${c.S(6.05)}" height="${c.S(0.5)}"/></clipPath>`;
  s += `<g clip-path="url(#cpBits)">` + MV("slide", `--d:8s;--tx:${PX_(-c.S(6.05))};--ty:0px;`, cells) + "</g>";
  s += box_(c, 6.3, 6.07, 3.4, 0.42, 0.21, K("anomC"));
  return s + tx(c, 6.45, 6.36, "más de 32 de 64 → interferencia", 12, K("anomT"), 'font-weight="700"');
}, { anim: 6 });
footer();

// =========================== 12. Beamforming ===========================
slide(`El beamforming delay-and-sum, retrasar y sumar, junta los cuatro micrófonos en una sola señal que escucha mejor hacia el enfoque.

La animación muestra un golpe de sonido que viene del frente. Primero llega a los micrófonos 1 y 2, que están adelante, y 14 muestras después al 3 y al 4. Si se sumaran así, desalineados, el resultado saldría borroso. El beamforming retrasa los micrófonos que oyeron antes: al 1 y al 2 les agrega 14 muestras y al 3 y al 4 cero. Ahora los cuatro están alineados y su promedio, abajo, conserva el golpe completo.

Para un sonido de otra dirección esos mismos retardos no lo alinean: queda desfasado y al promediar se cancela en parte. Por eso el haz refuerza el enfoque. Contra ruido difuso, el que llega de todos lados sin relación entre micrófonos, la mejora es de hasta 6 dB: el sonido del enfoque se suma en amplitud, 4 veces, y el ruido solo en potencia, 2 veces en amplitud; diez por logaritmo de 4 son 6 dB.

Los retardos son números enteros de muestras: se recalculan solo cuando cambia el enfoque.`);
header("Beamforming", "Retrasar y sumar (delay-and-sum)");
rect(0.6, 1.85, 7.5, 4.9, C.sch, { r: 0.45, anim: 2 });
svgI("delaysum", 0.7, 1.95, 7.3, 4.7, (c) => {
  const pk = (x, x0) => Math.exp(-((x - x0) ** 2) / 0.05) * Math.sin(TAU * (x - x0) * 3.2);
  const early = 0.42;   // 14 muestras en el dibujo
  const offs = [-early, -early, 0, 0], cols = ["primary", "primary", "tertiary", "tertiary"];
  let s = "";
  [[1.85, 4.2, false, "tal como llegan"], [4.75, 7.85, true, "alineados (+14, +14, 0, 0)"]].forEach(([a, b, al, title]) => {
    const mid = (a + b) / 2 + 0.25;
    s += tx(c, a, 2.2, title, 12, K(al ? "primary" : "onv"), 'font-weight="700"');
    offs.forEach((o, i) => {
      const y = 2.6 + i * 0.6, oo = al ? 0 : o;
      if (a < 2.5) s += tx(c, 0.95, y + 0.06, `mic ${i + 1}`, 11, K("onv"));
      s += path_(curve(c, a, b, y, 0.22, (x) => pk(x - oo, mid), 160), K(cols[i]), 3);
    });
    const sum = (x) => offs.reduce((acc, o) => acc + pk(x - (al ? 0 : o), mid), 0) / 4;
    const sp = path_(curve(c, a, b, 5.55, 0.65, sum, 200), K("on"), 4.5);
    s += al ? MV("glow", "--d:2s;--o0:0.6;", sp) : sp;
  });
  s += seg(c, 0.95, 4.95, 7.85, 4.95, K("ov"), 2, 'stroke-dasharray="6 6"');
  s += tx(c, 0.95, 5.6, "promedio", 11, K("on"), 'font-weight="700"');
  s += seg(c, 4.45, 2.15, 4.45, 6.4, K("ov"), 1.5);
  return s;
}, { anim: 2 });
txt(8.4, 1.9, 4.3, 1.3, "Se retrasa cada micrófono lo justo para alinear lo que viene del enfoque, y se promedian los 4.", { size: 15, color: C.on, ls: 1.08, anim: 3 });
rect(8.4, 3.15, 4.3, 1.5, C.pc, { r: 0.4, anim: 4 });
txt(8.65, 3.22, 3.85, 1.38, [{ t: "Enfoque 90° (frente): ", bold: true }, { t: "1 y 2 oyen 14 muestras antes → se retrasan 14; 3 y 4, nada." }], { size: 13, color: C.opc, valign: "middle", ls: 1.05, anim: 4 });
txt(8.4, 4.8, 4.3, 0.95, "Otra dirección: los mismos retardos no la alinean y al promediar se cancela en parte.", { size: 14, color: C.onv, ls: 1.05, anim: 5 });
txt(8.4, 5.75, 1.7, 0.7, "6 dB", { font: F.h, size: 32, bold: true, color: C.primary, anim: 6 });
txt(10.05, 5.78, 2.65, 0.8, "máximo contra ruido difuso (10·log₁₀ 4)", { size: 12, color: C.onv, ls: 1.05, valign: "middle", anim: 6 });
footer();

// =========================== 12b. Patrón polar ===========================
slide(`¿Qué tanto escucha el haz en cada dirección? Eso lo dice el patrón polar: para un tono de cierta frecuencia que llega desde cada ángulo, cuánto sale en el haz, en decibeles respecto a lo que entra. Estas cuatro gráficas están calculadas con la geometría real del arreglo (102 mm) y los retardos enteros que usa el firmware, apuntando al frente, 90°. El arco azul es el de interés, 60° a 120°. Los anillos son 0, −10 y −20 dB.

A 500 Hz el patrón es casi un círculo: el haz deja pasar casi igual lo que venga de cualquier lado. Es lo que vimos con la longitud de onda: 69 cm contra un arreglo de 10 cm.

A 1 y 2 kHz aparece un lóbulo hacia el frente: lo de atrás y los lados baja varios decibeles.

A 3 kHz aparecen lóbulos grandes en otras direcciones: es el aliasing espacial. Algunas direcciones de fuera del arco pasan casi tan fuerte como el frente.

Por eso el beamforming ayuda, pero no decide: quien realmente quita lo de fuera son la máscara y la compuerta.`);
header("Beamforming", "Patrón polar del beamforming");
[["500", "500 Hz"], ["1000", "1 kHz"], ["2000", "2 kHz"], ["3000", "3 kHz"]].forEach(([k, lbl], i) => {
  const x = 0.6 + i * 3.05;
  rect(x, 1.85, 2.9, 3.35, C.sch, { r: 0.4, anim: 2 + i });
  svgI("patron" + k, x + 0.05, 2.25, 2.8, 2.9, (c) => polarDb(c, x + 1.45, 3.7, 1.25, DAT.patron[k], 2, K(i === 3 ? "tertiary" : "primary")), { anim: 2 + i });
  txt(x + 0.25, 1.92, 2.4, 0.35, lbl, { size: 16, bold: true, color: i === 3 ? C.tertiary : C.on, anim: 2 + i });
});
const cards12b = [
  ["500 Hz: casi un círculo", "λ ≈ 69 cm, mucho mayor que el arreglo: no distingue direcciones."],
  ["1–2 kHz: un lóbulo al frente", "lo de atrás y los lados baja varios dB."],
  ["3 kHz: lóbulos fuera del arco", "aliasing espacial: algunas direcciones de fuera pasan casi enteras."],
];
cards12b.forEach(([t, d], i) => {
  const x = 0.6 + i * 4.1;
  rect(x, 5.4, 3.9, 1.35, i === 2 ? C.tc : C.schh, { r: 0.35, anim: 6 + i });
  txt(x + 0.25, 5.47, 3.45, 1.22, [{ t: t, bold: true, br: true }, { t: d }], { size: 13, color: i === 2 ? C.otc : C.on, ls: 1.05, valign: "middle", anim: 6 + i });
});
footer();

// =========================== 13. Límites y aliasing espacial ===========================
slide(`El beamforming tiene dos límites con un arreglo de 10 cm.

En graves casi no filtra. A 250 Hz la longitud de onda es de 1.37 metros, más de trece veces el arreglo. Los cuatro micrófonos ven casi el mismo punto de la onda, como los dos puntos de la animación de la izquierda, venga de donde venga el sonido. Con desfases tan chicos, retrasar y sumar da casi lo mismo para cualquier dirección. El documento lo pone así: debajo de alrededor de 1 kHz el arreglo prácticamente no filtra.

En agudos aparece el aliasing espacial. Los micrófonos toman muestras de la onda en el espacio, igual que el muestreo lo hace en el tiempo. Si la separación entre micrófonos es mayor que media longitud de onda, dos ondas distintas pueden pasar por los mismos valores en los dos micrófonos en todo momento. La animación de la derecha lo muestra: la onda azul y la morada son de la misma frecuencia pero vienen de direcciones diferentes, y en los dos micrófonos, los puntos blancos, dan exactamente la misma señal. El arreglo no puede distinguirlas.

Con 102 mm entre micrófonos, eso empieza en c / 2d, alrededor de 1.7 kHz. Por eso el beamforming solo no alcanza, y hacen falta la máscara y la compuerta.`);
header("Beamforming", "Los límites de un arreglo de 10 cm");
rect(0.6, 1.85, 5.95, 4.9, C.sch, { r: 0.45, anim: 2 });
txt(0.95, 2.0, 5.3, 0.4, "Graves: casi no filtra", { size: 19, bold: true, anim: 2 });
svgI("graves", 0.75, 2.5, 5.65, 2.3, (c) => {
  const x0 = 0.9, x1 = 6.3, yc = 3.65, lam = 5.2, A = 0.8, T = 4;
  let s = `<clipPath id="cpGr"><rect x="${c.X(x0)}" y="${c.Y(2.6)}" width="${c.S(x1 - x0)}" height="${c.S(2.1)}"/></clipPath><g clip-path="url(#cpGr)">`;
  s += MV("slide", `--d:${T}s;--tx:${PX_(c.S(lam))};--ty:0px;`, path_(curve(c, x0 - lam, x1, yc, A, (x) => Math.sin(TAU * (x - x0) / lam), 300), K("primary"), 4)) + "</g>";
  for (const xm of [3.1, 3.1 + 0.39]) {
    const ph = TAU * (xm - x0) / lam;      // y(t) = yc − A·sin(ph − 2πt/T); el punto se dibuja en su lugar en t = 0
    s += seg(c, xm, yc - 1.0, xm, yc + 1.0, K("ov"), 1.5, 'stroke-dasharray="5 5"');
    s += `<g class="mv mv-kf" style="${sineKF(c.S(A), -ph, T, c.S(A * Math.sin(ph)))}">${dot(c, xm, yc - A * Math.sin(ph), 0.1, K("on"))}</g>`;
  }
  return s;
}, { anim: 3 });
txt(0.95, 4.85, 5.3, 1.8, "A 250 Hz, λ = 1.37 m: los micrófonos (puntos blancos, a 102 mm) ven casi el mismo punto de la onda venga de donde venga. Debajo de ~1 kHz el arreglo casi no filtra.", { size: 13, color: C.onv, ls: 1.06, anim: 4 });
rect(6.75, 1.85, 5.95, 4.9, C.sch, { r: 0.45, anim: 5 });
txt(7.1, 2.0, 5.3, 0.4, "Agudos: aliasing espacial", { size: 19, bold: true, anim: 5 });
svgI("aliasing", 6.9, 2.5, 5.65, 2.3, (c) => {
  const xa = 8.3, d = 2.0, yc = 3.65, A = 0.8, T = 4, x0 = 7.05, x1 = 12.45;
  const k1 = 1.2 * Math.PI / d, k2 = (1.2 * Math.PI - TAU) / d, l1 = TAU / k1, l2 = TAU / Math.abs(k2);
  let s = `<clipPath id="cpAl"><rect x="${c.X(x0)}" y="${c.Y(2.6)}" width="${c.S(x1 - x0)}" height="${c.S(2.1)}"/></clipPath><g clip-path="url(#cpAl)">`;
  // cos(ωt − k(x−xa)): la azul avanza hacia +x una λ por ciclo; la morada (k negativo) hacia −x
  s += MV("slide", `--d:${T}s;--tx:${PX_(c.S(l1))};--ty:0px;`, path_(curve(c, x0 - l1, x1, yc, A, (x) => Math.cos(-k1 * (x - xa)), 300), K("primary"), 4));
  s += MV("slide", `--d:${T}s;--tx:${PX_(-c.S(l2))};--ty:0px;`, path_(curve(c, x0, x1 + l2, yc, A, (x) => Math.cos(-k2 * (x - xa)), 300), K("tertiary"), 4, 'opacity="0.9"'));
  s += "</g>";
  for (const xm of [xa, xa + d]) {
    const ph = -k1 * (xm - xa);              // y = yc − A·cos(ωt + ph): igual para las dos ondas
    s += seg(c, xm, yc - 1.0, xm, yc + 1.0, K("ov"), 1.5, 'stroke-dasharray="5 5"');
    s += `<g class="mv mv-kf" style="${sineKF(-c.S(A), ph + Math.PI / 2, T, c.S(A * Math.cos(ph)))}">${dot(c, xm, yc - A * Math.cos(ph), 0.12, K("on"))}</g>`;
  }
  return s;
}, { anim: 6 });
txt(7.1, 4.85, 5.3, 1.8, "Si los micrófonos están a más de media λ (f > c / 2d ≈ 1.7 kHz), dos ondas de direcciones distintas (azul y morada) dan la misma señal en los dos micrófonos: el arreglo no las distingue.", { size: 13, color: C.onv, ls: 1.06, anim: 7 });
footer();

// =========================== 14. Máscara: STFT y overlap-add ===========================
slide(`La máscara por dirección trabaja sobre la salida del beamforming, el haz, pero para decidir mira los cuatro micrófonos.

Primero parte el haz en bandas con una STFT: ventanas de 1024 muestras, que son 21.3 ms, con un salto de 512 entre una y la siguiente. Como un bloque tiene 1536 muestras, hay 3 saltos por bloque. Cada ventana da 513 bandas de 46.9 Hz, desde 0 hasta 24 kHz.

Después de aplicar la máscara hay que volver al tiempo: transformada inversa, otra vez la ventana, y se suman las ventanas traslapadas. Eso se llama overlap-add. La ventana es la raíz cuadrada de Hann, usada al analizar y al reconstruir: las dos juntas dan una Hann, y las Hann con salto de media ventana suman exactamente 1. Por eso, si la máscara no toca nada, la señal sale idéntica. En la animación, las campanas avanzan y la suma de abajo queda plana.

La tira de abajo muestra quién decide cada banda: las 83 bandas entre 140 Hz y 4 kHz, que son los bins 3 a 85, se deciden una por una por su dirección. Debajo de 140 Hz y arriba de 4 kHz decide la compuerta del bloque. La tira es esquemática: no están dibujadas las 83 barras ni a escala. Todo esto agrega unos 11 ms de retraso, un salto de 512 muestras.`);
header("Máscara por dirección", "Partir el haz en bandas");
rect(0.6, 1.85, 7.6, 2.95, C.sch, { r: 0.45, anim: 2 });
svgI("ola", 0.7, 1.95, 7.4, 2.75, (c) => {
  const x0 = 1.0, x1 = 7.9, win = 2.3, hop = win / 2, yb = 3.25;
  let hums = "";
  for (let k = -2; k < 8; k++) { const a = x0 + k * hop; hums += path_(curve(c, a, a + win, yb, 1.0, (x) => 0.5 - 0.5 * Math.cos(TAU * (x - a) / win), 80), K(k % 2 ? "primary" : "tertiary"), 3.5); }
  let s = `<clipPath id="cpOla"><rect x="${c.X(x0)}" y="${c.Y(2.15)}" width="${c.S(x1 - x0)}" height="${c.S(1.2)}"/></clipPath>`;
  s += `<g clip-path="url(#cpOla)">` + MV("slide", `--d:2s;--tx:${PX_(c.S(hop))};--ty:0px;`, hums) + "</g>";
  s += seg(c, x0, yb, x1, yb, K("ov"), 2) + path_(`M${P(c, x0, 3.95)}L${P(c, x1, 3.95)}`, K("on"), 4);
  return s + tx(c, x0, 4.35, "suma de las ventanas (análisis × síntesis): plana = reconstrucción exacta", 11, K("onv"));
}, { anim: 2 });
txt(0.95, 1.98, 6.9, 0.35, "ventanas de 1024 con salto de 512 (3 por bloque)", { size: 12, color: C.onv, anim: 3 });
const facts14 = [
  [[{ t: "1024", font: F.m, bold: true, color: C.primary }, { t: " muestras por ventana (21.3 ms) y salto de " }, { t: "512", font: F.m, bold: true, color: C.primary }, { t: ": 3 por bloque." }]],
  [[{ t: "513", font: F.m, bold: true, color: C.primary }, { t: " bandas de " }, { t: "46.9", font: F.m, bold: true, color: C.primary }, { t: " Hz (0 a 24 kHz)." }]],
  [[{ t: "Raíz de Hann", bold: true }, { t: " al analizar y al reconstruir: juntas suman Hann, y Hann con salto de media ventana suma 1 → sale idéntica si la máscara no toca nada (overlap-add)." }]],
  [[{ t: "+11 ms", bold: true }, { t: " de retraso: un salto de 512 muestras." }]],
];
const yy14 = [1.9, 2.55, 3.2, 4.55];
facts14.forEach(([runs], i) => txt(8.45, yy14[i], 4.25, i === 2 ? 1.3 : 0.6, runs, { size: 14, color: C.on, ls: 1.06, anim: 3 + i }));
rect(0.6, 5.0, 12.1, 1.75, C.sch, { r: 0.45, anim: 7 });
txt(0.95, 5.1, 3.0, 0.3, "0 Hz", { font: F.m, size: 12, color: C.onv, anim: 7 });
txt(1.8, 5.1, 1.3, 0.3, "140 Hz", { font: F.m, size: 12, color: C.onv, align: "center", anim: 7 });
txt(7.15, 5.1, 1.3, 0.3, "4 kHz", { font: F.m, size: 12, color: C.onv, align: "center", anim: 7 });
txt(11.0, 5.1, 1.4, 0.3, "24 kHz", { font: F.m, size: 12, color: C.onv, align: "right", anim: 7 });
pill(0.95, 5.45, 1.35, 0.5, C.tc, { anim: 7 });
for (let i = 0; i < 32; i++) {
  const on = (i * 7) % 5 < 2;
  pill(2.45 + i * 0.16, 5.45, 0.11, 0.5, on ? C.primary : C.ov, { anim: 7, fx: on ? { k: "pulseY", s: 0.55, dur: 1, delay: (i % 8) * 0.12, html: true } : undefined });
}
pill(7.65, 5.45, 4.75, 0.5, C.tc, { anim: 7 });
label(7.65, 5.45, 4.75, 0.5, "compuerta del bloque (bins 86 a 512)", { size: 12, bold: true, color: C.otc, anim: 7 });
txt(0.95, 6.05, 1.5, 0.6, "bins 1–2: compuerta", { size: 12, color: C.onv, ls: 1.0, anim: 8 });
txt(2.45, 6.05, 5.1, 0.6, [{ t: "bins 3 a 85", bold: true, color: C.on }, { t: ": 83 bandas, cada una por su dirección (esquemático)" }], { size: 12, color: C.onv, anim: 8 });
footer();

// =========================== 15. Cada banda prueba 36 direcciones ===========================
slide(`Ahora, cómo decide cada una de esas 83 bandas, de 140 Hz a 4 kHz.

La idea es la misma que la del DOA, SRP-PHAT, pero hecha dentro de una sola banda: por eso le llamamos SRP-PHAT por bin. En cada banda se prueban 36 direcciones candidatas, una cada 10 grados. Para cada par de micrófonos se toma su espectro cruzado, normalizado para quedarse solo con la fase, que es el PHAT, y se compara con la fase que tendría ese par si el sonido viniera de cada candidata. Si coinciden, el par aporta un voto de +1 a esa dirección; si están en contra, −1. Se suman los votos de los seis pares.

¿Por qué los seis? Porque un par solo es ambiguo. A 3 kHz, como en la animación, la separación entre micrófonos ya pasa de media longitud de onda, y cada par da el mismo voto a varias direcciones distintas: eso es el aliasing espacial. Pero los lados, a 102 mm, y las diagonales, a 144 mm, se confunden en direcciones diferentes. La única dirección que recibe los seis votos completos es la real. En la animación se agregan los pares uno por uno: al principio hay varios picos, al final queda uno solo.

La banda pasa entera si la mejor dirección dentro del arco gana a la mejor de fuera; si no, se multiplica por 0.1, que es −20 dB. Igual que antes, la decisión se suaviza en el tiempo con un factor 0.5 por salto, para que no suene metálico.

Antes, la máscara convertía la fase de los pares de cada lado en un ángulo, y eso era ambiguo arriba de unos 1.7 kHz. En simulación, la clasificación dentro o fuera de 2 a 6 kHz pasó de 64 a 86 % de aciertos con el método viejo a 100 % sin ruido y de 82 a 96 % con ruido.

Para que quepa en el M7, la fase esperada de cada par y dirección se guarda como un entero de 32 bits, donde 2 a la 32 es una vuelta, y el seno y el coseno salen de una tabla de 1024 puntos. El procesamiento de cada bloque pasó de 21 a 26 % de CPU.

¿Y por qué solo hasta 4 kHz? Se probó hasta 6 kHz, pero con los micrófonos reales arriba de unos 4.5 kHz separaba al revés: cortaba lo del arco y dejaba pasar lo de fuera. Arriba de 4 kHz decide la compuerta.`);
header("Máscara por dirección", "Cada banda prueba 36 direcciones");
svgI("votos", 0.6, 1.8, 5.6, 5.0, (c) => {
  const cx = 3.4, cy = 4.05, R0 = 0.62, R1 = 2.0, f = 3000, src = 100, A = 0.05105;
  const mx = [-A, A, -A, A], my = [A, A, -A, -A], prs = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  const d = (p, deg) => { const r = (deg * Math.PI) / 180, ux = -Math.cos(r), uy = Math.sin(r); const [i, j] = prs[p]; return ((mx[i] - mx[j]) * ux + (my[i] - my[j]) * uy) / 343; };
  const vote = (p, deg) => Math.cos(TAU * f * (d(p, deg) - d(p, src)));
  const [ax, ay] = dirS(60), [bx, by] = dirS(120);
  let s = `<path d="M${P(c, cx, cy)}L${P(c, cx + ax * R1, cy + ay * R1)}A${c.S(R1)},${c.S(R1)} 0 0 1 ${P(c, cx + bx * R1, cy + by * R1)}Z" fill="${K("pc")}" opacity="0.55"/>`;
  s += `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R1)}" fill="none" stroke="${K("ov")}" stroke-width="3" stroke-dasharray="10 9"/>`;
  for (let k = 0; k < 36; k++) {
    const deg = k * 10, [x, y] = dirS(deg), inArc = Math.abs(deg - 90) <= 30;
    const v1 = Math.max(0, vote(0, deg)), S6 = Math.max(0, [0, 1, 2, 3, 4, 5].reduce((a, p) => a + vote(p, deg), 0) / 6);
    // afuera, delgado: lo que vota el par 1–2 solo (ambiguo); adentro, grueso: los 6 pares
    if (v1 > 0.02) s += seg(c, cx + x * (R1 + 0.06), cy + y * (R1 + 0.06), cx + x * (R1 + 0.06 + 0.35 * v1), cy + y * (R1 + 0.06 + 0.35 * v1), K("outline"), 4);
    const L = S6 * (R1 - R0);
    if (L > 0.01) {
      const b = seg(c, cx + x * R0, cy + y * R0, cx + x * (R0 + L), cy + y * (R0 + L), inArc ? K("primary") : K("outline"), 8);
      s += deg === src ? MV("glow", "--d:2s;--o0:0.5;", b) : b;
    }
  }
  const h = 0.32;
  [[cx - h, cy - h], [cx + h, cy - h], [cx - h, cy + h], [cx + h, cy + h]].forEach(([x, y], i) => (s += micG(c, x, y, 0.12, String(i + 1))));
  return s + tx(c, 0.85, 6.55, "afuera, gris: solo el par 1–2 (varios picos) · adentro: los 6 pares", 12, K("onv"));
}, { anim: 2 });
txt(0.85, 1.85, 3.8, 0.35, "una banda de 3 kHz, fuente a 100° (cálculo ideal)", { size: 12, color: C.onv, anim: 3 });
txt(6.4, 1.85, 6.3, 0.75, [{ t: "SRP-PHAT por bin: ", bold: true }, { t: "en cada banda de 140 Hz a 4 kHz, 36 direcciones candidatas (cada 10°) con los 6 pares a la vez." }], { size: 14, color: C.on, ls: 1.05, anim: 3 });
rect(6.4, 2.72, 6.3, 1.35, C.pc, { r: 0.4, anim: 4 });
txt(6.7, 2.8, 5.8, 0.5, "P(θ) = Σ Re(Ĝᵢⱼ · e^(−jφᵢⱼ(θ)))", { font: F.m, size: 17, bold: true, color: C.primary, anim: 4 });
txt(6.7, 3.32, 5.8, 0.7, "Ĝ: espectro cruzado del par, solo fase (PHAT) · φ(θ): fase esperada si el sonido viniera de θ", { size: 12, color: C.opc, ls: 1.05, anim: 4 });
const facts15 = [
  [{ t: "Un par solo es ambiguo; ", bold: true }, { t: "lados (102 mm) y diagonales (144 mm) se confunden en direcciones distintas: solo la real gana en los 6." }],
  [{ t: "Pasa ", bold: true }, { t: "si la mejor del arco gana a la mejor de fuera; si no, × 0.1 (−20 dB). Suavizado: 0.5 por salto." }],
  [{ t: "Simulación 2–6 kHz: ", bold: true }, { t: "aciertos dentro/fuera de 64–86 % (método viejo) a 100 % sin ruido y 82–96 % con ruido." }],
  [{ t: "Hasta 4 kHz: ", bold: true }, { t: "con micrófonos reales, arriba de ~4.5 kHz separaba al revés. Tabla de 1024 senos y fase entera de 32 bits; CPU 26 % por bloque." }],
];
facts15.forEach((runs, i) => txt(6.4, 4.2 + i * 0.66, 6.3, 0.64, runs, { size: 13, color: C.on, ls: 1.04, anim: 5 + i }));
footer();

// =========================== 15c. Votos en todas las bandas ===========================
slide(`Estas dos gráficas muestran lo mismo que el dibujo anterior, pero en todas las bandas de la máscara a la vez. Son cálculos ideales para una fuente a 100°, sin ruido.

En cada gráfica, el eje horizontal son las 36 direcciones candidatas, de 0 a 350 grados, y el vertical las bandas, de 140 Hz abajo a 4 kHz arriba. El color es el voto: claro si la fase coincide con esa dirección, oscuro si no. El recuadro azul es el arco de interés y la línea morada, la dirección real.

A la izquierda vota un solo par, el 1–2. En graves, la franja clara es ancha: un par solo no distingue bien las direcciones cercanas. En agudos aparecen varias franjas: el mismo par vota igual por direcciones muy distintas. Eso es el aliasing espacial.

A la derecha votan los seis pares sumados. Las franjas falsas de cada par caen en lugares distintos y se cancelan en parte: la dirección real es la única clara en todas las bandas, y los otros picos son más débiles y cambian de lugar con la frecuencia. Por eso la máscara puede decidir banda por banda hasta 4 kHz. La línea que sube recorre las bandas una por una, como hace el firmware.`);
header("Máscara por dirección", "Los votos en todas las bandas");
[["par12", "Un solo par (1–2)"], ["seis", "Los 6 pares"]].forEach(([key, lbl], i) => {
  const x = 0.6 + i * 6.15;
  rect(x, 1.85, 5.95, 4.0, C.sch, { r: 0.4, anim: 2 + i });
  txt(x + 0.3, 1.93, 5.4, 0.35, lbl, { size: 16, bold: true, color: i ? C.primary : C.on, anim: 2 + i });
  svgI("votos_" + key, x + 0.1, 2.3, 5.75, 3.5, (c) => {
    const M = DAT.votos[key], x0 = x + 0.75, x1 = x + 5.6, yT = 2.4, yB = 5.35;
    let s = heat(c, x0, yT, x1 - x0, yB - yT, M.map((r) => r.map((v) => (v + 1) / 2)), rampVoto);
    const cw = (x1 - x0) / 36;
    s += `<rect x="${c.X(x0 + 5.5 * cw)}" y="${c.Y(yT)}" width="${c.S(7 * cw)}" height="${c.S(yB - yT)}" fill="none" stroke="${K("primary")}" stroke-width="3"/>`;
    s += seg(c, x0 + 10.5 * cw, yT - 0.05, x0 + 10.5 * cw, yB + 0.05, K("tertiary"), 2.5, 'stroke-dasharray="6 5"');
    for (const deg of [0, 90, 180, 270]) s += tx(c, x0 + (deg / 10 + 0.5) * cw - 0.12, yB + 0.22, `${deg}°`, 9, K("onv"), 'font-family="Google Sans Code"');
    s += tx(c, x - 0.0 + 0.15, yB, "140 Hz", 9, K("onv")) + tx(c, x + 0.15, yT + 0.12, "4 kHz", 9, K("onv"));
    s += `<clipPath id="cpV${i}"><rect x="${c.X(x0)}" y="${c.Y(yT)}" width="${c.S(x1 - x0)}" height="${c.S(yB - yT)}"/></clipPath>`;
    return s + `<g clip-path="url(#cpV${i})">` + MV("slide", `--d:8s;--tx:0px;--ty:${PX_(-c.S(yB - yT))};${HID}`, seg(c, x0, yB, x1, yB, K("on"), 2)) + "</g>";
  }, { anim: 2 + i });
});
txt(0.6, 5.98, 12.1, 0.75, [{ t: "Claro = la fase coincide con esa dirección. ", bold: true }, { t: "Un par solo marca varias direcciones (en agudos, franjas falsas: aliasing); sumando los 6, la real (100°, línea morada) es la única clara en todas las bandas; los demás picos son más débiles. Cálculo ideal, sin ruido." }], { size: 13, color: C.onv, ls: 1.05, anim: 4 });
footer();

// =========================== 15d. Máscara: antes y después ===========================
slide(`¿Qué le hace la máscara al haz? Para verlo, una réplica en Python del algoritmo del firmware (fuente/datos.py), con micrófonos ideales y sin calibración: dos tonos sonando al mismo tiempo, uno de frente, a 90°, y otro desde atrás, a 270°.

En gris está el espectro del haz antes de la máscara y en azul, después. Arriba, 700 Hz de frente y 1100 Hz desde atrás: el de frente queda igual, ${DAT.mascara[0].att_in} dB, y el de atrás baja ${-DAT.mascara[0].att_out} dB, que es el piso de la máscara. Abajo, 2.5 kHz de frente y 3.5 kHz desde atrás, ya en la zona donde el beamforming solo sufre aliasing: otra vez el de frente pasa (${DAT.mascara[1].att_in} dB) y el de atrás baja ${-DAT.mascara[1].att_out} dB.

Lo importante es que suenan al mismo tiempo: un filtro que decidiera por bloque tendría que dejar pasar o quitar los dos. La máscara decide banda por banda, y cada banda se queda con la dirección de quien la domina.

En las pruebas reales, con micrófonos de verdad y una sala con rebotes, la separación varía más: está en las diapositivas de pruebas.`);
header("Máscara por dirección", "Antes y después de la máscara");
DAT.mascara.forEach((m, i) => {
  const x = 0.6 + i * 6.15;
  rect(x, 1.85, 5.95, 3.7, C.sch, { r: 0.4, anim: 2 + i });
  txt(x + 0.3, 1.93, 5.4, 0.35, [{ t: `${m.f_in} Hz de frente + ${m.f_out} Hz desde atrás`, bold: true }], { size: 15, anim: 2 + i });
  svgI("antesdesp" + i, x + 0.1, 2.3, 5.75, 3.2, (c) => {
    const x0 = x + 0.7, x1 = x + 5.6, yT = 2.5, yB = 4.95, X = (f) => x0 + (f / 5000) * (x1 - x0), Y = (db) => yT + (-db / 60) * (yB - yT);
    let s = seg(c, x0, yB, x1, yB, K("ov"), 2);
    for (const db of [0, -20, -40, -60]) s += seg(c, x0, Y(db), x1, Y(db), K("ov"), 1, 'stroke-dasharray="3 6" opacity="0.6"') + tx(c, x0 - 0.42, Y(db) + 0.05, String(db), 9, K("onv"), 'font-family="Google Sans Code"');
    for (const f of [0, 1, 2, 3, 4, 5]) s += tx(c, X(f * 1000) - 0.05, yB + 0.22, String(f), 9, K("onv"), 'font-family="Google Sans Code"');
    const line_ = (arr, col, w, extra = "") => { let d = ""; arr.forEach((db, k) => (d += (k ? "L" : "M") + P(c, X(k * m.df), Y(db)))); return path_(d, col, w, extra); };
    s += line_(m.antes, K("outline"), 3, 'opacity="0.9"');
    s += MV("glow", "--d:2s;--o0:0.65;", line_(m.despues, K("primary"), 3.5));
    const lab = (f, att, col, dy) => tx(c, X(f) + 0.08, yT + dy, `${att > -0.05 ? "+" : ""}${att.toFixed(1)} dB`, 11, col, 'font-weight="700" font-family="Google Sans Code"');
    s += lab(m.f_in, m.att_in, K("primary"), 0.15) + lab(m.f_out, m.att_out, K("tertiary"), 0.5);
    return s;
  }, { anim: 2 + i });
});
rect(0.6, 5.7, 12.1, 1.05, C.schh, { r: 0.4, anim: 4 });
txt(0.95, 5.75, 11.5, 0.95, [{ t: "Gris: el haz antes de la máscara · azul: después. ", bold: true }, { t: "Los dos tonos suenan a la vez: el de frente pasa entero y el de atrás baja al piso de −20 dB. Réplica en Python del algoritmo (datos.py), micrófonos ideales; con micrófonos reales, ver las pruebas." }], { size: 13, color: C.on, valign: "middle", ls: 1.05, anim: 4 });
footer();

// =========================== 15b. Calibración de fase ===========================
slide(`Con micrófonos reales la fase medida entre dos micrófonos no es exactamente la que dicen las cuentas. Las razones: el puerto de cada INMP441 no está justo en el centro de su huella en la PCB, el sonido rebota en objetos cercanos y, si la fuente está cerca, el frente llega curvo y no plano, que es lo que se llama campo cercano. Sin corregirlo, la máscara confundía direcciones arriba de alrededor de 1.5 kHz.

La calibración la hace el programa pc/calib/calibrar_mics.py. Mientras una bocina pone ruido de banda ancha desde una dirección conocida, lee las tramas crudas de los cuatro micrófonos, calcula en cada bin y en cada par la fase real y la compara con la ideal para esa dirección. La diferencia es la corrección, y se guarda en firmware/include/mic_calib.h. El firmware la aplica girando el espectro cruzado de cada par por e a la menos j por la corrección, antes de comparar direcciones. En la animación, la flecha medida gira hasta caer sobre la ideal.

No todos los bins se corrigen: si la coherencia de un par, que es qué tan estable es su fase de una trama a otra, es menor que 0.6, ese bin se deja sin corregir, porque la medición no es confiable.

Un hallazgo: midiendo con un tono puro se veían errores de 33 a 84 grados a 2.5 kHz, pero con ruido las correcciones salieron de −5 a 25 grados. Gran parte de aquel error eran ondas estacionarias de la sala: con un tono puro, los rebotes forman máximos y mínimos fijos que desplazan la fase. Por eso se calibra con ruido.

En la primera calibración, con la bocina a 90°, se usaron 84 tramas, la coherencia media fue 0.70 y se corrigieron 555 de 756 combinaciones de par y bin. La limitación: la corrección vale para la posición y dirección con que se hizo.`);
header("Calibración", "Calibrar la fase del arreglo");
rect(0.6, 1.85, 5.6, 4.9, C.sch, { r: 0.45, anim: 2 });
svgI("calib", 0.7, 1.95, 5.4, 4.7, (c) => {
  const cx = 3.4, cy = 3.6, R = 1.45, ideal = 35, err = 22, rad = (a) => (a * Math.PI) / 180;
  let s = `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R)}" fill="none" stroke="${K("ov")}" stroke-width="3" stroke-dasharray="8 8"/>`;
  s += seg(c, cx - R - 0.15, cy, cx + R + 0.15, cy, K("ov"), 2) + seg(c, cx, cy - R - 0.15, cx, cy + R + 0.15, K("ov"), 2);
  const tip = (a) => [cx + R * Math.cos(rad(a)), cy - R * Math.sin(rad(a))];
  const [ix, iy] = tip(ideal), [mx, my] = tip(ideal + err);
  s += seg(c, cx, cy, ix, iy, K("outline"), 6, 'stroke-dasharray="10 7"') + dot(c, ix, iy, 0.09, K("outline"));
  const r2 = R * 0.55, [a1x, a1y] = [cx + r2 * Math.cos(rad(ideal)), cy - r2 * Math.sin(rad(ideal))], [a2x, a2y] = [cx + r2 * Math.cos(rad(ideal + err)), cy - r2 * Math.sin(rad(ideal + err))];
  s += `<path d="M${P(c, a2x, a2y)}A${c.S(r2)},${c.S(r2)} 0 0 1 ${P(c, a1x, a1y)}" fill="none" stroke="${K("tertiary")}" stroke-width="5"/>`;
  // la flecha medida gira hasta la ideal (rotar en sentido horario = restar la corrección)
  s += MV("swing", `--d:2s;--a0:0deg;--a1:${err}deg;${ORG(c, cx, cy)}`, seg(c, cx, cy, mx, my, K("primary"), 7) + dot(c, mx, my, 0.11, K("primary")));
  for (let b = 0; b < 26; b++) {
    const v = 0.5 + 0.45 * Math.sin(b * 1.7) * Math.cos(b * 0.45), ok = v >= 0.6, x = 1.0 + b * 0.18, hgt = 0.75 * v;
    s += box_(c, x, 6.35 - hgt, 0.12, hgt, 0.03, ok ? K("primary") : K("ov"));
  }
  return s + seg(c, 0.95, 6.35 - 0.45, 5.75, 6.35 - 0.45, K("tertiary"), 2, 'stroke-dasharray="6 5"');
}, { anim: 2 });
txt(0.95, 1.98, 5.0, 0.35, [{ t: "medida", bold: true, color: C.primary }, { t: " · " }, { t: "ideal", bold: true, color: C.outline }, { t: " · corrección c" }], { size: 12, color: C.onv, anim: 3 });
txt(0.95, 5.2, 5.0, 0.35, "coherencia por bin (ilustrativo): ≥ 0.6 se corrige", { size: 12, color: C.onv, anim: 3 });
const facts15b = [
  [{ t: "Por qué: ", bold: true }, { t: "puertos de los INMP441 fuera del centro, rebotes y campo cercano." }],
  [{ t: "Cómo: ", bold: true }, { t: "ruido de banda ancha desde una dirección conocida; en cada bin y par, fase real − fase ideal = corrección c. El firmware gira cada par por e^(−jc)." }],
  [{ t: "Coherencia < 0.6: ", bold: true }, { t: "ese bin queda sin corregir." }],
  [{ t: "Hallazgo: ", bold: true }, { t: "con tono puro, 33–84° de error a 2.5 kHz; con ruido, de −5 a 25°. El resto eran ondas estacionarias de la sala." }],
  [{ t: "Límite: ", bold: true }, { t: "vale para la posición y dirección con que se calibró." }],
];
const yy15b = [1.9, 2.55, 3.55, 4.0, 4.95];
facts15b.forEach((runs, i) => txt(6.5, yy15b[i], 6.2, [0.6, 0.95, 0.4, 0.9, 0.4][i], runs, { size: 13, color: C.on, ls: 1.05, anim: 4 + i }));
rect(6.5, 5.6, 6.2, 1.15, C.pc, { r: 0.35, anim: 9 });
txt(6.8, 5.66, 5.7, 1.05, [{ t: "Primera calibración (bocina a 90°): ", bold: true }, { t: "84 tramas, coherencia media 0.70, 555 de 756 pares-bin corregidos." }], { size: 13, color: C.opc, valign: "middle", ls: 1.05, anim: 9 });
footer();

// =========================== 16. Compuerta: qué es y dónde actúa ===========================
slide(`La máscara decide banda por banda solo entre 140 Hz y 4 kHz, los bins 3 a 85 de la STFT de 1024 puntos. El resto del espectro lo maneja la compuerta.

Debajo de 140 Hz la longitud de onda es de más de 2.4 metros, veinticuatro veces el arreglo: la diferencia de fase entre micrófonos es tan chica que queda enterrada en el ruido y no dice nada de la dirección. Arriba de 4 kHz se probó decidir por bin hasta 6 kHz, pero con los micrófonos reales la decisión fallaba, y arriba de unos 4.5 kHz separaba al revés: cortaba lo del arco y dejaba pasar lo de fuera. También van con la compuerta la componente continua y la de Nyquist.

Qué es: una sola ganancia, un solo número entre 0.1 y 1, que se calcula una vez por cada salto de la STFT, 512 muestras a 48 kHz, unos 10.7 ms, tres veces por bloque de 32 ms. Ese mismo número multiplica a todos esos bins a la vez. Por eso en el dibujo las dos zonas de la compuerta se iluminan juntas: son el mismo valor.

La consecuencia: si el motor es lo que domina y está en el arco, sus agudos de más de 4 kHz pasan completos. Si domina una fuente de fuera, esos agudos bajan 20 dB, también los del motor. Arriba de 4 kHz no hay separación fina entre dos fuentes que suenan al mismo tiempo.

No hay que confundirla con la bandera de "fuera" del DOA, la de la diapositiva del arco: esa no toca el audio, solo marca bloques para que el autoencoder no use esas ventanas, y si pasa muy seguido levanta la bandera de interferencia. La compuerta sí cambia el audio. Las dos usan el mismo resultado del DOA. En el log de la placa, la línea [DOA] muestra "arco", la fracción de la energía de 140 Hz a 4 kHz que viene del arco, y "compuerta", su valor.`);
header("Compuerta", "La compuerta: qué es y dónde actúa");
rect(0.6, 1.85, 12.1, 2.35, C.sch, { r: 0.45, anim: 2 });
svgI("zonas", 0.7, 1.9, 11.9, 2.25, (c) => {
  const x0 = 0.95, x1 = 12.4, L = (f) => x0 + (Math.log(f / 20) / Math.log(8000 / 20)) * (x1 - x0), yT = 2.25, yB = 3.15;
  const z = [[20, 140, C.tc, C.otc], [140, 4000, C.pc, C.opc], [4000, 8000, C.tc, C.otc]];
  let s = "", glow = "";
  z.forEach(([a, b, bg], i) => {
    const r = box_(c, L(a) + 0.02, yT, L(b) - L(a) - 0.04, yB - yT, 0.12, "#" + bg);
    if (i === 1) s += r; else glow += r;
  });
  s += MV("glow", "--d:2s;--o0:0.45;", glow);   // las dos zonas de la compuerta: un mismo valor
  s += tx(c, (L(20) + L(140)) / 2, yT + 0.4, "compuerta", 13, K("otc"), 'text-anchor="middle" font-weight="700"');
  s += tx(c, (L(20) + L(140)) / 2, yT + 0.72, "bins 0–2", 11, K("otc"), 'text-anchor="middle"');
  s += tx(c, (L(140) + L(4000)) / 2, yT + 0.4, "máscara por bin: cada banda decide por su dirección", 13, K("opc"), 'text-anchor="middle" font-weight="700"');
  s += tx(c, (L(140) + L(4000)) / 2, yT + 0.72, "bins 3–85 (83 bandas)", 11, K("opc"), 'text-anchor="middle"');
  s += tx(c, (L(4000) + L(8000)) / 2, yT + 0.4, "compuerta", 13, K("otc"), 'text-anchor="middle" font-weight="700"');
  s += tx(c, (L(4000) + L(8000)) / 2, yT + 0.72, "bins 86–512", 11, K("otc"), 'text-anchor="middle"');
  s += seg(c, x0, yB + 0.08, x1, yB + 0.08, K("ov"), 2);
  for (const [f, l] of [[20, "20 Hz"], [50, "50"], [140, "140 Hz"], [500, "500"], [1000, "1 k"], [2000, "2 k"], [4000, "4 kHz"], [8000, "8 kHz"]])
    s += seg(c, L(f), yB + 0.03, L(f), yB + 0.13, K("outline"), 2) + tx(c, L(f), yB + 0.33, l, 10, K("onv"), `font-family="Google Sans Code" text-anchor="${f === 20 ? "start" : f === 8000 ? "end" : "middle"}"`);
  return s;
}, { anim: 2 });
txt(0.95, 1.92, 11.5, 0.3, "Quién decide cada parte del espectro del haz (escala logarítmica de frecuencia)", { size: 11, color: C.onv, anim: 2 });
txt(0.95, 3.75, 5.0, 0.35, "< 140 Hz: λ > 2.4 m, la fase entre micrófonos es ruido", { size: 11, color: C.otc, anim: 3 });
txt(6.4, 3.75, 6.05, 0.35, "> 4 kHz: con micrófonos reales el bin fallaba (> 4.5 kHz, al revés)", { size: 11, color: C.otc, align: "right", anim: 3 });
const cards21 = [
  ["Una ganancia por salto", [{ t: "Un solo número entre 0.1 y 1 por salto de 512 muestras (10.7 ms, 3 por bloque de 32 ms). Multiplica a la vez a todos los bins de las dos zonas, más la continua y Nyquist." }]],
  ["Consecuencia arriba de 4 kHz", [{ t: "Motor dominante en el arco: ", bold: true }, { t: "sus agudos pasan completos. " }, { t: "Domina una fuente de fuera: ", bold: true }, { t: "bajan 20 dB. Dos fuentes a la vez: sin separación fina." }]],
  ["No es la bandera «fuera»", [{ t: "Esa (§3.3) no toca el audio: marca bloques que el autoencoder no usa y, si se repite, avisa interferencia. La compuerta sí cambia el audio; ambas usan el DOA. Log " }, { t: "[DOA]", font: F.m }, { t: ": arco y compuerta." }]],
];
cards21.forEach(([t, runs], i) => {
  const x = 0.6 + i * 4.08;
  rect(x, 4.4, 3.94, 2.35, C.sch, { r: 0.4, anim: 4 + i });
  txt(x + 0.25, 4.5, 3.5, 0.4, t, { size: 15, bold: true, color: C.primary, anim: 4 + i });
  txt(x + 0.25, 4.92, 3.5, 1.75, runs, { size: 12, color: C.on, ls: 1.05, anim: 4 + i });
});
footer();

// =========================== 16b. Compuerta: cuándo abre y cómo se mueve ===========================
slide(`¿Cuándo abre la compuerta? En cada salto se calcula un objetivo, 1 para abrir o 0.1 para cerrar, con este orden.

Primero: si el DOA del bloque es válido, es decir confianza de al menos 0.30 y nivel de al menos −70 dBFS, y el ángulo cae dentro del arco, el objetivo es 1. En el código es block_in = doa_valid y no outside.

Si no: se mira la banda de 140 Hz a 4 kHz del haz, la misma que decide la máscara. Si esa banda pesa menos del 10 % de la energía total del haz, casi seguro es ruido de fondo con direcciones al azar, y se cierra. Si pesa al menos el 10 % y más de la mitad de su energía viene de direcciones del arco según la máscara, la fracción que el log llama "arco", el objetivo es 1. Si no, 0.1, que es −20 dB, el mismo piso de la máscara.

La compuerta no salta al objetivo: se mueve hacia él con un suavizado asimétrico. Para abrir, g pasa a 0.5 g + 0.5 por el objetivo: de 0.1 sube a 0.55, 0.78 y 0.89, en más o menos un salto. Para cerrar, g pasa a 0.8 g + 0.2 por el objetivo: de 1 baja a 0.82, 0.68, 0.56 y 0.47, en unos cuatro saltos. Así no hay cortes bruscos ni bombeo.

La gráfica está calculada con esas fórmulas, salto por salto, para un escenario inventado de 12 bloques: ruido de fondo, el motor en el arco, una fuente de fuera que domina, un momento sin DOA válido pero con lo de 140 Hz a 4 kHz viniendo del arco, y otra vez ruido. La línea gris punteada es el objetivo; la azul, la compuerta. El firmware arranca con la compuerta abierta, en 1.`);
header("Compuerta", "Cuándo abre y cómo se mueve");
const q21 = (y, runs, g) => { rect(0.6, y, 3.75, 1.0, C.sch, { r: 0.3, anim: g }); txt(0.8, y, 3.4, 1.0, runs, { size: 12, color: C.on, valign: "middle", ls: 1.03, anim: g }); };
const res21 = (y, open, g) => {
  rect(4.75, y + 0.1, 1.6, 0.8, open ? C.okC : C.schh, { r: 0.3, anim: g });
  label(4.75, y + 0.1, 1.6, 0.8, open ? [{ t: "abre", bold: true, size: 14, br: true }, { t: "objetivo 1" }] : [{ t: "cierra", bold: true, size: 14, br: true }, { t: "0.1 (−20 dB)" }], { size: 11, color: open ? C.okT : C.on, anim: g });
};
const arr21 = (x1, y1, x2, y2, s, g, tx_, ty_) => { line(x1, y1, x2, y2, C.outline, 2.5, { anim: g }); txt(tx_, ty_, 0.5, 0.3, s, { size: 11, bold: true, color: C.onv, anim: g }); };
q21(1.9, [{ t: "1 · ", bold: true, color: C.primary }, { t: "¿DOA válido (conf ≥ 0.30 y ≥ −70 dBFS) y dentro del arco?" }], 2);
arr21(4.35, 2.4, 4.75, 2.4, "sí", 2, 4.38, 2.07); res21(1.9, true, 2);
arr21(2.47, 2.9, 2.47, 3.25, "no", 3, 2.57, 2.92);
q21(3.25, [{ t: "2 · ", bold: true, color: C.primary }, { t: "¿La banda 140 Hz–4 kHz pesa ≥ 10 % de la energía del haz?" }], 3);
arr21(4.35, 3.75, 4.75, 3.75, "no", 3, 4.38, 3.42); res21(3.25, false, 3);
arr21(2.47, 4.25, 2.47, 4.6, "sí", 4, 2.57, 4.27);
q21(4.6, [{ t: "3 · ", bold: true, color: C.primary }, { t: "¿≥ 50 % de esa energía viene del arco? (frac, «arco» en el log)" }], 4);
arr21(4.35, 5.1, 4.75, 5.1, "sí", 4, 4.38, 4.77); res21(4.6, true, 4);
arr21(2.47, 5.6, 2.47, 6.35, "no", 5, 2.57, 5.75);
line(2.47, 6.35, 4.75, 6.35, C.outline, 2.5, { anim: 5 });
res21(5.95, false, 5);
rect(6.6, 1.85, 6.1, 3.75, C.sch, { r: 0.4, anim: 6 });
svgI("compuerta_t", 6.65, 1.9, 6.0, 3.65, (c) => {
  const G = DAT.compuerta, N = G.g.length, x0 = 7.2, x1 = 11.95, yT = 2.95, yB = 5.0;
  const X = (n) => x0 + (n / N) * (x1 - x0), Y = (v) => yB - ((v - 0.1) / 0.9) * (yB - yT);
  const lbl = { "ruido de fondo": ["ruido", "de fondo"], "motor en el arco": ["motor", "en el arco"], "domina una fuente de fuera": ["domina una", "fuente de fuera"], "sin DOA válido; 140 Hz–4 kHz del arco": ["sin DOA;", "lo del arco", "pesa"] };
  let s = "", h = 0;
  G.fases.forEach(([nb, name], i) => {
    const a = X(h), b = X(h + 3 * nb);
    s += box_(c, a + 0.01, 2.2, b - a - 0.02, yB - 2.2 + 0.05, 0.05, K(i % 2 ? "schh" : "scn"));
    lbl[name].forEach((l, j) => (s += tx(c, (a + b) / 2, 2.38 + j * 0.2, l, 9.5, K("onv"), 'text-anchor="middle"')));
    h += 3 * nb;
  });
  for (let n = 0; n <= N; n += 3) s += seg(c, X(n), yB + 0.05, X(n), yB + 0.12, K("outline"), 1.5);
  let dT = "";
  G.obj.forEach((v, n) => (dT += (n ? "L" : "M") + P(c, X(n), Y(v)) + "L" + P(c, X(n + 1), Y(v))));
  s += path_(dT, K("outline"), 2.5, 'stroke-dasharray="6 6"');
  let d = "M" + P(c, X(0), Y(1));
  G.g.forEach((v, n) => (d += "L" + P(c, X(n + 1), Y(v))));
  s += path_(d, K("primary"), 4.5);
  G.g.forEach((v, n) => (s += dot(c, X(n + 1), Y(v), 0.04, K("primary"))));
  for (const [v, l] of [[1, "0 dB"], [0.5, "−6 dB"], [0.1, "−20 dB"]])
    s += tx(c, x0 - 0.06, Y(v) + 0.05, String(v), 9.5, K("onv"), 'font-family="Google Sans Code" text-anchor="end"') + tx(c, x1 + 0.06, Y(v) + 0.05, l, 9.5, K("onv"), 'font-family="Google Sans Code"');
  s += `<clipPath id="cpGate"><rect x="${c.X(x0)}" y="${c.Y(2.2)}" width="${c.S(x1 - x0)}" height="${c.S(yB - 2.0)}"/></clipPath>`;
  return s + `<g clip-path="url(#cpGate)">` + MV("slide", `--d:8s;--tx:${PX_(c.S(x1 - x0))};--ty:0px;${HID}`, seg(c, x0, 2.85, x0, yB + 0.05, K("tertiary"), 2.5)) + "</g>";
}, { anim: 6 });
txt(6.85, 1.92, 5.7, 0.3, [{ t: "compuerta", bold: true, color: C.primary }, { t: " y " }, { t: "objetivo", bold: true, color: C.outline }, { t: " · 12 bloques, un punto por salto (10.7 ms)" }], { size: 11, color: C.onv, anim: 6 });
rect(6.6, 5.75, 6.1, 1.0, C.sch, { r: 0.35, anim: 7 });
txt(6.85, 5.78, 5.7, 0.95, [
  { t: "abre rápido: ", bold: true, color: C.primary }, { t: "g ← 0.5·g + 0.5·obj", font: F.m }, { t: "   0.1 → 0.55 → 0.78 → 0.89", color: C.onv, br: true },
  { t: "cierra despacio: ", bold: true, color: C.tertiary }, { t: "g ← 0.8·g + 0.2·obj", font: F.m }, { t: "   1 → 0.82 → 0.68 → 0.56 → 0.47", color: C.onv },
], { size: 12, color: C.on, valign: "middle", ls: 1.2, anim: 7 });
footer();

// =========================== 17. Diezmado ===========================
slide(`El último paso es el diezmado: bajar la frecuencia de muestreo de 48 a 16 kHz. Diezmar por 3 es quedarse con una de cada tres muestras: el bloque pasa de 1536 a 512 muestras. Arriba, en la animación, las muestras grises se descartan y las azules se quedan.

Pero no se puede descartar así nomás. A 16 kHz, por Nyquist, solo caben frecuencias hasta 8 kHz. Lo que haya por encima no desaparece: se dobla y aparece como un tono falso más bajo. Eso es el aliasing en el tiempo. Abajo se ve con un tono de 10 kHz: muestreado a 16 kHz, los puntos caen exactamente sobre un tono de 6 kHz, que no estaba en el sonido original.

Por eso antes de diezmar va un filtro antialias que quita lo que está por encima de lo que cabe. Es un filtro FIR de 159 coeficientes, con corte en 7 kHz, diseñado como una sinc con ventana de Hamming. FIR quiere decir respuesta finita al impulso: cada muestra de salida es una suma ponderada de las últimas 159 de entrada, y cada peso es un coeficiente.

¿Por qué 16 kHz alcanza? El autoencoder trabaja con bandas hasta unos 7 kHz, y con menos muestras gasta menos cálculo. ¿Y por qué el DOA sí necesita 48 kHz? Por la resolución de los retardos: a 48 kHz una muestra equivale a 7.1 mm de recorrido del sonido, y a 16 kHz serían 21.4 mm. Un lado del arreglo, 14.3 muestras a 48 kHz, quedaría en solo 4.8 a 16 kHz, y el ángulo saldría mucho más grueso.`);
header("Diezmado", "Diezmado ×3: de 48 a 16 kHz");
rect(0.6, 1.85, 7.3, 2.25, C.sch, { r: 0.45, anim: 2 });
svgI("diezmado", 0.7, 1.95, 7.1, 2.05, (c) => {
  const x0 = 1.0, yc = 3.1, f = (x) => 0.7 * Math.sin(TAU * (x - x0) / 3.2) + 0.2 * Math.sin(TAU * (x - x0) / 1.1);
  let s = seg(c, x0, yc, 7.6, yc, K("ov"), 2) + path_(curve(c, x0, 7.6, yc, 0.75, f), K("onv"), 2.5, 'opacity="0.4"');
  for (let i = 0; i < 31; i++) {
    const x = x0 + i * 0.22, y = yc - 0.75 * f(x), keep = i % 3 === 0;
    if (keep) s += seg(c, x, yc, x, y, K("primary"), 3.5) + dot(c, x, y, 0.07, K("primary"));
    else s += MV("glow", `--d:2s;--o0:0.12;--dl:${-(i % 3)}s;`, seg(c, x, yc, x, y, K("outline"), 2.5) + dot(c, x, y, 0.05, K("outline")));
  }
  return s;
}, { anim: 2 });
txt(0.95, 1.98, 6.8, 0.35, "48 kHz → se queda 1 de cada 3 → 16 kHz (1536 → 512 por bloque)", { size: 12, color: C.onv, anim: 3 });
rect(0.6, 4.25, 7.3, 2.5, C.sch, { r: 0.45, anim: 4 });
svgI("fir", 0.7, 4.35, 7.1, 2.3, (c) => {
  const F_ = DAT.fir, x0 = 1.35, x1 = 7.55, yT = 4.75, yB = 6.25, X = (k) => x0 + (k / 24) * (x1 - x0), Y = (db) => yT + (-db / 100) * (yB - yT);
  let s = box_(c, X(8), yT, X(24) - X(8), yB - yT, 0.05, K("tc"), 'opacity="0.45"');
  s += seg(c, x0, yB, x1, yB, K("ov"), 2) + seg(c, x0, yT, x0, yB, K("ov"), 2);
  for (const db of [0, -50, -100]) s += tx(c, x0 - 0.42, Y(db) + 0.05, String(db), 9, K("onv"), 'font-family="Google Sans Code"');
  for (const k of [0, 7, 8, 16, 24]) s += tx(c, X(k) - 0.08, yB + 0.2, String(k), 9, K("onv"), 'font-family="Google Sans Code"');
  let d = "";
  F_.f.forEach((k, i) => (d += (i ? "L" : "M") + P(c, X(k), Y(F_.db[i]))));
  s += path_(d, K("primary"), 4);
  s += seg(c, X(8), yT - 0.05, X(8), yB, K("tertiary"), 2.5, 'stroke-dasharray="6 5"');
  s += dot(c, X(7), Y(F_.db_7k), 0.07, K("on"));
  return s + tx(c, X(8) + 0.12, yT + 0.25, "lo de aquí se doblaría al bajar a 16 kHz", 10, K("otc"));
}, { anim: 4 });
txt(0.95, 4.38, 6.8, 0.35, [{ t: "Respuesta del FIR antialias", bold: true, color: C.on }, { t: ` (dB contra kHz): ${DAT.fir.db_7k} dB en 7 kHz, ${DAT.fir.db_8k} dB en 8 kHz` }], { size: 12, color: C.onv, anim: 5 });
const facts17 = [
  [{ t: "Diezmar: ", bold: true }, { t: "quedarse con 1 de cada 3 muestras." }],
  [{ t: "Aliasing: ", bold: true }, { t: "a 16 kHz solo cabe hasta 8 kHz; lo de arriba se dobla y aparece como un tono falso." }],
  [{ t: "Antialias: ", bold: true }, { t: "antes, un FIR de " }, { t: "159", font: F.m, bold: true }, { t: " coeficientes con corte en 7 kHz (sinc con ventana de Hamming)." }],
  [{ t: "FIR: ", bold: true }, { t: "cada salida es una suma ponderada de las últimas 159 entradas; cada peso es un coeficiente." }],
  [{ t: "Por qué 48 kHz en el DOA: ", bold: true }, { t: "una muestra son 7.1 mm de recorrido; a 16 kHz serían 21.4 mm (un lado: 14.3 → 4.8 muestras)." }],
];
const yy17 = [1.9, 2.4, 3.3, 4.2, 5.1];
facts17.forEach((runs, i) => txt(8.15, yy17[i], 4.55, i === 0 ? 0.45 : 0.85, runs, { size: 13, color: C.on, ls: 1.05, anim: 6 + i }));
txt(8.15, 6.05, 4.55, 0.7, "16 kHz basta para el autoencoder (bandas hasta ~7 kHz).", { size: 13, color: C.onv, ls: 1.05, anim: 11 });
footer();

// =========================== 17b. Autoencoder ===========================
slide(`Al final de la cadena está el autoencoder, que es quien decide si el motor suena raro. Esta presentación es de la cadena de audio, pero conviene ver qué recibe y qué hace.

Recibe el haz ya limpio y diezmado a 16 kHz. Cada 32 ms calcula una trama log-mel: FFT de 1024 muestras, energía agrupada en 64 bandas en escala mel y pasada a decibeles. Toma las últimas 5 tramas, 192 ms de audio, y las junta en 320 números. El recuadro que avanza sobre el espectrograma, que es el haz real del M7 en la prueba con música, es esa ventana de entrada.

La red comprime esos 320 números a un cuello de botella pequeño y luego intenta reconstruirlos. Se entrena solo con sonido normal: aprende a reconstruir bien lo normal y mal lo que nunca ha visto. El error de reconstrucción es el score de anomalía.

En la placa, el log-mel de una trama tarda 195 microsegundos y la red 1.37 milisegundos, unos 4 % de CPU del M7. Un error suelto es ruidoso, así que el score es el promedio de las últimas 32 ventanas, unos 1.25 segundos de retraso; la siguiente diapositiva explica por qué 32.

Hoy la red es la de la prueba con ToyCar: falta entrenarla con grabaciones de los motores.`);
header("Autoencoder", "Lo que hace el autoencoder con el haz");
rect(0.6, 1.85, 5.3, 3.35, C.sch, { r: 0.4, anim: 2 });
txt(0.85, 1.92, 4.9, 0.35, "log-mel del haz del M7 (prueba con música)", { size: 12, color: C.onv, anim: 2 });
svgI("melhaz", 0.7, 2.25, 5.1, 2.9, (c) => {
  const M = DAT.logmel.haz, x0 = 0.9, x1 = 5.65, yT = 2.35, yB = 5.05;
  let s = heat(c, x0, yT, x1 - x0, yB - yT, M, rampMel);
  const fw = (x1 - x0) * (0.192 / 6.0) * 4;          // ventana de 5 tramas (192 ms), ensanchada ×4 para que se vea
  s += `<clipPath id="cpMelH"><rect x="${c.X(x0)}" y="${c.Y(yT)}" width="${c.S(x1 - x0)}" height="${c.S(yB - yT)}"/></clipPath>`;
  return s + `<g clip-path="url(#cpMelH)">` + MV("slide", `--d:8s;--tx:${PX_(c.S(x1 - x0 - fw))};--ty:0px;`, `<rect x="${c.X(x0)}" y="${c.Y(yT)}" width="${c.S(fw)}" height="${c.S(yB - yT)}" fill="none" stroke="${K("tertiary")}" stroke-width="4" rx="6"/>`) + "</g>";
}, { anim: 2 });
{
  const hs = [2.4, 1.8, 1.2, 0.65, 1.2, 1.8, 2.4], cy = 3.55;
  hs.forEach((h, i) => pill(6.1 + i * 0.45, cy - h / 2, 0.3, h, i === 3 ? C.tertiary : C.primary, { anim: 3 + (i < 3 ? 0 : i === 3 ? 1 : 2), fx: { k: "pulseY", s: 0.86, dur: 1, delay: i * 0.12, html: true } }));
  txt(5.9, 4.85, 1.6, 0.3, "comprime", { size: 12, color: C.onv, align: "center", anim: 3 });
  txt(7.35, 4.85, 1.7, 0.3, "reconstruye", { size: 12, color: C.onv, align: "center", anim: 5 });
}
img(9.75, 2.2, 1.5, 1.5, "cookie7_tertiary.png", { anim: 6, fx: { k: "spin", dur: 28 } });
label(9.75, 2.2, 1.5, 1.5, [{ t: "error", size: 20, bold: true, br: true }, { t: "= score", size: 12 }], { color: C.onTertiary, anim: 6 });
txt(9.45, 3.85, 3.25, 1.35, "Entrenado solo con sonido normal: lo normal se reconstruye bien (error bajo); lo nuevo, mal (error alto).", { size: 13, color: C.onv, ls: 1.05, anim: 6 });
[["64 × 5", "bandas mel × tramas (192 ms) = 320 valores", C.pc, C.opc, C.primary],
 ["195 µs + 1.37 ms", "log-mel + red por bloque en el M7 (~4 % CPU)", C.sch, C.onv, C.primary],
 ["N = 32", "score = promedio de 32 ventanas (~1.25 s)", C.tc, C.otc, C.tertiary]].forEach(([big, d, bg, fg, bc], i) => {
  const x = 0.6 + i * 4.1;
  rect(x, 5.4, 3.9, 1.35, bg, { r: 0.4, anim: 7 + i });
  txt(x + 0.25, 5.45, 3.5, 0.6, big, { font: F.h, size: 24, bold: true, color: bc, anim: 7 + i });
  txt(x + 0.25, 6.02, 3.5, 0.65, d, { size: 12, color: fg, ls: 1.05, anim: 7 + i });
});
txt(9.45, 5.05, 3.25, 0.3, "modelo actual: de prueba (ToyCar)", { size: 11, color: C.outline, anim: 6 });
footer();

// =========================== 17b. Precisión contra reacción ===========================
slide(`La diapositiva anterior dijo que el score es el promedio de las últimas 32 ventanas. ¿Por qué 32? Cada 32 ms sale un error de reconstrucción, pero un solo valor es ruidoso. El score es la media de las últimas N ventanas. Más ventanas = score más estable y mejor AUC, pero se tarda más en reaccionar.

Retraso ≈ 32 ms del bloque + 192 ms de las 5 tramas + N × 32 ms + 1.6 ms de cálculo. El cálculo del modelo es menos del 1 % del retraso: lo que manda es N.

Ojo: estos números son del modelo de prueba, el de 64 bandas entrenado sobre ToyCar (1080 clips normales y 1059 con anomalía), no de los motores:
N = 1: 0.26 s, AUC 0.683
N = 8: 0.49 s, AUC 0.711
N = 16: 0.74 s, AUC 0.726
N = 32: 1.25 s, AUC 0.740
N = 64: 2.28 s, AUC 0.758
N = 128: 4.33 s, AUC 0.782

El AUC sube sin un codo claro, pero cada segundo extra rinde menos: de 16 a 32 ventanas gana 0.03 de AUC por segundo, de 32 a 64 solo 0.02 y de 64 a 128 0.01. Por eso se eligió N = 32, unos 1.25 s. Coincide con lo que reporta un autoencoder igual al de MLPerf Tiny.

Si hiciera falta reaccionar antes se pueden usar dos medias: una corta (8 a 16 ventanas) para la advertencia y la de 32 para la anomalía. Una falla provocada en el motor debería ser mucho más clara que las anomalías sutiles de ToyCar; los números se volverán a medir con grabaciones reales.

Nota: el eje del AUC empieza en 0.60 para que se vean las diferencias.`);
header("Autoencoder", "Precisión contra reacción");
txt(0.6, 1.62, 8.6, 0.35, "Promediar más ventanas del score mejora el AUC, pero tarda más en avisar", { size: 16, color: C.onv, anim: 1 });
{
  const rows = [[1, 0.26, 0.683], [8, 0.49, 0.711], [16, 0.74, 0.726], [32, 1.25, 0.740], [64, 2.28, 0.758], [128, 4.33, 0.782]];
  const y0 = 2.55, dy = 0.66, bx = 1.75, bmax = 4.3, ax = 7.25, amax = 1.0;
  txt(0.6, 2.13, 1.0, 0.3, "N", { size: 13, bold: true, color: C.onv, anim: 2 });
  txt(bx, 2.13, 3.0, 0.3, "Retraso total", { size: 13, bold: true, color: C.onv, anim: 2 });
  txt(ax, 2.13, 1.9, 0.3, "AUC (desde 0.60)", { size: 13, bold: true, color: C.onv, anim: 2 });
  rows.forEach(([n, d, auc], i) => {
    const y = y0 + i * dy, hi = n === 32, a = 3 + i;
    if (hi) pill(0.45, y - 0.07, 8.75, 0.6, C.sch, { anim: a });
    txt(0.6, y, 1.1, 0.46, [{ t: "N = " }, { t: String(n), font: F.m }], { size: 15, bold: hi, color: hi ? C.primary : C.on, valign: "middle", anim: a });
    const len = Math.max(0.46, (bmax * d) / 4.33);
    pill(bx, y, len, 0.46, hi ? C.primary : C.schh, { anim: a, grow: true });
    txt(bx + len + 0.12, y, 1.1, 0.46, [{ t: d.toFixed(2), font: F.m }, { t: " s" }], { size: 14, bold: hi, color: hi ? C.primary : C.onv, valign: "middle", anim: a });
    const al = ((auc - 0.6) / 0.2) * amax;
    pill(ax, y + 0.08, al, 0.3, hi ? C.tertiary : C.tc, { anim: a, grow: true });
    txt(ax + al + 0.1, y, 0.85, 0.46, auc.toFixed(3), { font: F.m, size: 14, bold: hi, color: hi ? C.tertiary : C.onv, valign: "middle", anim: a });
  });
  txt(0.6, 6.5, 8.6, 0.3, "Modelo de 64 bandas · ToyCar: 1080 clips normales y 1059 con anomalía", { size: 12, color: C.outline, anim: 9 });
}
rect(9.45, 1.95, 3.25, 4.8, C.pc, { r: 0.6, anim: 9 });
kicker(9.8, 2.3, "Elegido", C.primary, { anim: 9 });
txt(9.8, 2.6, 2.8, 1.0, "N = 32", { font: F.h, size: 46, bold: true, color: C.opc, anim: 9 });
txt(9.8, 3.65, 2.7, 0.9, [{ t: "≈ ", bold: true, size: 22 }, { t: "1.25", font: F.m, bold: true, size: 22 }, { t: " s", bold: true, size: 22, br: true }, { t: "de retraso", size: 16 }], { color: C.opc, anim: 10 });
txt(9.8, 4.65, 2.7, 0.4, [{ t: "AUC ", size: 16 }, { t: "0.740", font: F.m, bold: true, size: 18 }], { color: C.opc, anim: 10 });
txt(9.8, 5.2, 2.65, 1.4, "Después, cada segundo extra rinde cada vez menos. Números del modelo de prueba (ToyCar).", { size: 13, color: C.opc, ls: 1.05, anim: 10 });
footer();

// =========================== 17c. La cadena con música real ===========================
slide(`Así se ve toda la cadena con sonido real. Es la prueba con música de docs/test_gera/turret_opera: la bocina JBL, de frente, tocaba los motores simulados interpretando Turret Opera, y un celular, fuera del arco, ponía otra melodía con ráfagas de ruido. El enfoque era el normal, 90° más o menos 30°, con la máscara por banda hasta 4 kHz y calibrada.

Las tres franjas son espectrogramas log-mel de 6 segundos. Arriba, el archivo que sonó en la bocina. En medio, el que sonó en el celular. Abajo, lo que salió del M7: el haz filtrado a 16 kHz. La alineación entre los tres es aproximada, porque las fuentes no estaban sincronizadas con la grabación.

En el registro de la placa, durante la música el ángulo quedó dentro del arco 66 segundos, fuera 9 y sin fuente clara 25, con mediana de 95°. En promedio, el 67 % de la energía con dirección venía del arco y la compuerta estuvo abierta el 85 % del tiempo. El nivel medio fue de −61.6 dBFS en los micrófonos y −65.9 dBFS en el haz.`);
header("Pruebas reales", "La cadena con música real");
[["motor", "lo que sonó en la bocina (motores simulados, de frente)", C.primary], ["celular", "lo que sonó en el celular (fuera del arco)", C.tertiary], ["haz", "lo que salió del M7 (haz filtrado, 16 kHz)", C.opc]].forEach(([k, lbl, col], i) => {
  const y = 1.85 + i * 1.62;
  rect(0.6, y, 8.4, 1.5, C.sch, { r: 0.35, anim: 2 + i });
  txt(0.85, y + 0.05, 7.9, 0.3, lbl, { size: 12, bold: true, color: col, anim: 2 + i });
  svgI("mel_" + k, 0.7, y + 0.35, 8.2, 1.1, (c) => {
    const x0 = 0.85, x1 = 8.8, yT = y + 0.38, yB = y + 1.4;
    let s = heat(c, x0, yT, x1 - x0, yB - yT, DAT.logmel[k], rampMel);
    s += `<clipPath id="cpMR${i}"><rect x="${c.X(x0)}" y="${c.Y(yT)}" width="${c.S(x1 - x0)}" height="${c.S(yB - yT)}"/></clipPath>`;
    return s + `<g clip-path="url(#cpMR${i})">` + MV("slide", `--d:8s;--tx:${PX_(c.S(x1 - x0))};--ty:0px;${HID}`, seg(c, x0, yT, x0, yB, K("on"), 2.5)) + "</g>";
  }, { anim: 2 + i });
});
txt(0.6, 6.7, 8.4, 0.3, "log-mel de 6 s de cada archivo; alineación aproximada", { size: 11, color: C.outline, anim: 5 });
rect(9.25, 1.85, 3.45, 4.75, C.pc, { r: 0.45, anim: 6 });
txt(9.5, 1.95, 3.0, 0.35, "Registro de la placa", { size: 15, bold: true, color: C.opc, anim: 6 });
[[["66", " s"], "dentro del arco (9 s fuera, 25 s sin fuente)"], [["95", "°"], "ángulo mediano"], [["85", " %"], "del tiempo con la compuerta abierta"], [["67", " %"], "de lo que tiene dirección venía del arco"]].forEach(([[n, u], d], i) => {
  const y = 2.4 + i * 1.02;
  txt(9.5, y, 3.0, 0.5, [{ t: n, font: F.m }, { t: u }], { size: 22, bold: true, color: C.primary, anim: 7 + i });
  txt(9.5, y + 0.48, 3.0, 0.5, d, { size: 12, color: C.opc, ls: 1.0, anim: 7 + i });
});
footer();

// =========================== 18. Prueba 1 ===========================
// Barras de separación (dB) con cero en x0; valores negativos hacia la izquierda.
function sepChart(rows, cols, { x0 = 4.15, scale = 0.135, y0 = 2.35, dy = 0.6, aBase = 3 } = {}) {
  line(x0, y0 - 0.15, x0, y0 + rows.length * dy - 0.1, C.outline, 1.5, { anim: 2 });
  rows.forEach(([lbl, ...vals], i) => {
    const y = y0 + i * dy, a = aBase + i;
    txt(0.6, y, 2.0, 0.5, lbl, { font: F.m, size: 12, color: C.on, valign: "middle", anim: a });
    vals.forEach((v, k) => {
      const yy = y + 0.04 + k * 0.23, w = Math.max(0.05, Math.abs(v) * scale), x = v >= 0 ? x0 : x0 - w;
      pill(x, yy, w, 0.19, cols[k], { anim: a, grow: v >= 0 });
      const tx_ = v >= 0 ? x0 + w + 0.08 : x0 - w - 0.75;
      txt(tx_, yy - 0.06, 0.7, 0.3, (v > 0 ? "" : "") + v.toFixed(1), { font: F.m, size: 11, color: cols[k] === C.ov ? C.onv : C.on, align: v >= 0 ? "left" : "right", anim: a });
    });
  });
}
slide(`Primera prueba real, en docs/test_gera: dos fuentes sonando al mismo tiempo, cada una con un tono distinto. De frente, a 90° y dentro del arco, una bocina JBL a un metro. Atrás, a 270° y fuera del arco, un celular. El arco era 90° más o menos 30°. En ese momento la máscara decidía por banda hasta 6 kHz.

Para cada tono se mide su nivel en los micrófonos y en la salida del M7, el haz filtrado a 16 kHz. La separación es cuánto más baja el tono de atrás que el de frente: lo ideal es que el de frente pase entero y la separación sea lo más alta posible. La gráfica compara antes de calibrar, en gris, y después, en azul.

Hasta 1.3 kHz ya funcionaba: lo de atrás bajaba de 26 a 34 dB, sonando al mismo tiempo que lo de frente, y la calibración no lo cambia.

En 2.5 y 3.5 kHz la calibración lo arregla. Con 2.5 kHz de frente y 3.5 kHz atrás, la separación pasó de −7.1 dB, es decir al revés, a 21.2 dB. Con 3.5 kHz de frente y 2.5 kHz atrás, de 2.8 a 23.6 dB.

Quedaron mal 1.8 y 4.5 kHz desde atrás, que se colaban, y 5 kHz de frente, que se cortaba. En esas bandas la calibración tuvo poca coherencia, porque el ruido de la bocina rebotaba en la sala.`);
header("Pruebas reales", "Prueba 1: antes y después de calibrar");
txt(0.6, 1.75, 8.6, 0.35, [{ t: "Separación (dB)", bold: true, color: C.on }, { t: " · " }, { t: "antes", bold: true, color: C.outline }, { t: " · " }, { t: "después de calibrar", bold: true, color: C.primary }, { t: " · frente (90°) + atrás (270°), a la vez" }], { size: 12, color: C.onv, anim: 2 });
sepChart([
  ["700 + 1100", 34.1, 33.8], ["1000 + 1300", 27.7, 28.2], ["1500 + 1800", 0.6, 3.6], ["2500 + 3500", -7.1, 21.2],
  ["3500 + 2500", 2.8, 23.6], ["3000 + 4500", -6.7, 3.2], ["5000 + 6000", 12.1, 18.7],
], [C.ov, C.primary]);
txt(0.6, 6.55, 3.5, 0.3, "tonos en Hz: frente + atrás", { size: 11, color: C.outline, anim: 2 });
rect(9.35, 1.85, 3.35, 4.9, C.sch, { r: 0.45, anim: 10 });
txt(9.6, 1.98, 2.9, 0.85, [{ t: "−7.1 → 21.2", font: F.m, bold: true, size: 20, color: C.primary, br: true }, { t: "dB · 2.5 kHz de frente, 3.5 atrás", size: 12 }], { color: C.on, ls: 1.05, anim: 10 });
txt(9.6, 2.95, 2.9, 0.85, [{ t: "2.8 → 23.6", font: F.m, bold: true, size: 20, color: C.primary, br: true }, { t: "dB · 3.5 kHz de frente, 2.5 atrás", size: 12 }], { color: C.on, ls: 1.05, anim: 11 });
txt(9.6, 3.95, 2.9, 1.0, "Hasta ~1.3 kHz ya separaba 26–34 dB; la calibración no lo cambia.", { size: 12, color: C.onv, ls: 1.05, anim: 12 });
txt(9.6, 4.95, 2.9, 1.6, "Quedan mal: 1.8 y 4.5 kHz de atrás se cuelan y 5 kHz de frente se corta (poca coherencia: rebotes).", { size: 12, color: C.onv, ls: 1.05, anim: 13 });
footer();

// =========================== 19. Pruebas 2 y 3 ===========================
slide(`Segunda y tercera prueba, con las fuentes muy cerca de los micrófonos: la JBL pegada al micrófono 2, adelante a la derecha, y el celular pegado al 3, atrás a la izquierda. La placa ubicó a la JBL en 124° y al celular en 315 a 318°, así que el enfoque se puso en 125°. La calibración se repitió con la bocina en su lugar nuevo: coherencia media 0.80 y 677 de 756 pares-bin corregidos. Con la bocina tan cerca el frente ya no llega plano: la calibración absorbe esa curvatura, y solo vale para esa posición.

Resultado de la segunda prueba: hasta 1.8 kHz separa de 30 a 35 dB, cuando en la primera, a 1.8 kHz, no separaba nada. En esa prueba también se probó suavizar la decisión entre bandas vecinas: parpadeaba menos, pero la separación empeoró en dos de los pares de tonos, así que se quitó.

La tercera prueba compara la máscara por banda hasta 6 kHz, en gris, contra hasta 4 kHz, en azul. Con 5 y 6 kHz, hasta 6 kHz separaba al revés, −10.6 dB; con el límite en 4 kHz queda neutro, 0.5 dB: la compuerta trata igual a las dos fuentes. Es mejor no separar que separar al revés.

Ojo con 3 a 3.5 kHz: entre corridas las mediciones varían unos ±6 dB por la sala y el ruido. Por ejemplo, 3.5 más 2.5 kHz estaba bajo 4 kHz en ambos casos y aun así pasó de 6.1 a 0.0 dB. Lo firme es esto: hasta unos 2.5 kHz separa de 18 a 35 dB con dos fuentes sonando a la vez.

El costo: el procesamiento de audio de cada bloque usa 26 % del M7; antes de la máscara nueva eran 21 %.`);
header("Pruebas reales", "Pruebas 2 y 3: cerca y hasta 4 kHz");
txt(0.6, 1.75, 8.6, 0.35, [{ t: "Separación (dB)", bold: true, color: C.on }, { t: " · máscara por banda " }, { t: "hasta 6 kHz", bold: true, color: C.outline }, { t: " · " }, { t: "hasta 4 kHz", bold: true, color: C.primary }, { t: " · JBL en M2 + celular en M3" }], { size: 12, color: C.onv, anim: 2 });
sepChart([
  ["700 + 1100", 34.6, 35.0], ["1000 + 1300", 33.2, 32.1], ["1500 + 1800", 31.2, 31.2], ["2500 + 3500", 18.0, 18.4],
  ["3500 + 2500", 6.1, 0.0], ["3000 + 4500", 17.1, -1.7], ["5000 + 6000", -10.6, 0.5],
], [C.ov, C.primary]);
txt(0.6, 6.55, 3.5, 0.3, "tonos en Hz: JBL + celular", { size: 11, color: C.outline, anim: 2 });
rect(9.35, 1.85, 3.35, 4.9, C.sch, { r: 0.45, anim: 10 });
txt(9.6, 1.98, 2.9, 0.9, [{ t: "18–35 dB", font: F.m, bold: true, size: 22, color: C.primary, br: true }, { t: "lo firme: hasta ~2.5 kHz, dos fuentes a la vez", size: 12 }], { color: C.on, ls: 1.05, anim: 10 });
txt(9.6, 3.05, 2.9, 0.75, "Cerca de M2 y M3: hasta 1.8 kHz separa 30–35 dB.", { size: 12, color: C.onv, ls: 1.05, anim: 11 });
txt(9.6, 3.8, 2.9, 0.95, "Arriba de 4 kHz ya no separa al revés (5 + 6 kHz: −10.6 → 0.5 dB).", { size: 12, color: C.onv, ls: 1.05, anim: 12 });
txt(9.6, 4.75, 2.9, 0.75, "3–3.5 kHz: ±6 dB entre corridas.", { size: 12, color: C.onv, ls: 1.05, anim: 13 });
txt(9.6, 5.4, 2.9, 1.25, "Descartado: suavizar entre bandas vecinas (menos parpadeo, peor separación en dos pares).", { size: 12, color: C.outline, ls: 1.05, anim: 14 });
footer();

// =========================== 20. Simulación (referencia) ===========================
slide(`Como referencia, la prueba en la PC, test_host, que simula micrófonos ideales con retardos exactos y sin calibración.

Un tono de 700 Hz de frente y otro de 1100 Hz desde atrás, sonando a la vez: el de frente pasa entero y el de atrás baja 27 dB. Con 2.5 kHz de frente y 3.5 kHz desde atrás, el de atrás baja 20.2 dB. Con 3.8 kHz a 80° y 3.2 kHz a 200°, el de fuera baja 22.0 dB. Un tono de 3 kHz solo desde atrás baja unos 23 dB. El DOA tuvo un error máximo de 1.79 grados.

Y la primera medición en la placa, todavía con la máscara anterior: un sonido desde 148° salió 22 dB más bajo en el haz que en los micrófonos.

La diferencia entre la simulación y las pruebas reales, sobre todo arriba de 2.5 kHz, es justamente lo que no se simula: la posición real de los micrófonos, los rebotes de la sala y el campo cercano. Por eso hacen falta la calibración y el límite de 4 kHz.`);
header("Resultados", "En simulación (referencia)");
const tiles20 = [
  ["−27 dB", "700 Hz de frente + 1100 Hz desde atrás, a la vez", C.pc, C.opc, C.primary],
  ["−20.2 dB", "2.5 kHz de frente + 3.5 kHz desde atrás", C.sch, C.onv, C.primary],
  ["−22.0 dB", "3.8 kHz a 80° + 3.2 kHz a 200°", C.sch, C.onv, C.primary],
  ["−23 dB", "3 kHz solo desde atrás", C.sch, C.onv, C.primary],
  ["1.79°", "error máximo del DOA", C.sch, C.onv, C.primary],
  ["−22 dB", "en la placa, máscara anterior: sonido desde 148°", C.tertiary, C.onTertiary, C.onTertiary],
];
tiles20.forEach(([big, d, bg, fg, bc], i) => {
  const x = 0.6 + (i % 3) * 4.1, y = 1.85 + Math.floor(i / 3) * 2.3, a = 2 + i;
  rect(x, y, 3.9, 2.1, bg, { r: i === 5 ? 0.8 : 0.45, anim: a });
  txt(x + 0.3, y + 0.2, 3.4, 0.85, big, { font: F.h, size: 38, bold: true, color: bc, anim: a });
  txt(x + 0.3, y + 1.1, 3.4, 0.85, d, { size: 14, color: fg, ls: 1.05, anim: a });
});
txt(0.6, 6.5, 12.1, 0.35, "test_host: micrófonos ideales, retardos exactos, sin calibración", { size: 12, color: C.outline, anim: 8 });
footer();

// =========================== 21. ¿Las fallas caen debajo de 4 kHz? ===========================
// Sin GIF ni animaciones continuas: solo formas nativas con entradas.
slide(`Una pregunta natural después de ver que la máscara solo decide por banda hasta 4 kHz: ¿se pierde la información de las fallas? Casi toda cae debajo de 4 kHz.

La nota de un motor a pasos es su frecuencia de pasos, y el firmware de la SKR Pico la limita a 30–1500 Hz. Cada paso es un golpe corto, así que también hay armónicos más arriba.

En el sonido simulado de Turret Opera, contando la energía hasta 8 kHz, se reparte así: 68 % entre 0 y 1 kHz, 21.5 % entre 1 y 2 kHz, 6.8 % entre 2 y 4 kHz y 3.7 % entre 4 y 8 kHz. Es decir, cerca del 96 % está debajo de 4 kHz.

Dónde se nota cada falla: el desafinado mueve la fundamental, entre 30 y 1500 Hz. El paso irregular agrega bandas laterales alrededor de la nota y sus armónicos, sobre todo debajo de 4 kHz. El patinado, cuando el motor pierde pasos, suena a raspado y golpeteo, con resonancias del motor y la caja de cientos de Hz. El diente roto es un golpe periódico a ritmo bajo con energía en toda la banda, también arriba de 4 kHz. Y con stealthChop el motor casi deja de sonar: baja todo el espectro.

Arriba de 4 kHz el sonido no se pierde: decide la compuerta. Si el motor es lo que domina y está en el arco, sus agudos pasan completos al autoencoder, que usa log-mel hasta 8 kHz. Lo que falta ahí es separarlo de otra fuente que suene al mismo tiempo.

La conclusión: la información de las fallas cae sobre todo donde el filtro funciona mejor. Debajo de 1 kHz quita la interferencia, y entre 1 y 4 kHz la reduce a la mitad.

Ojo: esto es una deducción a partir de cómo suena cada falla y de la simulación. Falta confirmarla grabando cada falla con los motores reales y comparando sus espectros con el sonido normal.`);
txt(0.6, 0.62, 12.1, 0.9, "¿Las fallas de los motores caen debajo de 4 kHz?", { font: F.h, size: 34, bold: true, anim: 1 });
rect(0.6, 1.75, 5.7, 3.35, C.sch, { r: 0.45, anim: 2 });
txt(0.85, 1.85, 5.3, 0.35, "Energía del sonido simulado (Turret Opera, hasta 8 kHz)", { size: 12, color: C.onv, anim: 2 });
txt(2.25, 2.3, 3.9, 0.5, [{ t: "≈ ", bold: true, size: 20, color: C.primary }, { t: "96", font: F.m, bold: true, size: 20, color: C.primary }, { t: " %", bold: true, size: 20, color: C.primary }, { t: "  debajo de 4 kHz", bold: true, size: 15 }], { color: C.on, anim: 3 });
[["0–1 kHz", 68], ["1–2 kHz", 21.5], ["2–4 kHz", 6.8], ["4–8 kHz", 3.7]].forEach(([lbl, v], i) => {
  const x = 0.95 + i * 1.3, base = 4.55, h = Math.max(0.06, (v / 68) * 2.0), hi = i < 3, a = 4 + i;
  rect(x, base - h, 0.95, h, hi ? C.primary : C.tc, { r: Math.min(0.12, h / 2), anim: a });
  txt(x - 0.15, base - h - 0.38, 1.25, 0.34, [{ t: String(v), font: F.m }, { t: " %" }], { size: 14, bold: true, color: hi ? C.on : C.otc, align: "center", anim: a });
  txt(x - 0.15, base + 0.06, 1.25, 0.3, lbl, { font: F.m, size: 12, color: C.onv, align: "center", anim: a });
});
line(0.85, 4.55, 6.05, 4.55, C.outline, 1.5, { anim: 4 });
txt(6.55, 1.75, 6.15, 0.55, "La nota es la frecuencia de pasos (30–1500 Hz en la SKR Pico); cada paso es un golpe corto, con armónicos más arriba.", { size: 12, color: C.onv, ls: 1.05, anim: 8 });
txt(6.55, 2.3, 6.15, 0.35, "Dónde se nota cada falla", { size: 15, bold: true, anim: 8 });
[
  ["Desafinado", "mueve la fundamental: 30–1500 Hz", "< 4 kHz", C.pc, C.opc],
  ["Paso irregular", "bandas laterales de la nota y sus armónicos", "< 4 kHz", C.pc, C.opc],
  ["Patinado", "resonancias del motor y la caja (cientos de Hz)", "< 4 kHz", C.pc, C.opc],
  ["Diente roto", "golpe periódico de banda ancha, también arriba de 4 kHz", "toda la banda", C.tc, C.otc],
  ["stealthChop", "casi silencio: baja todo el espectro", "baja todo", C.schh, C.on],
].forEach(([n, d, chip, bg, fg], i) => {
  const y = 2.7 + i * 0.48, a = 9 + i;
  txt(6.55, y, 1.85, 0.44, n, { size: 13, bold: true, valign: "middle", anim: a });
  txt(8.4, y, 3.0, 0.44, d, { size: 12, color: C.onv, valign: "middle", ls: 1.0, anim: a });
  pill(11.45, y + 0.05, 1.25, 0.34, bg, { anim: a });
  label(11.45, y + 0.05, 1.25, 0.34, chip, { size: 11, bold: true, color: fg, anim: a });
});
rect(0.6, 5.3, 6.0, 1.15, C.tc, { r: 0.4, anim: 14 });
txt(0.9, 5.36, 5.45, 1.03, [{ t: "Arriba de 4 kHz decide la compuerta: ", bold: true }, { t: "si el motor domina y está en el arco, sus agudos pasan completos al autoencoder (log-mel hasta 8 kHz). Falta separarlo de otra fuente simultánea." }], { size: 13, color: C.otc, valign: "middle", ls: 1.05, anim: 14 });
rect(6.75, 5.3, 5.95, 1.15, C.pc, { r: 0.4, anim: 15 });
txt(7.05, 5.36, 5.4, 1.03, [{ t: "Conclusión: ", bold: true }, { t: "las fallas caen sobre todo donde el filtro funciona mejor. Debajo de 1 kHz quita la interferencia; entre 1 y 4 kHz la reduce a la mitad." }], { size: 13, color: C.opc, valign: "middle", ls: 1.05, anim: 15 });
txt(0.6, 6.55, 12.1, 0.32, "Deducción hecha con la simulación; falta confirmarla grabando los motores reales.", { size: 12, color: C.outline, anim: 16 });
footer();

// =========================== 19–20. Glosario ===========================
const glos = [
  ["Aliasing", "frecuencia por encima de Nyquist que, al muestrear, aparece disfrazada de otra más baja."],
  ["Aliasing espacial", "lo mismo en el espacio: con micrófonos a más de media λ, dos direcciones dan la misma señal."],
  ["Antialias", "filtro que quita lo que no cabe antes de bajar la frecuencia de muestreo."],
  ["Autoencoder", "red que comprime y reconstruye su entrada; el error de reconstrucción es el score."],
  ["Beamforming", "combinar varios micrófonos para escuchar mejor en una dirección."],
  ["Bin (banda)", "cada frecuencia que entrega la FFT; separadas fs / N."],
  ["Calibración de fase", "medir la fase real de cada par con ruido desde una dirección conocida y guardar la diferencia con la ideal para corregirla."],
  ["Campo cercano", "fuente tan cerca que el frente de onda llega curvo y no plano."],
  ["Coherencia", "qué tan estable es la fase de un par de una trama a otra (0 a 1)."],
  ["Compuerta", "una sola ganancia por salto (10.7 ms), de 0.1 a 1, para las bandas que la máscara no decide: < 140 Hz y > 4 kHz."],
  ["dB", "decibel: 10·log₁₀ de una razón de potencias; −20 dB = una décima de la amplitud."],
  ["dBFS", "dB respecto al máximo que el sistema puede representar (0 dBFS)."],
  ["Delay-and-sum", "retrasar cada micrófono para alinear lo del enfoque y promediar."],
  ["Diezmado", "bajar la frecuencia de muestreo quedándose con 1 de cada N muestras."],
  ["Dirección candidata", "cada una de las 36 direcciones (cada 10°) que la máscara prueba en cada banda."],
  ["DMA", "copia datos a la memoria sin usar el procesador."],
  ["DOA", "dirección de llegada: de qué ángulo viene el sonido dominante."],
  ["Fase", "en qué punto del ciclo va una onda (360° = un ciclo)."],
  ["FFT", "transformada rápida de Fourier: de muestras en el tiempo a espectro."],
  ["FIR", "filtro cuya salida es una suma ponderada de las últimas entradas; cada peso es un coeficiente."],
  ["GCC", "correlación cruzada generalizada: Xᵢ · Xⱼ* por bin, para medir el retardo de un par."],
  ["I2S / SAI", "protocolo de audio digital / periférico del STM32 que lo recibe."],
  ["Log-mel", "energía por bandas en escala mel (como oímos), en decibeles: la entrada del autoencoder."],
  ["Longitud de onda (λ)", "lo que mide un ciclo en el aire: λ = c / f."],
  ["Máscara", "ganancia por banda: 1 si la banda viene del arco, 0.1 si no."],
  ["Muestra", "valor de la señal medido en un instante."],
  ["Nyquist", "la mitad de la frecuencia de muestreo: lo máximo que se puede representar."],
  ["Onda plana", "frentes rectos y paralelos de una fuente lejana."],
  ["Ondas estacionarias", "máximos y mínimos fijos que forman los rebotes de un tono en una sala."],
  ["Overlap-add", "reconstruir sumando ventanas traslapadas después de la STFT inversa."],
  ["Par de micrófonos", "dos micrófonos cuyo retardo se compara; 4 micrófonos forman 6 pares."],
  ["Patrón polar", "cuánto deja pasar el haz según la dirección de llegada, a una frecuencia."],
  ["PHAT", "dividir cada bin entre su magnitud: solo queda la fase."],
  ["Respuesta en frecuencia", "cuánto deja pasar un filtro cada frecuencia, en dB."],
  ["Retardo", "cuánto después llega el sonido a un micrófono que a otro."],
  ["SRP-PHAT", "probar los 360 ángulos sumando el GCC-PHAT de los 6 pares; el máximo es el DOA."],
  ["SRP-PHAT por bin", "lo mismo dentro de una sola banda: los 6 pares votan por cada dirección candidata."],
  ["STFT", "FFT de trozos traslapados: el espectro a lo largo del tiempo."],
  ["Ventana (Hann)", "campana que lleva a cero los bordes del trozo antes de la FFT."],
];
for (let part = 0; part < 2; part++) {
  slide(part === 0
    ? `Glosario, primera parte: los términos de la presentación en orden alfabético, de aliasing a FIR. Sirve como referencia rápida al repasar; cada término se explicó con un dibujo la primera vez que apareció.`
    : `Glosario, segunda parte: de GCC a ventana. Con esto se cierra la cadena de audio: captura, DOA con SRP-PHAT, beamforming, máscara por dirección con compuerta y diezmado a 16 kHz.`);
  header("Glosario", part === 0 ? "Glosario (1 de 2)" : "Glosario (2 de 2)");
  const items = part === 0 ? glos.slice(0, 20) : glos.slice(20);
  items.forEach(([t, d], i) => {
    const col = i < 10 ? 0 : 1, row = i % 10, x = 0.6 + col * 6.15, y = 1.62 + row * 0.505;
    txt(x, y, 5.95, 0.5, [{ t: t + ": ", bold: true, color: C.primary }, { t: d }], { size: 12, color: C.on, ls: 1.0, anim: 2 + Math.min(row, 9) });
  });
  img(11.85, 0.45, 0.85, 0.85, part === 0 ? "cookie9_pc.png" : "clover_sc.png", { anim: 1, fx: { k: "spin", dur: part === 0 ? 36 : 32 } });
  footer();
}

// Barra de avance (pista ov, relleno primary) en las diapositivas con pie, bajo el texto del pie
deck.forEach((s, i) => {
  if (!s.progress) return;
  const x = 0.6, w = W - 1.2, y = 7.33, h = 0.05;
  s.items.push({ t: "rect", x, y, w, h, fill: C.ov, r: h / 2 },
    { t: "rect", x, y, w: w * (i + 1) / deck.length, h, fill: C.primary, r: h / 2 });
});

// ============================ salida PPTX ============================
// El nombre lleva el grupo de entrada y el índice del elemento, para encontrarlo en el XML.
const nm = (o, i) => (o.anim ? `anim${o.anim}_` : "") + `it${i}`;
const { L: GL2, renderGif } = require("./gifs");
const { execFileSync: EFS } = require("child_process");
// SVG -> PNG al doble de resolución con rsvg-convert (fuentes de ../fuentes)
function renderPng(name, o) {
  const dir = path.join(process.env.RAYMOD_TMP || require("os").tmpdir(), "raymod-dsp-png");
  fs.mkdirSync(dir, { recursive: true });
  const Wp = o.w * 144, Hp = o.h * 144;
  const c = { X: (v) => (v - o.x) * 144, Y: (v) => (v - o.y) * 144, S: (v) => v * 144 };
  const svgf = path.join(dir, name + ".svg"), png = path.join(dir, name + ".png");
  fs.writeFileSync(svgf, `<svg xmlns="http://www.w3.org/2000/svg" width="${Wp * 2}" height="${Hp * 2}" viewBox="0 0 ${Wp} ${Hp}">${o.draw(c)}</svg>`);
  const conf = path.join(dir, "fonts.conf");
  fs.writeFileSync(conf, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><dir>${FONTS}</dir></fontconfig>`);
  EFS("rsvg-convert", ["-o", png, svgf], { env: { ...process.env, FONTCONFIG_FILE: conf } });
  return png;
}
const ANIM = path.join(OUT, "animados");
const COOK = {
  "cookie12_pc.png": { n: 12, a: 0.09, color: C.pc, k: 590 / 600 }, "cookie9_primary.png": { n: 9, a: 0.12, color: C.primary, k: 392 / 400 },
  "cookie9_pc.png": { n: 9, a: 0.12, color: C.pc, k: 392 / 400 }, "cookie7_tertiary.png": { n: 7, a: 0.14, color: C.tertiary, k: 294 / 300 },
  "clover_sc.png": { n: 4, a: 0.22, color: C.sc, k: 392 / 400, rot0: Math.PI / 4 },
};
const ICON = { "ic_mic.png": ["mic", C.onPrimary], "ic_vibration.png": ["vibration", C.onTertiary], "ic_bolt_l.png": ["bolt", C.opc] };
const pickLoop = (period) => [2, 4, 8].find((L) => Math.abs(L / period - Math.round(L / period)) < 1e-6) || 8;
// Lo que se mueve en el HTML pasa al .pptx como GIF en bucle, en la misma posición y tamaño.
function autoGif(o, name) {
  const bg = o.bg || C.surface, f = o.fx;
  if (o.t === "img" && o.special === "polar")
    return { name, x: o.x, y: o.y, w: o.w, h: o.h, bg, loop: 2, fps: 20, layers: [
      GL2.image({ file: path.join(G, "polar_base.png"), x: o.x, y: o.y, w: o.w, h: o.h }),
      GL2.polarWaves({ x: o.x, y: o.y, w: o.w, cIn: C.primary, cOut: C.outline })] };
  if (!f || f.html) return null;
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  if (o.t === "img" && COOK[o.file] && f.k === "spin") {
    const c = COOK[o.file], d = o.w * c.k;
    if (o.morph) return { name, x: o.x, y: o.y, w: o.w, h: o.h, bg, loop: 8, fps: 12, layers: [GL2.morph({ cx, cy, d, color: o.morph, spin: f.dir || 1 })] };
    return { name, x: o.x, y: o.y, w: o.w, h: o.h, bg, loop: c.n === 4 ? 8 : 4, fps: c.n === 4 ? 12 : 15,
      layers: [GL2.cookie({ cx, cy, d, n: c.n, a: c.a, color: c.color, rot0: c.rot0, spin: f.dir || 1 })] };
  }
  if (o.t === "img" && ICON[o.file]) {
    const [icn, color] = ICON[o.file], p = o.w * 0.2;
    const box = { name, x: o.x - p, y: o.y - p, w: o.w + 2 * p, h: o.h + 2 * p, bg, fps: 20 };
    if (f.k === "shake") return { ...box, loop: f.dur, layers: [GL2.icon({ name: icn, cx, cy, size: o.w, color, shake: { cycles: 1 } })] };
    const per = 2 * f.dur, loop = pickLoop(per);
    return { ...box, loop, layers: [GL2.icon({ name: icn, cx, cy, size: o.w, color, pulse: { s: f.s, cycles: loop / per, phase: -(f.delay || 0) / per } })] };
  }
  if (o.t === "ell" && f.k === "float") {
    const dx = (f.dx || 0) * 1.12, dy = (f.dy || 0) * 1.12, p = 0.03, loop = pickLoop(f.dur);
    const x0 = o.x + Math.min(0, dx) - p, y0 = o.y + Math.min(0, dy) - p;
    return { name, x: x0, y: y0, w: o.w + Math.abs(dx) + 2 * p, h: o.h + Math.abs(dy) + 2 * p, bg, loop, fps: 15,
      layers: [GL2.circle({ cx, cy, d: o.w, color: o.fill, float: { dx: f.dx, dy: f.dy, cycles: loop / f.dur, phase: -(f.delay || 0) / f.dur } })] };
  }
  if (o.t === "ell" && f.k === "pulse") {
    const p = (o.w * (f.s - 1)) / 2 + 0.03, per = 2 * f.dur, loop = pickLoop(per);
    const layers = [GL2.circle({ cx, cy, d: o.w, color: o.fill, pulse: { s: f.s, cycles: loop / per, phase: -(f.delay || 0) / per } })];
    if (o.num) layers.push(GL2.text({ cx, cy, text: o.num, font: F.m, size: 22, color: C.onPrimary }));
    return { name, x: o.x - p, y: o.y - p, w: o.w + 2 * p, h: o.h + 2 * p, bg, loop, fps: 20, layers };
  }
  if (o.t === "ell" && f.k === "travel") {
    const dx = f.dx || 0, dy = f.dy || 0, loop = pickLoop(f.dur);
    return { name, x: o.x + Math.min(0, dx), y: o.y + Math.min(0, dy), w: o.w + Math.abs(dx), h: o.h + Math.abs(dy), bg, loop, fps: 20,
      layers: [GL2.travel({ x0: cx, y0: cy, x1: cx + dx, y1: cy + dy, d: o.w, color: o.fill, cycles: loop / f.dur, phase: -(f.delay || 0) / f.dur })] };
  }
  if (o.t === "rect" && f.k === "pulseY") {
    const per = 2 * f.dur, loop = pickLoop(per);
    return { name, x: o.x, y: o.y, w: o.w, h: o.h, bg, loop, fps: 20,
      layers: [GL2.rect({ x: o.x, y: o.y, w: o.w, h: o.h, color: o.fill, pulseY: { s: f.s, cycles: loop / per, phase: -(f.delay || 0) / per } })] };
  }
  if (o.t === "rect" && f.k === "pulseX") {
    const per = 2 * f.dur, loop = pickLoop(per);
    return { name, x: o.x, y: o.y, w: o.w * f.s, h: o.h, bg, loop, fps: 15,
      layers: [GL2.rect({ x: o.x, y: o.y, w: o.w, h: o.h, color: o.fill, pulseX: { s: f.s, cycles: loop / per } })] };
  }
  if (o.t === "rect" && f.k === "morphR")
    return { name, x: o.x, y: o.y, w: o.w, h: o.h, bg, loop: 8, fps: 12, layers: [GL2.morphRect({ x: o.x, y: o.y, w: o.w, h: o.h, r: o.r, color: o.fill })] };
  throw new Error("sin GIF para " + name + " " + o.t + " " + f.k);
}
const placed = []; // lo que quedó en cada diapositiva del .pptx, para la réplica de verificación
async function writePptx(file) {
  const pres = new pptxgen();
  pres.layout = "LAYOUT_WIDE";
  pres.title = "La cadena de audio, paso a paso (RAY-MOD)";
  pres.theme = { headFontFace: F.h, bodyFontFace: F.b };
  for (const [si, s] of deck.entries()) {
    const sl = pres.addSlide();
    placed[si] = [];
    sl.background = { color: C.surface };
    s.items.forEach((o, i) => {
      const objectName = nm(o, i);
      if (o.pptx === false) return;
      const base = o.file ? o.file.replace(".png", "") : o.special || o.t;
      if (o.t === "svg") {            // diagrama fijo como PNG (sin GIF: Canva no los conserva y el usuario no los quiere)
        const file = renderPng(`s${String(si + 1).padStart(2, "0")}_${o.name}`, o, base);
        sl.addImage({ path: file, x: o.x, y: o.y, w: o.w, h: o.h, objectName, altText: o.name });
        placed[si].push({ t: "img", x: o.x, y: o.y, w: o.w, h: o.h, src: file });
        return;
      }
      placed[si].push(o);
      if (o.t === "rect" || o.t === "ell") {
        const opts = { x: o.x, y: o.y, w: o.w, h: o.h, objectName,
          fill: o.fill ? { color: o.fill } : { type: "none" },
          line: o.line ? { color: o.line, width: o.lw || 1, dashType: o.dash || "solid" } : { type: "none" } };
        let shape = pres.ShapeType.rect;
        if (o.t === "ell") shape = pres.ShapeType.ellipse;
        else if (o.r) { shape = pres.ShapeType.roundRect; opts.rectRadius = Math.min(o.r, Math.min(o.w, o.h) / 2); }
        sl.addShape(shape, opts);
      } else if (o.t === "img") {
        sl.addImage({ path: path.join(G, o.file), x: o.x, y: o.y, w: o.w, h: o.h, objectName, altText: o.file.replace(".png", "") });
      } else if (o.t === "line") {
        const x = Math.min(o.x1, o.x2), y = Math.min(o.y1, o.y2), w = Math.abs(o.x2 - o.x1), h = Math.abs(o.y2 - o.y1);
        sl.addShape(pres.ShapeType.line, { x, y, w, h, objectName, flipV: (o.x2 - o.x1) * (o.y2 - o.y1) < 0,
          line: { color: o.color, width: o.lw, dashType: o.dash || "solid" } });
      } else if (o.t === "text") {
        const runs = o.runs.map((r, k) => ({
          text: o.caps ? r.t.toUpperCase() : r.t,
          options: { fontFace: r.font || o.font, fontSize: r.size || o.size, color: r.color || o.color,
            bold: r.bold ?? o.bold, breakLine: !!r.br && k < o.runs.length - 1,
            ...(r.bullet ? { bullet: { characterCode: "25CF", indent: 18 }, paraSpaceAfter: o.para || 0 } : {}) },
        }));
        sl.addText(runs, { x: o.x, y: o.y, w: o.w, h: o.h, margin: 0, isTextBox: true, fit: "none", objectName,
          align: o.align, valign: o.valign, lineSpacingMultiple: o.ls, charSpacing: o.cs, wrap: true });
      }
    });
    sl.addNotes(s.notes);
  }
  await pres.writeFile({ fileName: file });
}

// Entradas (fade escalonado, "con la anterior") + énfasis en bucle hasta el final de la diapositiva
// (giro, crecer/encoger, rutas de movimiento de ida y vuelta) + transición de desvanecido.
const NATIVE_EMPH = true; // sin GIF: lo que gira o flota usa los énfasis nativos de PowerPoint
function timingXml(slideXml, s) {
  const found = [];
  const re = /<p:(sp|pic|cxnSp)>\s*<p:nv\w+>\s*<p:cNvPr id="(\d+)" name="(?:anim(\d+)_)?it(\d+)"/g;
  let m;
  while ((m = re.exec(slideXml))) found.push({ kind: m[1], spid: m[2], k: m[3] ? +m[3] : 0, item: s.items[+m[4]] });
  const ent = found.filter((f) => f.k).sort((a, b) => a.k - b.k);
  if (!ent.length) return "";
  const ks = [...new Set(ent.map((f) => f.k))];
  const gdelay = (k) => ks.indexOf(k) * 180;
  let id = 5, effects = "", first = true;
  const bld = [];
  const tgt = (spid) => `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`;
  const node = () => { const n = first ? "afterEffect" : "withEffect"; first = false; return n; };
  for (const { kind, spid, k } of ent) {
    effects += `<p:par><p:cTn id="${id++}" presetID="10" presetClass="entr" presetSubtype="0" fill="hold"${kind === "sp" ? ' grpId="0"' : ""} nodeType="${node()}"><p:stCondLst><p:cond delay="${gdelay(k)}"/></p:stCondLst><p:childTnLst>`
      + `<p:set><p:cBhvr><p:cTn id="${id++}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>${tgt(spid)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`
      + `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${id++}" dur="400"/>${tgt(spid)}</p:cBhvr></p:animEffect>`
      + `</p:childTnLst></p:cTn></p:par>`;
    if (kind === "sp") bld.push(`<p:bldP spid="${spid}" grpId="0" animBg="1"/>`);
  }
  for (const { kind, spid, k, item } of NATIVE_EMPH ? found : []) {
    const fx = item.fx;
    if (!fx || fx.html) continue;
    const ms = (v) => Math.round(v * 1000);
    const delay = (k ? gdelay(k) : 0) + 500 + ms(fx.delay || 0);
    const grp = kind === "sp" ? ' grpId="1"' : "";
    let head, body;
    if (fx.k === "spin") {
      head = `presetID="8" presetClass="emph" presetSubtype="0" repeatCount="indefinite"`;
      body = `<p:animRot by="${(fx.dir || 1) * 21600000}"><p:cBhvr><p:cTn id="${id++}" dur="${ms(fx.dur)}" fill="hold"/>${tgt(spid)}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>`;
    } else if (fx.k === "pulse" || fx.k === "pulseY" || fx.k === "pulseX") {
      const sx = fx.k === "pulseY" ? 1 : fx.s, sy = fx.k === "pulseX" ? 1 : fx.s;
      head = `presetID="6" presetClass="emph" presetSubtype="0" repeatCount="indefinite" autoRev="1"`;
      body = `<p:animScale><p:cBhvr><p:cTn id="${id++}" dur="${ms(fx.dur)}" fill="hold"/>${tgt(spid)}</p:cBhvr><p:by x="${Math.round(sx * 100000)}" y="${Math.round(sy * 100000)}"/></p:animScale>`;
    } else if (fx.k === "float" || fx.k === "travel" || fx.k === "shake") {
      const dx = (fx.dx || 0) / W, dy = (fx.dy || 0) / H;
      const back = fx.k !== "travel";
      head = `presetID="0" presetClass="path" presetSubtype="0" repeatCount="indefinite"${back ? ' accel="50000" decel="50000" autoRev="1"' : ""}`;
      body = `<p:animMotion origin="layout" path="M 0 0 L ${dx.toFixed(4)} ${dy.toFixed(4)} E" pathEditMode="relative" ptsTypes="AA"><p:cBhvr><p:cTn id="${id++}" dur="${ms(fx.dur)}" fill="hold"/>${tgt(spid)}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>`;
    } else continue;
    effects += `<p:par><p:cTn id="${id++}" ${head} fill="hold"${grp} nodeType="${node()}"><p:stCondLst><p:cond delay="${delay}"/></p:stCondLst><p:childTnLst>${body}</p:childTnLst></p:cTn></p:par>`;
    if (kind === "sp") bld.push(`<p:bldP spid="${spid}" grpId="1" animBg="1"/>`);
  }
  return `<p:transition spd="med"><p:fade/></p:transition><p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>`
    + `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>`
    + `<p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>`
    + `<p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${effects}</p:childTnLst></p:cTn></p:par>`
    + `</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn>`
    + `<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>`
    + `<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>`
    + `</p:childTnLst></p:cTn></p:par></p:tnLst>${bld.length ? `<p:bldLst>${bld.join("")}</p:bldLst>` : ""}</p:timing>`;
}
async function addAnimations(file) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  for (let i = 0; i < deck.length; i++) {
    const name = `ppt/slides/slide${i + 1}.xml`;
    let xml = await zip.file(name).async("string");
    const t = timingXml(xml, deck[i]);
    if (!t) continue;
    if (!xml.includes("</p:clrMapOvr>")) throw new Error("sin clrMapOvr en " + name);
    xml = xml.replace("</p:clrMapOvr>", "</p:clrMapOvr>" + t);
    zip.file(name, xml);
  }
  // Sin entradas de carpeta: algunos servicios en la nube no abren el .pptx si las tiene.
  const out = new JSZip();
  for (const [n, f] of Object.entries(zip.files)) if (!f.dir) out.file(n, await f.async("nodebuffer"), { createFolders: false });
  fs.writeFileSync(file, await out.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
}

// ============================ HTML ============================
const PX = 144; // px por pulgada (1920 × 1080)
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

// Resorte amortiguado (M3 Expressive: rebote corto) muestreado como easing linear() de CSS.
function springEasing(zeta = 0.5, w = 13, T = 1) {
  const wd = w * Math.sqrt(1 - zeta * zeta), pts = [];
  for (let i = 0; i <= 40; i++) {
    const t = (i / 40) * T;
    const x = 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + (zeta * w / wd) * Math.sin(wd * t));
    pts.push(x.toFixed(3));
  }
  pts[40] = "1";
  return `linear(${pts.join(", ")})`;
}

function cookiePath(cx, cy, R, n, a, rot = 0) {
  const pts = [];
  for (let i = 0; i <= 360; i++) {
    const t = (i / 360) * 2 * Math.PI;
    const r = R * (1 - a + a * (Math.cos(n * (t + rot)) + 1) / 2);
    pts.push(`${(cx + r * Math.cos(t)).toFixed(1)},${(cy + r * Math.sin(t)).toFixed(1)}`);
  }
  return `M${pts.join("L")}Z`;
}
// Morphing entre formas del set de M3 (cookie de 7 → trébol → círculo ondulado), mismo número de puntos.
function morphSvg(color) {
  const A = cookiePath(300, 300, 294, 7, 0.14), B = cookiePath(300, 300, 294, 4, 0.22, Math.PI / 4), D = cookiePath(300, 300, 294, 12, 0.06);
  return `<svg class="morph" viewBox="0 0 600 600" width="100%" height="100%"><path fill="#${color}" d="${A}"><animate attributeName="d" dur="8s" repeatCount="indefinite" calcMode="spline" keyTimes="0;0.33;0.66;1" keySplines="0.3 0 0 1;0.3 0 0 1;0.3 0 0 1" values="${A};${B};${D};${A}"/></path></svg>`;
}

// Ondas del diagrama polar: llegan del motor (dentro del arco) y se apagan las de fuera.
function polarOverlay() {
  const cx = 500, cy = 500, dir = (deg, r) => [cx - r * Math.cos(deg * Math.PI / 180), cy - r * Math.sin(deg * Math.PI / 180)];
  const waves = (deg, L, cls, color) => {
    const [sx, sy] = dir(deg, 395), ang = Math.atan2(cy - sy, cx - sx), r = 62, da = 0.5;
    const p0 = [sx + r * Math.cos(ang - da), sy + r * Math.sin(ang - da)], p1 = [sx + r * Math.cos(ang + da), sy + r * Math.sin(ang + da)];
    const tx = Math.cos(ang) * L, ty = Math.sin(ang) * L;
    return [0, 1, 2].map((i) => `<path class="wave ${cls}" style="--tx:${tx.toFixed(0)}px;--ty:${ty.toFixed(0)}px;animation-delay:${(i * 2 / 3).toFixed(3)}s" d="M${p0}A${r},${r} 0 0 1 ${p1}" fill="none" stroke="#${color}" stroke-width="11" stroke-linecap="round"/>`).join("");
  };
  const h = 70, rings = [[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]]
    .map(([x, y]) => `<circle class="ring" cx="${x}" cy="${y}" r="34" fill="none" stroke="#${C.primary}" stroke-width="5"/>`).join("");
  const [ox, oy] = dir(215, 395);
  return `<svg class="overlay" viewBox="0 0 1000 1000" width="100%" height="100%">${waves(90, 235, "in", C.primary)}${waves(215, 120, "out", C.outline)}${rings}<circle class="block" cx="${ox}" cy="${oy}" r="56" fill="none" stroke="#${C.outline}" stroke-width="4"/></svg>`;
}

function itemHtml(o, i, live) {
  if (o.t === "gif") return "";
  const box = (x, y, w, h) => `left:${(x * PX).toFixed(1)}px;top:${(y * PX).toFixed(1)}px;width:${(w * PX).toFixed(1)}px;height:${(h * PX).toFixed(1)}px;`;
  const src = (f) => (o.src ? `file://${o.src}` : live ? `graficos/${f}` : `file://${path.join(G, f)}`);
  let inner = "", style = "", cls = "";
  let x = o.x, y = o.y, w = o.w, h = o.h;
  if (o.t === "rect" || o.t === "ell") {
    const r = o.t === "ell" ? "50%" : `${(Math.min(o.r || 0, Math.min(o.w, o.h) / 2) * PX).toFixed(1)}px`;
    const bd = o.line ? `border:${(o.lw || 1) * 2}px ${o.dash ? "dashed" : "solid"} #${o.line};` : "";
    inner = `<div class="shape" style="border-radius:${r};background:${o.fill ? "#" + o.fill : "transparent"};${bd}"></div>`;
  } else if (o.t === "img") {
    if (live && o.special === "polar") inner = `<img src="${src("polar_base.png")}" alt="">${polarOverlay()}`;
    else if (live && o.morph) inner = morphSvg(o.morph);
    else inner = `<img src="${src(o.file)}" alt="">`;
  } else if (o.t === "svg") {
    const c = { X: (v) => (v - o.x) * PX, Y: (v) => (v - o.y) * PX, S: (v) => v * PX };
    inner = `<svg viewBox="0 0 ${(o.w * PX).toFixed(1)} ${(o.h * PX).toFixed(1)}" width="100%" height="100%" style="overflow:hidden">${o.draw(c)}</svg>`;
  } else if (o.t === "anim") {
    const Wp = o.w * PX, Hp = o.h * PX, n = Math.round(o.loop * o.fps);
    const c = { X: (v) => (v - o.x) * PX, Y: (v) => (v - o.y) * PX, S: (v) => v * PX };
    if (!live) inner = `<svg viewBox="0 0 ${Wp.toFixed(1)} ${Hp.toFixed(1)}" width="100%" height="100%">${o.frame(o.still, c)}</svg>`;
    else {
      let film = "";
      for (let k = 0; k < n; k++) film += `<g transform="translate(${(k * Wp).toFixed(1)} 0)">${o.frame(k / n, c)}</g>`;
      inner = `<svg viewBox="0 0 ${Wp.toFixed(1)} ${Hp.toFixed(1)}" width="100%" height="100%" style="overflow:hidden"><g class="film" style="--n:${n};--fw:${Wp.toFixed(1)}px;animation-duration:${o.loop}s">${film}</g></svg>`;
    }
  } else if (o.t === "line") {
    const p = 10;
    x = Math.min(o.x1, o.x2) - p / PX; y = Math.min(o.y1, o.y2) - p / PX; w = Math.abs(o.x2 - o.x1) + 2 * p / PX; h = Math.abs(o.y2 - o.y1) + 2 * p / PX;
    const X = (v) => ((v - x) * PX).toFixed(1), Y = (v) => ((v - y) * PX).toFixed(1);
    inner = `<svg width="100%" height="100%"><line x1="${X(o.x1)}" y1="${Y(o.y1)}" x2="${X(o.x2)}" y2="${Y(o.y2)}" stroke="#${o.color}" stroke-width="${o.lw * 2}" ${o.dash ? 'stroke-dasharray="12 9"' : ""}/></svg>`;
  } else if (o.t === "text") {
    const jc = { top: "flex-start", middle: "center", bottom: "flex-end" }[o.valign];
    const paras = [[]];
    o.runs.forEach((r) => { paras[paras.length - 1].push(r); if (r.br) paras.push([]); });
    inner = paras.filter((p) => p.length).map((p) => {
      const bullet = p[0].bullet;
      const spans = p.map((r) => `<span style="font-family:'${r.font || o.font}';font-size:${(r.size || o.size) * 2}px;color:#${r.color || o.color};font-weight:${(r.bold ?? o.bold) ? 700 : 400}">${esc(o.caps ? r.t.toUpperCase() : r.t)}</span>`).join("");
      const sz = Math.max(...p.map((r) => r.size || o.size)) * 2;
      return `<div style="line-height:${1.17 * o.ls};text-align:${o.align};${bullet ? `padding-left:36px;text-indent:-36px;margin-bottom:${(o.para || 0) * 2}px` : ""};min-height:${sz * 1.17}px">${bullet ? `<span style="display:inline-block;width:36px;text-indent:0;color:#${o.color};font-size:${sz * 0.6}px;vertical-align:middle">●</span>` : ""}${spans}</div>`;
    }).join("");
    style += `display:flex;flex-direction:column;justify-content:${jc};letter-spacing:${(o.cs || 0) * 2}px;`;
  }
  if (live && o.fx) {
    const f = o.fx;
    inner = `<div class="fx fx-${f.k}" style="--dur:${f.dur || 1}s;--delay:${f.delay || 0}s;--s:${f.s || 1};--dx:${((f.dx || 0) * PX).toFixed(0)}px;--dy:${((f.dy || 0) * PX).toFixed(0)}px;${f.dir === -1 ? "animation-direction:reverse;" : ""}">${inner}</div>`;
  }
  if (live) { cls = `it${o.grow ? " gx" : ""}`; style += `--g:${(o.anim || 1) - 1};`; }
  return `<div class="${cls}" style="position:absolute;${box(x, y, w, h)}${style}">${inner}</div>`;
}

const FONT_CSS = (base) => `
@font-face{font-family:"Google Sans";font-weight:100 900;src:local("Google Sans"),url(${base}GoogleSans.ttf)}
@font-face{font-family:"Google Sans Code";font-weight:300 800;src:local("Google Sans Code"),url(${base}GoogleSansCode.ttf)}`;

// Vista previa estática (la misma composición que el .pptx)
function slideHtml(s) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${FONT_CSS(`file://${FONTS}/`)}
html,body{margin:0}body{width:1920px;height:1080px;position:relative;overflow:hidden;background:#${C.surface}}
.shape,img,svg{display:block;width:100%;height:100%;box-sizing:border-box}
</style></head><body>${s.items.map((o, i) => itemHtml(o, i, false)).join("")}</body></html>`;
}

// Presentación HTML animada
function deckHtml() {
  const spring = springEasing(0.48, 12.5);
  const slides = deck.map((s, i) => `<section class="slide" aria-label="Diapositiva ${i + 1}">${s.items.map((o, k) => itemHtml(o, k, true)).join("")}</section>`).join("\n");
  const extraCss = deck.map((s) => s.css || "").join("\n");
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>La cadena de audio, paso a paso</title>
<style>${FONT_CSS("fuentes/")}
:root{--spring:${spring};--surface:#${C.surface};color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:#0C0E13;overflow:hidden}
#stage{position:absolute;left:50%;top:50%;width:1920px;height:1080px;transform:translate(-50%,-50%) scale(var(--k,0.5));background:var(--surface);overflow:hidden}
.slide{position:absolute;inset:0;opacity:0;visibility:hidden;transition:opacity .35s ease,visibility 0s linear .35s}
.slide.active{opacity:1;visibility:visible;transition:opacity .35s ease}
.shape,img,svg{display:block;width:100%;height:100%}
.it{opacity:0}
.slide.active .it{animation:enter .95s var(--spring) both;animation-delay:calc(var(--g) * 95ms + 120ms)}
.slide.active .it.gx{animation-name:growx;transform-origin:left center}
@keyframes enter{from{opacity:0;translate:0 34px;scale:.94}40%{opacity:1}to{opacity:1;translate:0 0;scale:1}}
@keyframes growx{from{opacity:0;scale:0 1}20%{opacity:1}to{opacity:1;scale:1 1}}
.fx{width:100%;height:100%;animation-delay:var(--delay);animation-iteration-count:infinite}
.slide:not(.active) .fx,.slide:not(.active) .overlay *{animation-play-state:paused}
.fx-spin{animation-name:spin;animation-duration:var(--dur);animation-timing-function:linear}
@keyframes spin{to{rotate:360deg}}
.fx-pulse,.fx-pulseX,.fx-pulseY{animation-duration:var(--dur);animation-timing-function:cubic-bezier(.3,0,.2,1.25);animation-direction:alternate}
.fx-pulse{animation-name:pulse}.fx-pulseX{animation-name:pulsex;transform-origin:left center}.fx-pulseY{animation-name:pulsey}
@keyframes pulse{to{scale:var(--s)}}@keyframes pulsex{to{scale:var(--s) 1}}@keyframes pulsey{to{scale:1 var(--s)}}
.fx-float{animation-name:float;animation-duration:var(--dur);animation-timing-function:ease-in-out}
@keyframes float{0%,100%{translate:0 0}42%{translate:calc(var(--dx) * 1.12) calc(var(--dy) * 1.12)}58%{translate:var(--dx) var(--dy)}}
.fx-travel{animation-name:travel;animation-duration:var(--dur);animation-timing-function:cubic-bezier(.5,0,.5,1)}
@keyframes travel{0%{translate:0 0;opacity:0}8%{opacity:1}88%{opacity:1}100%{translate:var(--dx) var(--dy);opacity:0}}
.fx-shake{animation-name:shake;animation-duration:2s}
@keyframes shake{0%,40%,100%{rotate:0deg}5%{rotate:-9deg}10%{rotate:8deg}15%{rotate:-6deg}20%{rotate:5deg}25%{rotate:-3deg}30%{rotate:2deg}}
.fx-morphR>.shape{animation:morphr 8s ease-in-out infinite}
.slide:not(.active) .fx-morphR>.shape{animation-play-state:paused}
@keyframes morphr{0%,100%{border-radius:100px}33%{border-radius:40px 150px 40px 150px}66%{border-radius:150px 50px 150px 50px}}
.overlay{position:absolute;inset:0}
${extraCss}
.stonly{display:none}
.mv{animation-duration:var(--d,4s);animation-delay:var(--dl,0s);animation-iteration-count:infinite;will-change:transform,opacity}
.slide:not(.active) .mv{animation-play-state:paused}
.mv-travel{animation-name:mvTravel;animation-timing-function:linear}
@keyframes mvTravel{0%{translate:0 0;opacity:0}12%{opacity:1}82%{opacity:1}100%{translate:var(--tx,0) var(--ty,0);opacity:0}}
.mv-slide{animation-name:mvSlide;animation-timing-function:linear}
.mv-kf{animation-timing-function:linear}
.mv-step{animation-name:mvSlide;animation-timing-function:steps(var(--n),end)}
@keyframes mvSlide{from{translate:0 0;opacity:1}to{translate:var(--tx,0) var(--ty,0);opacity:1}}
.mv-flash{animation-name:mvFlash;animation-timing-function:ease-out}
@keyframes mvFlash{0%{opacity:0}8%{opacity:1}45%{opacity:0}100%{opacity:0}}
.mv-spin{animation-name:mvSpin;animation-timing-function:linear}
@keyframes mvSpin{from{rotate:0deg;opacity:1}to{rotate:360deg;opacity:1}}
.mv-swing{animation-name:mvSwing;animation-timing-function:cubic-bezier(.45,0,.25,1);animation-direction:alternate}
@keyframes mvSwing{from{rotate:var(--a0,0deg);opacity:1}to{rotate:var(--a1,0deg);opacity:1}}
.mv-glow{animation-name:mvGlow;animation-timing-function:ease-in-out;animation-direction:alternate}
@keyframes mvGlow{from{opacity:var(--o0,.35)}to{opacity:1}}
.mv-fill{animation-name:mvFill;animation-timing-function:linear;transform-box:fill-box;transform-origin:left center}
@keyframes mvFill{0%{scale:0 1;opacity:1}50%{scale:1 1;opacity:1}56%{opacity:.25}100%{scale:1 1;opacity:.25}}
.film{animation-name:film;animation-timing-function:steps(var(--n));animation-iteration-count:infinite}
@keyframes film{to{translate:calc(var(--fw) * var(--n) * -1) 0}}
.slide:not(.active) .film{animation-play-state:paused}
.wave{opacity:0;animation:wave 2s cubic-bezier(.3,0,.6,1) infinite}
.wave.out{animation-name:waveout}
@keyframes wave{0%{translate:0 0;opacity:0}15%{opacity:.95}80%{opacity:.6}100%{translate:var(--tx) var(--ty);opacity:0}}
@keyframes waveout{0%{translate:0 0;opacity:0}15%{opacity:.8}55%{opacity:0}100%{translate:var(--tx) var(--ty);opacity:0}}
.ring{transform-box:fill-box;transform-origin:center;opacity:0;animation:ring .6667s ease-out 1.45s infinite}
@keyframes ring{from{scale:1;opacity:.85}to{scale:1.9;opacity:0}}
.block{transform-box:fill-box;transform-origin:center;animation:block 2s ease-in-out .75s infinite}
@keyframes block{0%,30%,100%{scale:1;opacity:0}12%{scale:1.25;opacity:.9}}
#hint{position:fixed;right:14px;bottom:10px;font:12px "Google Sans",sans-serif;color:#8E9099;opacity:.0;transition:opacity .4s}
body:hover #hint{opacity:.8}
@media (prefers-reduced-motion: reduce){
  .slide,.slide.active{transition:none}
  .slide.active .it{animation:fade .2s linear both;animation-delay:0s}
  .fx,.fx>.shape,.overlay *,.film,.mv{animation:none!important}
  .stonly{display:inline}
  .wave,.ring,.block{display:none}
}
@keyframes fade{from{opacity:0}to{opacity:1}}
</style>
</head>
<body>
<div id="stage">
${slides}
</div>
<div id="hint">← → espacio o clic · F pantalla completa</div>
<script>
const stage = document.getElementById("stage");
const slides = [...document.querySelectorAll(".slide")];
let cur = 0;
function fit() { stage.style.setProperty("--k", Math.min(innerWidth / 1920, innerHeight / 1080)); }
function show(n) {
  n = Math.max(0, Math.min(slides.length - 1, n));
  slides[cur].classList.remove("active");
  cur = n;
  void slides[cur].offsetWidth; // reinicia las entradas al volver a la diapositiva
  slides[cur].classList.add("active");
  history.replaceState(null, "", "#" + (cur + 1));
}
addEventListener("resize", fit);
addEventListener("keydown", (e) => {
  if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); show(cur + 1); }
  else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); show(cur - 1); }
  else if (e.key === "Home") show(0);
  else if (e.key === "End") show(slides.length - 1);
  else if (e.key === "f" || e.key === "F") {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen();
  }
});
addEventListener("click", (e) => show(e.clientX < innerWidth * 0.2 ? cur - 1 : cur + 1));
if (matchMedia("(prefers-reduced-motion: reduce)").matches)
  document.querySelectorAll("svg").forEach((s) => s.pauseAnimations && s.pauseAnimations());
fit();
show((parseInt(location.hash.slice(1), 10) || 1) - 1);
</script>
</body>
</html>
`;
}

(async () => {
  const pptxFile = path.join(OUT, "cadena_audio.pptx");
  await writePptx(pptxFile);
  await addAnimations(pptxFile);
  fs.writeFileSync(path.join(OUT, "cadena_audio.html"), deckHtml());
  const prev = path.join(OUT, "preview");
  fs.mkdirSync(prev, { recursive: true });
  const tmp = path.join(process.env.RAYMOD_TMP || require("os").tmpdir(), "raymod-dsp-html");
  fs.mkdirSync(tmp, { recursive: true });
  const only = process.argv[3] ? process.argv[3].split(",").map(Number) : null;
  deck.forEach((s, i) => {
    const n = String(i + 1).padStart(2, "0");
    if (only && !only.includes(i + 1)) return;
    const f = path.join(tmp, `slide_${n}.html`);
    fs.writeFileSync(f, slideHtml(s));
    execFileSync("chromium", ["--headless", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--window-size=1920,1080",
      `--screenshot=${path.join(prev, `slide_${n}.png`)}`, "file://" + f], { stdio: "ignore" });
  });
  // Posición de cada GIF en una página de 1920 × 1080 px (para colocarlos a mano en Canva si hiciera falta)
  const px = (v) => Math.round(v * 144);
  const rows = ["diapositiva,archivo,x,y,ancho,alto,fondo"];
  placed.forEach((items, i) => items.filter((o) => o.gif).forEach((o) => rows.push(`${i + 1},${o.gif}.gif,${px(o.x)},${px(o.y)},${px(o.w)},${px(o.h)},#${o.bg}`)));
  // (sin GIF: no hay animados/)
  // Réplica del .pptx con los GIF, para revisar posición y bordes (no se publica)
  placed.forEach((items, i) => fs.writeFileSync(path.join(tmp, `pptx_${String(i + 1).padStart(2, "0")}.html`), slideHtml({ items })));
  console.log("ok", deck.length, "diapositivas");
})();
