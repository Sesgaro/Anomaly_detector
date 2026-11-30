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
  txt(0.6, 6.98, 4, 0.3, "RAY-MOD · CADENA DE AUDIO", { size: 12, bold: true, cs: 1, color: C.outline });
  txt(11.7, 6.98, 1.0, 0.3, String(deck.length).padStart(2, "0"), { font: F.m, size: 12, color: C.outline, align: "right" });
};
// Texto centrado sobre una forma
const label = (x, y, w, h, runs, o = {}) => txt(x, y, w, h, runs, { align: "center", valign: "middle", ...o });

// ======================= Animaciones del mecanismo =======================
// anim(): un elemento que se dibuja cuadro por cuadro (t ∈ [0,1)). En el .pptx va como GIF en bucle;
// en el HTML, como una tira de cuadros SVG que avanza con una animación CSS (se puede pausar y capturar).
const anim = (name, x, y, w, h, frame, o = {}) => add({ t: "anim", name, x, y, w, h, frame, loop: 4, fps: 15, bg: C.surface, still: 0.3, ...o });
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
    s += seg(c, ax - px * reach * 1.3, ay - py * reach * 1.3, ax + px * reach * 1.3, ay + py * reach * 1.3, K("opc"), 6, `opacity="${(0.85 * op).toFixed(2)}" ${clip}`);
    mics.forEach(([mx, my], i) => { const d = (mx - cx) * vx + (my - cy) * vy - sk; hits[i] = Math.max(hits[i], clamp(1 - Math.abs(d) / 0.18, 0, 1)); });
  }
  s += path_(`M${P(c, cx - half, cy - half)}L${P(c, cx + half, cy - half)}L${P(c, cx + half, cy + half)}L${P(c, cx - half, cy + half)}Z`, K("opc"), 3, 'stroke-dasharray="10 8" opacity="0.7"');
  mics.forEach(([mx, my, n], i) => (s += micG(c, mx, my, 0.3, labels ? n : "", hits[i])));
  return s;
}

// =============================== 1. Portada ===============================
slide(`Esta presentación explica, desde cero, qué le pasa al sonido desde que entra a los cuatro micrófonos hasta que sale una sola señal limpia hacia el autoencoder.

La cadena tiene cinco pasos que corren en el Cortex-M7 cada 32 milisegundos: captura, DOA (de dónde viene el sonido), beamforming (sumar los micrófonos apuntando al motor), máscara por dirección con compuerta (quitar lo que viene de otro lado) y diezmado (bajar de 48 a 16 kHz).

Cada término técnico se define la primera vez que aparece, y al final hay un glosario. En la animación, los frentes de onda de un sonido cruzan el arreglo: cada micrófono se enciende cuando el frente lo alcanza, y no todos a la vez. De esa diferencia de tiempos sale todo lo demás.`);
anim("portada", 7.85, 0.75, 5.1, 5.1, (t, c) => {
  const cx = 10.4, cy = 3.3, id = `k${Math.round(t * 1e4)}`;
  return `<clipPath id="${id}"><path d="${cookieD(c, cx, cy, 2.5, 12, 0.09, (t * TAU) / 12)}"/></clipPath>`
    + `<path d="${cookieD(c, cx, cy, 2.5, 12, 0.09, (t * TAU) / 12)}" fill="${K("pc")}"/>`
    + planeWave(c, cx, cy, 1.0, 60, t, { reach: 2.5, clip: `clip-path="url(#${id})"` });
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
anim("convencion", 1.45, 2.45, 3.7, 3.7, (t, c) => {
  const cx = 3.3, cy = 4.3, R = 1.75, a = t * 360;
  const [x0, y0] = dirS(0), [x1, y1] = dirS(a);
  const large = a > 180 ? 1 : 0;
  let s = `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R)}" fill="none" stroke="${K("ov")}" stroke-width="4" stroke-dasharray="12 10"/>`;
  if (a > 1) s += `<path d="M${P(c, cx + x0 * R, cy + y0 * R)}A${c.S(R)},${c.S(R)} 0 ${large} 1 ${P(c, cx + x1 * R, cy + y1 * R)}" fill="none" stroke="${K("primary")}" stroke-width="7" stroke-linecap="round" opacity="0.8"/>`;
  return s + dot(c, cx + x1 * R, cy + y1 * R, 0.13, K("primary"));
}, { loop: 8, fps: 12, anim: 2, still: 0.3 });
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
anim("riel", 0.6, 5.55, 12.1, 0.62, (t, c) => {
  const y = 5.86, x = 0.85 + smooth(fr(t)) * 11.6, purple = x > 10.4;
  const op = fr(t) < 0.06 ? fr(t) / 0.06 : fr(t) > 0.94 ? (1 - fr(t)) / 0.06 : 1;
  return box_(c, 0.6, 5.62, 12.1, 0.48, 0.24, K("pc")) + box_(c, 10.4, 5.62, 2.3, 0.48, 0.24, K("tc"))
    + dot(c, x, y, 0.16, purple ? K("tertiary") : K("opc"), `opacity="${op.toFixed(2)}"`);
}, { anim: 7, still: 0.45 });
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
anim("muestreo", 0.8, 2.1, 7.1, 4.35, (t, c) => {
  const x0 = 1.0, x1 = 7.7, yc = 4.1, A = 1.45, f = (x) => 0.75 * Math.sin(1.35 * x) + 0.35 * Math.sin(3.1 * x + 1);
  const xs = x0 + fr(t) * (x1 - x0) * 1.08;
  let s = seg(c, x0, yc, x1, yc, K("ov"), 2) + path_(curve(c, x0, x1, yc, A, f), K("onv"), 3, 'opacity="0.55"');
  for (let x = x0; x <= x1 + 1e-6; x += 0.28) {
    if (x > xs) break;
    const y = yc - A * f(x);
    s += seg(c, x, yc, x, y, K("primary"), 3) + dot(c, x, y, 0.07, K("primary"));
  }
  if (xs <= x1) s += seg(c, xs, 2.25, xs, 5.95, K("tertiary"), 3, 'stroke-dasharray="8 7"');
  return s;
}, { bg: C.sch, anim: 2, still: 0.7 });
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
anim("i2s", 2.05, 1.85, 10.65, 3.35, (t, c) => {
  let s = "";
  // relojes: SCK como onda cuadrada que avanza (desde el SAI hacia los micrófonos)
  const yS = 2.05;
  let d = "";
  for (let i = 0; i <= 64; i++) { const x = 2.15 + i * 0.04; const v = Math.floor(i / 2 + t * 16) % 2; d += (i ? "L" : "M") + P(c, x, yS + (v ? 0 : 0.14)); }
  s += path_(d, K("tertiary"), 3);
  s += tx(c, 2.15, 2.42, "SCK y WS (los mismos para los 4)", 11, K("tertiary"));
  // líneas de datos SD A y SD B con bits que viajan hacia el SAI
  for (const [y, lbl] of [[2.95, "SD A"], [4.3, "SD B"]]) {
    s += seg(c, 2.15, y, 4.7, y, K("ov"), 5);
    for (let k = 0; k < 6; k++) { const x = 2.2 + fr(t * 2 + k / 6) * 2.45; s += box_(c, x - 0.05, y - 0.09, 0.1, 0.18, 0.03, K("primary"), `opacity="${(0.4 + 0.6 * ((k % 2) ? 1 : 0.5)).toFixed(2)}"`); }
    s += tx(c, 3.15, y - 0.17, lbl, 12, K("onv"), 'font-weight="700"');
  }
  // DMA: flecha con paquetes hacia la memoria
  s += seg(c, 7.0, 3.6, 8.3, 3.6, K("ov"), 5);
  for (let k = 0; k < 3; k++) { const x = 7.05 + fr(t * 2 + k / 3) * 1.2; s += dot(c, x, 3.6, 0.07, K("opc")); }
  // memoria con dos mitades que se llenan por turnos
  const u = fr(t * 2), half = Math.floor(fr(t) * 2);
  for (let h = 0; h < 2; h++) {
    const y = 2.55 + h * 1.25, fill = h === half ? u : 0;
    s += box_(c, 8.6, y, 3.95, 0.9, 0.2, K("sch"));
    if (fill > 0) s += box_(c, 8.6, y, Math.max(0.2, 3.95 * fill), 0.9, 0.2, K("pc"));
    s += tx(c, 8.8, y + 0.36, h === half ? "DMA llenando" : "M7 procesando", 12, K("on"), 'font-weight="700"');
    s += tx(c, 8.8, y + 0.68, `mitad ${h + 1} · 1536 muestras × 4`, 11, K("onv"));
  }
  return s;
}, { anim: 3, still: 0.3 });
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
anim("lambda", 0.75, 2.0, 7.3, 2.95, (t, c) => {
  const x0 = 1.0, scale = 6.6 / 0.70; // pulgadas por metro: 70 cm en 6.6 in
  const xm = (m) => x0 + m * scale;
  let s = "";
  for (const [yc, f, col] of [[2.75, 500, "primary"], [4.1, 3000, "tertiary"]]) {
    const lam = 343 / f;
    s += path_(curve(c, x0, xm(0.70), yc, 0.32, (x) => Math.sin(TAU * (((x - x0) / scale) / lam - t * (f === 500 ? 1 : 2))), 300), K(col), 4);
  }
  s += box_(c, x0, 4.62, 0.102 * scale, 0.14, 0.07, K("tertiary"));
  for (let cm = 0; cm <= 70; cm += 10) { s += seg(c, xm(cm / 100), 4.82, xm(cm / 100), 4.9, K("ov"), 2); }
  return s;
}, { bg: C.sch, anim: 2, still: 0.1 });
txt(1.0, 2.05, 6.0, 0.35, [{ t: "500 Hz", bold: true, color: C.primary }, { t: " · λ ≈ 69 cm" }], { size: 13, color: C.onv, anim: 3 });
txt(1.0, 3.4, 6.0, 0.35, [{ t: "3 kHz", bold: true, color: C.tertiary }, { t: " · λ ≈ 11 cm" }], { size: 13, color: C.onv, anim: 3 });
txt(2.15, 4.5, 3.5, 0.35, "← 102 mm: el lado del arreglo", { size: 12, color: C.onv, anim: 3 });
rect(0.6, 5.25, 7.6, 1.5, C.sch, { r: 0.45, anim: 4 });
anim("fase", 0.75, 5.35, 7.3, 1.3, (t, c) => {
  const x0 = 2.6, x1 = 7.8, ph = 0.6 + 0.9 * (0.5 - 0.5 * Math.cos(TAU * t));
  return path_(curve(c, x0, x1, 6.0, 0.42, (x) => Math.sin(TAU * (x - x0) / 1.7)), K("primary"), 4)
    + path_(curve(c, x0, x1, 6.0, 0.42, (x) => Math.sin(TAU * (x - x0) / 1.7 - ph)), K("tertiary"), 4)
    + seg(c, x0 + 1.7 / 4, 5.5, x0 + 1.7 / 4 + (ph / TAU) * 1.7, 5.5, K("on"), 3);
}, { bg: C.sch, anim: 4, still: 0.5 });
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
slide(`Para trabajar por frecuencias se usa la FFT, la transformada rápida de Fourier. Toma un trozo de N muestras y calcula de qué frecuencias está hecho: cuánta energía y qué fase tiene cada una. El resultado se llama espectro.

La FFT no da frecuencias continuas sino separadas en escalones fijos; cada escalón se llama bin o banda. La separación es la frecuencia de muestreo entre N. Con N = 2048 a 48 kHz, como en el DOA, cada bin mide 23.4 Hz. Con N = 1024, como en la máscara, mide 46.9 Hz.

Antes de la FFT se multiplica el trozo por una ventana, aquí la de Hann, que tiene forma de campana: baja los bordes a cero. Sin eso, el corte brusco al principio y al final del trozo aparece en el espectro como frecuencias que no existen.

La STFT, transformada de Fourier de tiempo corto, es repetir eso trozo tras trozo, con trozos que se traslapan. La animación de abajo lo muestra: la campana avanza media ventana cada vez y cada posición produce una columna del espectrograma, que es el espectro a lo largo del tiempo.`);
header("Conceptos base", "Del tiempo a la frecuencia: FFT y STFT");
const defs7 = [
  ["FFT", "calcula de qué frecuencias está hecho un trozo de N muestras: su espectro."],
  ["Bin (banda)", "cada frecuencia que entrega la FFT; separadas fs / N: 23.4 Hz con N = 2048 (DOA) y 46.9 Hz con N = 1024 (máscara)."],
  ["Ventana de Hann", "campana que lleva los bordes del trozo a cero para que la FFT no vea saltos falsos."],
  ["STFT", "FFT de trozos traslapados, uno tras otro: el espectro a lo largo del tiempo (espectrograma)."],
];
defs7.forEach(([t, d], i) => {
  rect(0.6, 1.85 + i * 1.23, 4.9, 1.1, C.sch, { r: 0.35, anim: 2 + i });
  txt(0.85, 1.9 + i * 1.23, 4.45, 1.0, [{ t: t + ": ", bold: true, color: C.primary }, { t: d }], { size: 13, color: C.on, valign: "middle", ls: 1.05, anim: 2 + i });
});
rect(5.75, 1.85, 6.95, 2.3, C.sch, { r: 0.4, anim: 3 });
anim("fft", 5.85, 1.95, 6.75, 2.1, (t, c) => {
  const x0 = 6.05, x1 = 8.75, yc = 3.05;
  const sig = (x) => 0.6 * Math.sin(TAU * (x - x0) * 2.2 + t * TAU) + 0.35 * Math.sin(TAU * (x - x0) * 5.1 + 2 * t * TAU);
  const hann = (x) => 0.5 - 0.5 * Math.cos(TAU * (x - x0) / (x1 - x0));
  let s = path_(curve(c, x0, x1, yc, 0.55, sig), K("onv"), 3, 'opacity="0.45"');
  s += path_(curve(c, x0, x1, yc, 0.55, (x) => sig(x) * hann(x)), K("primary"), 3);
  s += path_(curve(c, x0, x1, 3.75, 1.35, hann), K("tertiary"), 2.5, 'stroke-dasharray="7 6"');
  s += path_(`M${P(c, 8.95, 3.05)}L${P(c, 9.45, 3.05)}M${P(c, 9.3, 2.92)}L${P(c, 9.45, 3.05)}L${P(c, 9.3, 3.18)}`, K("on"), 3);
  const bins = 22;
  for (let k = 0; k < bins; k++) {
    const f = k * 0.45, v = 0.08 + 0.95 * Math.exp(-((f - 2.2) ** 2) / 0.12) + 0.6 * Math.exp(-((f - 5.1) ** 2) / 0.12);
    const h = Math.min(1.6, v * 1.55);
    s += box_(c, 9.7 + k * 0.125, 3.75 - h, 0.09, h, 0.02, K(k === 5 || k === 11 ? "primary" : "ov"));
  }
  return s;
}, { bg: C.sch, anim: 3, still: 0.2 });
txt(6.05, 1.98, 3.0, 0.3, "trozo × ventana de Hann", { size: 12, color: C.onv, anim: 3 });
txt(9.7, 1.98, 2.8, 0.3, "espectro (un bin por barra)", { size: 12, color: C.onv, anim: 3 });
txt(9.15, 2.62, 0.6, 0.3, "FFT", { size: 12, bold: true, anim: 3 });
rect(5.75, 4.3, 6.95, 2.45, C.sch, { r: 0.4, anim: 6 });
anim("stft", 5.85, 4.4, 6.75, 2.25, (t, c) => {
  const x0 = 6.05, x1 = 12.45, yc = 5.0, win = 1.6, hop = win / 2;
  const sig = (x) => 0.55 * Math.sin(TAU * (x - x0) * (1.5 + 0.35 * (x - x0)));
  let s = path_(curve(c, x0, x1, yc, 0.42, sig, 300), K("onv"), 2.5, 'opacity="0.7"');
  const nW = Math.floor((x1 - x0 - win) / hop) + 1, cur = Math.floor(fr(t) * nW);
  const a = x0 + cur * hop;
  s += path_(curve(c, a, a + win, 5.45, 0.9, (x) => 0.5 - 0.5 * Math.cos(TAU * (x - a) / win)), K("tertiary"), 3);
  for (let k = 0; k <= cur; k++) {
    const xc = x0 + k * hop + win / 2, fc = 1.5 + 0.35 * (k * hop + win / 2);
    for (let b = 0; b < 8; b++) {
      const v = Math.exp(-((b * 0.55 - (fc - 1.5) * 1.6) ** 2) / 0.35);
      s += box_(c, xc - 0.3, 6.45 - (b + 1) * 0.1, 0.6, 0.085, 0.01, v > 0.3 ? K("primary") : K("ov"), `opacity="${(0.35 + 0.65 * v).toFixed(2)}"`);
    }
  }
  return s;
}, { bg: C.sch, anim: 6, still: 0.6 });
txt(6.05, 4.42, 6.4, 0.3, "STFT: la campana avanza media ventana; cada posición da una columna", { size: 12, color: C.onv, anim: 6 });
footer();

// =========================== 8. Llegada a destiempo ===========================
slide(`Aquí está la idea central. Si la fuente está lejos, comparada con el tamaño del arreglo, el sonido llega como una onda plana: frentes rectos y paralelos que avanzan en una sola dirección. En la animación viene desde 45°, entre la izquierda y el frente.

El micrófono más cercano a la fuente oye el frente primero. Aquí es el 1; el 2 y el 3 lo oyen al mismo tiempo, porque están a la misma distancia del frente, y el 4 al final. En la línea de tiempo de abajo se ve el orden de llegada.

El adelanto de cada micrófono se calcula como el producto punto entre su posición y la dirección hacia la fuente, dividido entre la velocidad del sonido: tau = (p · u) / c.

En números: entre dos micrófonos de un mismo lado, a 102 mm, el máximo es 0.30 ms, que a 48 kHz son 14.3 muestras. En diagonal, a 144 mm, son 0.42 ms o 20.2 muestras. Son diferencias pequeñísimas: por eso hace falta muestrear los cuatro con el mismo reloj. El DOA busca retardos hasta ±24 muestras, que cubren la diagonal con margen.`);
header("El mecanismo", "Por qué el sonido llega a destiempo");
rect(0.6, 1.85, 6.4, 4.9, C.sch, { r: 0.45, anim: 2 });
anim("destiempo", 0.7, 1.95, 6.2, 4.7, (t, c) => {
  const cx = 3.8, cy = 3.35, h = 0.95;
  let s = planeWave(c, cx, cy, h, 45, t, { reach: 1.9, fronts: 2 });
  // línea de tiempo: el frente que entra en el tercio central del recorrido
  const [ux, uy] = dirS(45), vx = -ux, vy = -uy;
  const mics = [[cx - h, cy - h], [cx + h, cy - h], [cx - h, cy + h], [cx + h, cy + h]];
  const proj = mics.map(([x, y]) => (x - cx) * vx + (y - cy) * vy);
  const tl0 = 1.6, tl1 = 6.6, y0 = 5.3;
  s += seg(c, tl0, y0 + 0.95, tl1, y0 + 0.95, K("ov"), 2);
  proj.forEach((p, i) => {
    const y = y0 + i * 0.22, xT = tl0 + 0.5 + (p + 1.4) * 1.45;
    s += tx(c, 1.05, y + 0.07, `mic ${i + 1}`, 10, K("onv"));
    s += seg(c, tl0, y, tl1, y, K("ov"), 1.5, 'opacity="0.5"');
    const sk = -1.9 + fr(t) * 3.8, passed = sk >= p;
    s += dot(c, xT, y, 0.07, passed ? K("primary") : K("ov"));
  });
  return s;
}, { bg: C.sch, anim: 2, still: 0.62 });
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
anim("gcc", 0.7, 1.95, 6.4, 4.7, (t, c) => {
  const x0 = 1.0, x1 = 6.8, true_ = 0.55;
  const pulse = (x) => Math.exp(-((x - 3.6) ** 2) / 0.18) * Math.sin(TAU * (x - 3.6) * 1.6);
  const lag = -1.2 + fr(t) * 2.4;
  let s = tx(c, 1.0, 2.25, "mic i", 11, K("onv")) + path_(curve(c, x0, x1, 2.65, 0.5, pulse, 200), K("primary"), 4);
  s += tx(c, 1.0, 3.3, "mic j (llega después)", 11, K("onv")) + path_(curve(c, x0, x1, 3.7, 0.5, (x) => pulse(x - true_), 200), K("tertiary"), 4);
  s += path_(curve(c, x0, x1, 2.65, 0.5, (x) => pulse(x - lag), 200), K("on"), 2.5, 'opacity="0.45" stroke-dasharray="6 5"');
  // correlación hasta el retardo actual
  const gx0 = 1.3, gx1 = 6.5, gy = 5.95, xl = (l) => gx0 + ((l + 1.2) / 2.4) * (gx1 - gx0);
  const corr = (l) => Math.exp(-((l - true_) ** 2) / 0.05) * Math.cos(TAU * (l - true_) * 1.6) * 0.95;
  s += seg(c, gx0, gy, gx1, gy, K("ov"), 2) + seg(c, xl(0), gy - 1.05, xl(0), gy + 0.1, K("ov"), 1.5, 'stroke-dasharray="5 5"');
  let d = "";
  for (let i = 0; i <= 120; i++) { const l = -1.2 + (i / 120) * 2.4; if (l > lag) break; d += (i ? "L" : "M") + P(c, xl(l), gy - 0.9 * corr(l)); }
  if (d) s += path_(d, K("primary"), 4);
  s += dot(c, xl(lag), gy - 0.9 * corr(lag), 0.07, K("on"));
  if (lag > true_) s += dot(c, xl(true_), gy - 0.9 * corr(true_), 0.1, K("tertiary"));
  s += tx(c, gx0, gy + 0.32, "−24", 10, K("onv"), 'font-family="Google Sans Code"') + tx(c, gx1 - 0.25, gy + 0.32, "+24", 10, K("onv"), 'font-family="Google Sans Code"');
  s += tx(c, xl(0) - 0.05, gy + 0.32, "0", 10, K("onv"), 'font-family="Google Sans Code"');
  return s;
}, { bg: C.sch, anim: 2, still: 0.8 });
txt(0.95, 4.35, 6.0, 0.3, "correlación según el retardo probado (muestras): el pico es el retardo real", { size: 12, color: C.onv, anim: 3 });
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
anim("srp", 0.6, 1.8, 5.2, 5.2, (t, c) => {
  const cx = 3.2, cy = 4.4, R = 2.2, peak = 125, a = t * 360;
  const Pw = (deg) => { let d = Math.abs(deg - peak) % 360; if (d > 180) d = 360 - d; return 0.22 + 0.78 * Math.exp(-(d * d) / 300) + 0.12 * Math.exp(-((d - 95) ** 2) / 200); };
  let s = `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R)}" fill="none" stroke="${K("ov")}" stroke-width="3" stroke-dasharray="10 9"/>`;
  s += `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R * 0.5)}" fill="none" stroke="${K("ov")}" stroke-width="2" opacity="0.6"/>`;
  const h = 0.55, mics = [[cx - h, cy - h], [cx + h, cy - h], [cx - h, cy + h], [cx + h, cy + h]];
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) s += seg(c, mics[i][0], mics[i][1], mics[j][0], mics[j][1], K("ov"), 2, 'opacity="0.7"');
  let d = "";
  for (let g = 0; g <= Math.floor(a); g++) { const [x, y] = dirS(g); const r = R * (0.4 + 0.6 * Pw(g)); d += (g ? "L" : "M") + P(c, cx + x * r, cy + y * r); }
  if (d) s += path_(d, K("primary"), 5);
  const [rx, ry] = dirS(a);
  s += seg(c, cx, cy, cx + rx * R * 1.05, cy + ry * R * 1.05, K("tertiary"), 3, 'opacity="0.8"');
  mics.forEach(([x, y], i) => (s += micG(c, x, y, 0.17, String(i + 1))));
  if (a >= peak) { const [px, py] = dirS(peak), rp = R * (0.4 + 0.6 * Pw(peak)); s += dot(c, cx + px * rp, cy + py * rp, 0.12, K("tertiary")) + tx(c, cx + px * rp - 0.75, cy + py * rp - 0.2, "pico = DOA", 12, K("on"), 'font-weight="700"'); }
  return s;
}, { anim: 2, still: 0.75 });
txt(5.95, 1.85, 6.75, 1.2, "Para cada uno de los 360 ángulos (de 1° en 1°): el retardo que tendría cada par, el valor de su GCC en ese retardo y la suma de los 6.", { size: 15, color: C.on, ls: 1.08, anim: 3 });
txt(5.95, 3.05, 6.75, 0.75, "El ángulo con la suma más alta es el DOA; una parábola entre el pico y sus vecinos afina por debajo de 1°.", { size: 15, color: C.onv, ls: 1.08, anim: 4 });
rect(5.95, 4.0, 3.25, 1.45, C.pc, { r: 0.4, anim: 5 });
txt(6.2, 4.08, 2.9, 0.55, "pico / 6", { font: F.m, size: 22, bold: true, color: C.primary, anim: 5 });
txt(6.2, 4.65, 2.9, 0.7, "confianza: 1 si los 6 pares coinciden", { size: 13, color: C.opc, ls: 1.05, anim: 5 });
rect(9.35, 4.0, 3.35, 1.45, C.sch, { r: 0.4, anim: 6 });
txt(9.6, 4.08, 3.0, 1.3, [{ t: "Válido", bold: true, size: 16, br: true }, { t: "confianza ≥ 0.30 y nivel ≥ −70 dBFS" }], { size: 13, color: C.on, ls: 1.05, anim: 6 });
txt(5.95, 5.6, 6.75, 0.7, [{ t: "dBFS: ", bold: true }, { t: "decibeles respecto al máximo que el sistema puede representar (0 dBFS)." }], { size: 13, color: C.onv, ls: 1.05, anim: 7 });
txt(5.95, 6.3, 6.75, 0.45, "Prueba en la PC: error máximo 1.79°; con solo ruido, confianza 0.09.", { size: 13, color: C.outline, anim: 8 });
footer();

// =========================== 11. Dentro o fuera del arco ===========================
slide(`El usuario elige en la pantalla hacia dónde apuntar, el enfoque, y qué tan ancho es el arco de interés, la apertura. Por defecto, enfoque 90°, es decir el frente, y apertura 60°. El arco va del enfoque menos la mitad de la apertura al enfoque más la mitad: de 60° a 120°.

Un bloque se marca como fuera cuando el DOA es válido y su ángulo cae fuera del arco. En la animación, la flecha del DOA se mueve: azul cuando está dentro, gris cuando está fuera.

Para que el detector no quede ciego sin avisar, el M7 guarda un bit por bloque de los últimos 64 bloques, que son unos 2 segundos: 1 si el bloque estuvo fuera. Si más de 32 de esos bits están en 1, es decir más de la mitad, se levanta la bandera de interferencia. Abajo se ve ese registro: los bits entran por la derecha y salen por la izquierda.`);
header("DOA", "¿Dentro o fuera del arco?");
anim("arco", 0.6, 1.8, 5.2, 5.2, (t, c) => {
  const cx = 3.2, cy = 4.4, R = 2.1, focus = 90, ap = 60;
  const doaDeg = 90 + 110 * Math.sin(TAU * t);
  const inside = Math.abs(doaDeg - focus) <= ap / 2;
  const [ax, ay] = dirS(focus - ap / 2), [bx, by] = dirS(focus + ap / 2);
  let s = `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R)}" fill="none" stroke="${K("ov")}" stroke-width="3" stroke-dasharray="10 9"/>`;
  s += `<path d="M${P(c, cx, cy)}L${P(c, cx + ax * R, cy + ay * R)}A${c.S(R)},${c.S(R)} 0 0 1 ${P(c, cx + bx * R, cy + by * R)}Z" fill="${K("pc")}"/>`;
  const [dx, dy] = dirS(doaDeg);
  s += seg(c, cx, cy, cx + dx * R * 0.92, cy + dy * R * 0.92, inside ? K("primary") : K("outline"), 7);
  s += dot(c, cx + dx * R * 0.92, cy + dy * R * 0.92, 0.13, inside ? K("primary") : K("outline"));
  s += dot(c, cx, cy, 0.09, K("on"));
  return s;
}, { anim: 2, still: 0.05 });
label(2.1, 2.0, 2.2, 0.4, "enfoque ± apertura/2", { size: 13, bold: true, color: C.opc, anim: 3 });
txt(5.95, 1.85, 6.75, 0.4, "Enfoque y apertura", { size: 19, bold: true, anim: 3 });
txt(5.95, 2.27, 6.75, 0.75, "Los elige el usuario en la pantalla; por defecto 90° (frente) y 60°: el arco va de 60° a 120°.", { size: 14, color: C.onv, ls: 1.05, anim: 3 });
txt(5.95, 3.1, 6.75, 0.4, "Fuera", { size: 19, bold: true, anim: 4 });
txt(5.95, 3.52, 6.75, 0.45, "El DOA es válido y su ángulo cae fuera del arco.", { size: 14, color: C.onv, anim: 4 });
rect(5.95, 4.2, 6.75, 2.55, C.sch, { r: 0.4, anim: 5 });
txt(6.25, 4.3, 6.2, 0.4, "Bandera de interferencia", { size: 17, bold: true, anim: 5 });
txt(6.25, 4.7, 6.2, 0.7, "Un bit por bloque de los últimos 64 (≈ 2 s). Si más de 32 son «fuera», avisa.", { size: 13, color: C.onv, ls: 1.05, anim: 5 });
anim("bits", 6.2, 5.45, 6.25, 1.15, (t, c) => {
  const n = 64, w = 6.05 / n, shift = Math.floor(t * 32);
  const bit = (k) => { const v = Math.sin(k * 12.9898) * 43758.5453; const r = v - Math.floor(v); const phase = (k % 64) / 64; return r < 0.25 + 0.6 * (0.5 - 0.5 * Math.cos(TAU * phase)); };
  let s = "", ones = 0;
  for (let i = 0; i < n; i++) { const b = bit(i + shift); ones += b; s += box_(c, 6.3 + i * w, 5.55, w * 0.78, 0.38, 0.02, b ? K("tertiary") : K("ov")); }
  const flag = ones > 32;
  s += box_(c, 6.3, 6.07, 2.7, 0.42, 0.21, flag ? K("anomC") : K("schh"));
  s += tx(c, 6.45, 6.36, flag ? `interferencia (${ones} de 64)` : `normal (${ones} de 64)`, 12, flag ? K("anomT") : K("on"), 'font-weight="700"');
  return s;
}, { bg: C.sch, anim: 6, loop: 8, fps: 8, still: 0.3 });
footer();

// =========================== 12. Beamforming ===========================
slide(`El beamforming delay-and-sum, retrasar y sumar, junta los cuatro micrófonos en una sola señal que escucha mejor hacia el enfoque.

La animación muestra un golpe de sonido que viene del frente. Primero llega a los micrófonos 1 y 2, que están adelante, y 14 muestras después al 3 y al 4. Si se sumaran así, desalineados, el resultado saldría borroso. El beamforming retrasa los micrófonos que oyeron antes: al 1 y al 2 les agrega 14 muestras y al 3 y al 4 cero. Ahora los cuatro están alineados y su promedio, abajo, conserva el golpe completo.

Para un sonido de otra dirección esos mismos retardos no lo alinean: queda desfasado y al promediar se cancela en parte. Por eso el haz refuerza el enfoque. Contra ruido difuso, el que llega de todos lados sin relación entre micrófonos, la mejora es de hasta 6 dB: el sonido del enfoque se suma en amplitud, 4 veces, y el ruido solo en potencia, 2 veces en amplitud; diez por logaritmo de 4 son 6 dB.

Los retardos son números enteros de muestras: se recalculan solo cuando cambia el enfoque.`);
header("Beamforming", "Retrasar y sumar (delay-and-sum)");
rect(0.6, 1.85, 7.5, 4.9, C.sch, { r: 0.45, anim: 2 });
anim("delaysum", 0.7, 1.95, 7.3, 4.7, (t, c) => {
  const x0 = 1.8, x1 = 7.8, early = 0.7; // 14 muestras ≈ 0.7 in en el dibujo
  const pk = (x) => Math.exp(-((x - 4.0) ** 2) / 0.09) * Math.sin(TAU * (x - 4.0) * 2.3);
  const u = smooth(clamp((fr(t) - 0.25) / 0.3, 0, 1)); // 0: crudo, 1: alineado
  const rows = [[1, -early, "primary"], [2, -early, "primary"], [3, 0, "tertiary"], [4, 0, "tertiary"]];
  let s = "";
  rows.forEach(([n, off, col], i) => {
    const y = 2.35 + i * 0.68, o = off * (1 - u);
    s += tx(c, 0.95, y + 0.06, `mic ${n}`, 11, K("onv"));
    s += path_(curve(c, x0, x1, y, 0.26, (x) => pk(x - o), 220), K(col), 3.5);
  });
  s += seg(c, 0.95, 5.0, 7.8, 5.0, K("ov"), 2, 'stroke-dasharray="6 6"');
  const sum = (x) => rows.reduce((a, [, off]) => a + pk(x - off * (1 - u)), 0) / 4;
  s += tx(c, 0.95, 5.6, "promedio", 11, K("on"), 'font-weight="700"');
  s += path_(curve(c, x0, x1, 5.55, 0.5, sum, 260), K("on"), 4.5);
  s += tx(c, 5.8, 2.15, u < 0.5 ? "tal como llegan" : "alineados", 12, K(u < 0.5 ? "onv" : "primary"), 'font-weight="700"');
  return s;
}, { bg: C.sch, anim: 2, still: 0.85 });
txt(8.4, 1.9, 4.3, 1.3, "Se retrasa cada micrófono lo justo para alinear lo que viene del enfoque, y se promedian los 4.", { size: 15, color: C.on, ls: 1.08, anim: 3 });
rect(8.4, 3.15, 4.3, 1.5, C.pc, { r: 0.4, anim: 4 });
txt(8.65, 3.22, 3.85, 1.38, [{ t: "Enfoque 90° (frente): ", bold: true }, { t: "1 y 2 oyen 14 muestras antes → se retrasan 14; 3 y 4, nada." }], { size: 13, color: C.opc, valign: "middle", ls: 1.05, anim: 4 });
txt(8.4, 4.8, 4.3, 0.95, "Otra dirección: los mismos retardos no la alinean y al promediar se cancela en parte.", { size: 14, color: C.onv, ls: 1.05, anim: 5 });
txt(8.4, 5.75, 1.7, 0.7, "6 dB", { font: F.h, size: 32, bold: true, color: C.primary, anim: 6 });
txt(10.05, 5.78, 2.65, 0.8, "máximo contra ruido difuso (10·log₁₀ 4)", { size: 12, color: C.onv, ls: 1.05, valign: "middle", anim: 6 });
footer();

// =========================== 13. Límites y aliasing espacial ===========================
slide(`El beamforming tiene dos límites con un arreglo de 10 cm.

En graves casi no filtra. A 250 Hz la longitud de onda es de 1.37 metros, más de trece veces el arreglo. Los cuatro micrófonos ven casi el mismo punto de la onda, como los dos puntos de la animación de la izquierda, venga de donde venga el sonido. Con desfases tan chicos, retrasar y sumar da casi lo mismo para cualquier dirección. El documento lo pone así: debajo de alrededor de 1 kHz el arreglo prácticamente no filtra.

En agudos aparece el aliasing espacial. Los micrófonos toman muestras de la onda en el espacio, igual que el muestreo lo hace en el tiempo. Si la separación entre micrófonos es mayor que media longitud de onda, dos ondas distintas pueden pasar por los mismos valores en los dos micrófonos en todo momento. La animación de la derecha lo muestra: la onda azul y la morada son de la misma frecuencia pero vienen de direcciones diferentes, y en los dos micrófonos, los puntos blancos, dan exactamente la misma señal. El arreglo no puede distinguirlas.

Con 102 mm entre micrófonos, eso empieza en c / 2d, alrededor de 1.7 kHz. Por eso el beamforming solo no alcanza, y hacen falta la máscara y la compuerta.`);
header("Beamforming", "Los límites de un arreglo de 10 cm");
rect(0.6, 1.85, 5.95, 4.9, C.sch, { r: 0.45, anim: 2 });
txt(0.95, 2.0, 5.3, 0.4, "Graves: casi no filtra", { size: 19, bold: true, anim: 2 });
anim("graves", 0.75, 2.5, 5.65, 2.3, (t, c) => {
  const x0 = 0.9, x1 = 6.3, yc = 3.65, lam = 5.2;
  const f = (x) => Math.sin(TAU * ((x - x0) / lam - t));
  let s = path_(curve(c, x0, x1, yc, 0.8, f, 200), K("primary"), 4);
  for (const xm of [3.1, 3.1 + 0.39]) s += seg(c, xm, yc - 1.0, xm, yc + 1.0, K("ov"), 1.5, 'stroke-dasharray="5 5"') + dot(c, xm, yc - 0.8 * f(xm), 0.1, K("on"));
  return s;
}, { bg: C.sch, anim: 3, still: 0.2 });
txt(0.95, 4.85, 5.3, 1.8, "A 250 Hz, λ = 1.37 m: los micrófonos (puntos blancos, a 102 mm) ven casi el mismo punto de la onda venga de donde venga. Debajo de ~1 kHz el arreglo casi no filtra.", { size: 13, color: C.onv, ls: 1.06, anim: 4 });
rect(6.75, 1.85, 5.95, 4.9, C.sch, { r: 0.45, anim: 5 });
txt(7.1, 2.0, 5.3, 0.4, "Agudos: aliasing espacial", { size: 19, bold: true, anim: 5 });
anim("aliasing", 6.9, 2.5, 5.65, 2.3, (t, c) => {
  const xa = 8.3, d = 2.0, yc = 3.65, k1 = 1.2 * Math.PI / d, k2 = (1.2 * Math.PI - TAU) / d;
  const wA = (x) => Math.cos(TAU * t - k1 * (x - xa)), wB = (x) => Math.cos(TAU * t - k2 * (x - xa));
  let s = path_(curve(c, 7.05, 12.45, yc, 0.8, wA, 220), K("primary"), 4);
  s += path_(curve(c, 7.05, 12.45, yc, 0.8, wB, 220), K("tertiary"), 4, 'opacity="0.9"');
  for (const xm of [xa, xa + d]) s += seg(c, xm, yc - 1.0, xm, yc + 1.0, K("ov"), 1.5, 'stroke-dasharray="5 5"') + dot(c, xm, yc - 0.8 * wA(xm), 0.12, K("on"));
  return s;
}, { bg: C.sch, anim: 6, still: 0.15 });
txt(7.1, 4.85, 5.3, 1.8, "Si los micrófonos están a más de media λ (f > c / 2d ≈ 1.7 kHz), dos ondas de direcciones distintas (azul y morada) dan la misma señal en los dos micrófonos: el arreglo no las distingue.", { size: 13, color: C.onv, ls: 1.06, anim: 7 });
footer();

// =========================== 14. Máscara: STFT y overlap-add ===========================
slide(`La máscara por dirección trabaja sobre la salida del beamforming, el haz, pero para decidir mira los cuatro micrófonos.

Primero parte el haz en bandas con una STFT: ventanas de 1024 muestras, que son 21.3 ms, con un salto de 512 entre una y la siguiente. Como un bloque tiene 1536 muestras, hay 3 saltos por bloque. Cada ventana da 513 bandas de 46.9 Hz, desde 0 hasta 24 kHz.

Después de aplicar la máscara hay que volver al tiempo: transformada inversa, otra vez la ventana, y se suman las ventanas traslapadas. Eso se llama overlap-add. La ventana es la raíz cuadrada de Hann, usada al analizar y al reconstruir: las dos juntas dan una Hann, y las Hann con salto de media ventana suman exactamente 1. Por eso, si la máscara no toca nada, la señal sale idéntica. En la animación, las campanas avanzan y la suma de abajo queda plana.

La tira de abajo muestra quién decide cada banda: las 83 bandas entre 140 Hz y 4 kHz, que son los bins 3 a 85, se deciden una por una por su dirección. Debajo de 140 Hz y arriba de 4 kHz decide la compuerta del bloque. La tira es esquemática: no están dibujadas las 83 barras ni a escala. Todo esto agrega unos 11 ms de retraso, un salto de 512 muestras.`);
header("Máscara por dirección", "Partir el haz en bandas");
rect(0.6, 1.85, 7.6, 2.95, C.sch, { r: 0.45, anim: 2 });
anim("ola", 0.7, 1.95, 7.4, 2.75, (t, c) => {
  const x0 = 1.0, x1 = 7.9, win = 2.3, hop = win / 2, yb = 3.25;
  const sh = fr(t) * hop;
  let s = "";
  for (let k = -2; k < 7; k++) {
    const a = x0 + k * hop - sh, b = a + win;
    if (b < x0 || a > x1) continue;
    const lo = Math.max(a, x0), hi = Math.min(b, x1);
    s += path_(curve(c, lo, hi, yb, 1.0, (x) => 0.5 - 0.5 * Math.cos(TAU * (x - a) / win), 80), K(k % 2 ? "primary" : "tertiary"), 3.5);
  }
  s += seg(c, x0, yb, x1, yb, K("ov"), 2);
  s += path_(`M${P(c, x0, 3.95)}L${P(c, x1, 3.95)}`, K("on"), 4);
  s += tx(c, x0, 4.35, "suma de las ventanas (análisis × síntesis): plana = reconstrucción exacta", 11, K("onv"));
  return s;
}, { bg: C.sch, anim: 2, still: 0.3 });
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
anim("votos", 0.6, 1.8, 5.6, 5.0, (t, c) => {
  const cx = 3.4, cy = 4.05, R0 = 0.62, R1 = 2.05, f = 3000, src = 100, A = 0.05105;
  const mx = [-A, A, -A, A], my = [A, A, -A, -A], prs = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  const d = (p, deg) => { const r = (deg * Math.PI) / 180, ux = -Math.cos(r), uy = Math.sin(r); const [i, j] = prs[p]; return ((mx[i] - mx[j]) * ux + (my[i] - my[j]) * uy) / 343; };
  const vote = (p, deg) => Math.cos(TAU * f * (d(p, deg) - d(p, src)));
  const u = fr(t), nAdd = Math.min(6, Math.floor((u / 0.78) * 6) + 1), done = u >= 0.78;
  const [ax, ay] = dirS(60), [bx, by] = dirS(120);
  let s = `<path d="M${P(c, cx, cy)}L${P(c, cx + ax * R1, cy + ay * R1)}A${c.S(R1)},${c.S(R1)} 0 0 1 ${P(c, cx + bx * R1, cy + by * R1)}Z" fill="${K("pc")}" opacity="0.55"/>`;
  s += `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R1)}" fill="none" stroke="${K("ov")}" stroke-width="3" stroke-dasharray="10 9"/>`;
  let bestIn = -9, bestOut = -9, aIn = 0, aOut = 0;
  for (let k = 0; k < 36; k++) {
    const deg = k * 10; let S = 0;
    for (let p = 0; p < nAdd; p++) S += vote(p, deg);
    const inArc = Math.abs(deg - 90) <= 30;
    if (inArc && S > bestIn) { bestIn = S; aIn = deg; }
    if (!inArc && S > bestOut) { bestOut = S; aOut = deg; }
    const L = Math.max(0, S) / 6 * (R1 - R0), [x, y] = dirS(deg);
    const col = done && deg === aIn && bestIn > bestOut ? K("primary") : inArc ? K("primary") : K("outline");
    s += seg(c, cx + x * R0, cy + y * R0, cx + x * (R0 + 0.02), cy + y * (R0 + 0.02), K("ov"), 3);
    if (L > 0.01) s += seg(c, cx + x * R0, cy + y * R0, cx + x * (R0 + L), cy + y * (R0 + L), col, 8, `opacity="${inArc ? 1 : 0.75}"`);
  }
  // el par que se acaba de agregar
  const [pi, pj] = prs[nAdd - 1], h = 0.32, mics = [[cx - h, cy - h], [cx + h, cy - h], [cx - h, cy + h], [cx + h, cy + h]];
  if (!done) s += seg(c, mics[pi][0], mics[pi][1], mics[pj][0], mics[pj][1], K("tertiary"), 6);
  mics.forEach(([x, y], i) => (s += micG(c, x, y, 0.12, String(i + 1))));
  s += tx(c, 0.85, 6.55, done ? "6 pares: solo la dirección real recibe los 6 votos" : `par ${pi + 1}–${pj + 1} agregado (${nAdd} de 6)`, 13, done ? K("primary") : K("tertiary"), 'font-weight="700"');
  return s;
}, { anim: 2, loop: 8, fps: 10, still: 0.9 });
txt(0.85, 1.85, 3.2, 0.35, "una banda de 3 kHz, fuente a 100°", { size: 12, color: C.onv, anim: 3 });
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

// =========================== 15b. Calibración de fase ===========================
slide(`Con micrófonos reales la fase medida entre dos micrófonos no es exactamente la que dicen las cuentas. Las razones: el puerto de cada INMP441 no está justo en el centro de su huella en la PCB, el sonido rebota en objetos cercanos y, si la fuente está cerca, el frente llega curvo y no plano, que es lo que se llama campo cercano. Sin corregirlo, la máscara confundía direcciones arriba de alrededor de 1.5 kHz.

La calibración la hace el programa pc/calib/calibrar_mics.py. Mientras una bocina pone ruido de banda ancha desde una dirección conocida, lee las tramas crudas de los cuatro micrófonos, calcula en cada bin y en cada par la fase real y la compara con la ideal para esa dirección. La diferencia es la corrección, y se guarda en firmware/include/mic_calib.h. El firmware la aplica girando el espectro cruzado de cada par por e a la menos j por la corrección, antes de comparar direcciones. En la animación, la flecha medida gira hasta caer sobre la ideal.

No todos los bins se corrigen: si la coherencia de un par, que es qué tan estable es su fase de una trama a otra, es menor que 0.6, ese bin se deja sin corregir, porque la medición no es confiable.

Un hallazgo: midiendo con un tono puro se veían errores de 33 a 84 grados a 2.5 kHz, pero con ruido las correcciones salieron de −5 a 25 grados. Gran parte de aquel error eran ondas estacionarias de la sala: con un tono puro, los rebotes forman máximos y mínimos fijos que desplazan la fase. Por eso se calibra con ruido.

En la primera calibración, con la bocina a 90°, se usaron 84 tramas, la coherencia media fue 0.70 y se corrigieron 555 de 756 combinaciones de par y bin. La limitación: la corrección vale para la posición y dirección con que se hizo.`);
header("Calibración", "Calibrar la fase del arreglo");
rect(0.6, 1.85, 5.6, 4.9, C.sch, { r: 0.45, anim: 2 });
anim("calib", 0.7, 1.95, 5.4, 4.7, (t, c) => {
  const cx = 3.4, cy = 3.6, R = 1.45, ideal = 35, err = 22;
  const u = fr(t), k = smooth(clamp((u - 0.3) / 0.35, 0, 1));
  const ang = ideal + err * (1 - k), rad = (a) => (a * Math.PI) / 180;
  let s = `<circle cx="${c.X(cx)}" cy="${c.Y(cy)}" r="${c.S(R)}" fill="none" stroke="${K("ov")}" stroke-width="3" stroke-dasharray="8 8"/>`;
  s += seg(c, cx - R - 0.15, cy, cx + R + 0.15, cy, K("ov"), 2) + seg(c, cx, cy - R - 0.15, cx, cy + R + 0.15, K("ov"), 2);
  const tip = (a) => [cx + R * Math.cos(rad(a)), cy - R * Math.sin(rad(a))];
  const [ix, iy] = tip(ideal), [mx, my] = tip(ang);
  s += seg(c, cx, cy, ix, iy, K("outline"), 6, 'stroke-dasharray="10 7"') + dot(c, ix, iy, 0.09, K("outline"));
  s += seg(c, cx, cy, mx, my, K("primary"), 7) + dot(c, mx, my, 0.11, K("primary"));
  if (k < 1) {
    const r2 = R * 0.55, [a1x, a1y] = [cx + r2 * Math.cos(rad(ideal)), cy - r2 * Math.sin(rad(ideal))], [a2x, a2y] = [cx + r2 * Math.cos(rad(ang)), cy - r2 * Math.sin(rad(ang))];
    s += `<path d="M${P(c, a2x, a2y)}A${c.S(r2)},${c.S(r2)} 0 0 1 ${P(c, a1x, a1y)}" fill="none" stroke="${K("tertiary")}" stroke-width="5"/>`;
  }
  // coherencia por bin (ilustrativo): corregidos si ≥ 0.6
  for (let b = 0; b < 26; b++) {
    const v = 0.5 + 0.45 * Math.sin(b * 1.7) * Math.cos(b * 0.45), ok = v >= 0.6, x = 1.0 + b * 0.18, hgt = 0.75 * v;
    s += box_(c, x, 6.35 - hgt, 0.12, hgt, 0.03, ok ? K("primary") : K("ov"));
  }
  s += seg(c, 0.95, 6.35 - 0.45, 5.75, 6.35 - 0.45, K("tertiary"), 2, 'stroke-dasharray="6 5"');
  return s;
}, { bg: C.sch, anim: 2, still: 0.2 });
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

// =========================== 16. Compuerta del bloque ===========================
slide(`Arriba de 4 kHz, con los micrófonos reales, la decisión por banda fallaba en los dos sentidos, y debajo de 140 Hz la fase entre micrófonos es ruido. Ahí no se decide banda por banda: decide la compuerta del bloque, un solo valor para todas esas bandas.

La compuerta abre si se cumple cualquiera de dos condiciones. La primera: la fuente del bloque, la que encontró SRP-PHAT, es válida y está en el arco. La segunda: más de la mitad de la energía del haz que sí tiene dirección, la de 140 Hz a 4 kHz, viene del arco según la máscara. Esta segunda solo cuenta si esa parte pesa al menos el 10 % de la energía total; si pesa menos, casi seguro es ruido de fondo con direcciones al azar y no se le hace caso.

Si no se cumple ninguna, el objetivo es 0.1, es decir −20 dB. La compuerta no salta de golpe: en cada salto de 512 muestras se acerca al objetivo. Para abrir, rápido: mitad del valor anterior y mitad del objetivo, en más o menos un salto. Para cerrar, despacio: 80 % del valor anterior y 20 % del objetivo, en unos cuatro saltos. La gráfica de la derecha muestra esa forma: sube casi de inmediato y baja suave.

Su límite: si suenan dos fuentes agudas a la vez, una dentro y otra fuera del arco, la compuerta decide por la dominante y deja pasar o apaga las dos.`);
header("Compuerta", "La compuerta del bloque");
rect(0.6, 1.85, 3.55, 1.5, C.sch, { r: 0.4, anim: 2 });
txt(0.85, 1.9, 3.1, 1.4, [{ t: "A · ", bold: true, color: C.primary }, { t: "la fuente del bloque (SRP-PHAT) es válida y está en el arco" }], { size: 14, color: C.on, valign: "middle", ls: 1.06, anim: 2 });
rect(0.6, 3.5, 3.55, 1.6, C.sch, { r: 0.4, anim: 3 });
txt(0.85, 3.55, 3.1, 1.5, [{ t: "B · ", bold: true, color: C.primary }, { t: "lo que tiene dirección (140 Hz–4 kHz) pesa ≥ 10 % y más de la mitad viene del arco" }], { size: 14, color: C.on, valign: "middle", ls: 1.06, anim: 3 });
line(4.15, 2.6, 4.68, 3.22, C.outline, 2.5, { anim: 4 });
line(4.15, 4.3, 4.68, 3.68, C.outline, 2.5, { anim: 4 });
ell(4.6, 3.0, 0.9, 0.9, C.primary, { anim: 4 });
label(4.6, 3.0, 0.9, 0.9, "o", { size: 22, bold: true, color: C.onPrimary, anim: 4 });
line(5.5, 3.45, 5.9, 3.45, C.outline, 2.5, { anim: 4 });
rect(5.9, 2.4, 1.85, 0.95, C.okC, { r: 0.35, anim: 5 });
label(5.9, 2.4, 1.85, 0.95, [{ t: "sí → abre", bold: true, size: 15, br: true }, { t: "objetivo 1" }], { size: 12, color: C.okT, anim: 5 });
rect(5.9, 3.55, 1.85, 0.95, C.schh, { r: 0.35, anim: 5 });
label(5.9, 3.55, 1.85, 0.95, [{ t: "no → cierra", bold: true, size: 15, br: true }, { t: "0.1 (−20 dB)" }], { size: 12, color: C.on, anim: 5 });
rect(8.0, 1.85, 4.7, 3.05, C.sch, { r: 0.4, anim: 6 });
anim("compuerta", 8.1, 1.95, 4.5, 2.85, (t, c) => {
  const x0 = 8.7, x1 = 12.4, yTop = 2.45, yBot = 4.35, N = 24;
  const target = (n) => (n < 3 ? 0.1 : n < 12 ? 1 : 0.1);
  let g = 0.1, pts = [], tg = [];
  for (let n = 0; n < N; n++) { const tv = target(n); g = tv > g ? 0.5 * g + 0.5 * tv : 0.8 * g + 0.2 * tv; pts.push(g); tg.push(tv); }
  const X = (n) => x0 + (n / (N - 1)) * (x1 - x0), Y = (v) => yBot - ((v - 0.1) / 0.9) * (yBot - yTop);
  const upto = Math.floor(fr(t) * (N + 4));
  let s = seg(c, x0, yBot, x1, yBot, K("ov"), 2) + seg(c, x0, yTop, x1, yTop, K("ov"), 1.5, 'stroke-dasharray="5 6"');
  let dT = "";
  tg.forEach((v, n) => { dT += (n ? "L" : "M") + P(c, X(n), Y(v)); if (n < N - 1) dT += "L" + P(c, X(n + 1), Y(v)); });
  s += path_(dT, K("outline"), 2.5, 'stroke-dasharray="6 6"');
  let d = "";
  pts.forEach((v, n) => { if (n <= upto) d += (n ? "L" : "M") + P(c, X(n), Y(v)); });
  if (d) s += path_(d, K("primary"), 5);
  pts.forEach((v, n) => { if (n <= upto) s += dot(c, X(n), Y(v), 0.05, K("primary")); });
  s += tx(c, x0 - 0.3, yTop + 0.07, "1", 11, K("onv"), 'font-family="Google Sans Code"') + tx(c, x0 - 0.38, yBot + 0.07, "0.1", 11, K("onv"), 'font-family="Google Sans Code"');
  return s;
}, { bg: C.sch, anim: 6, still: 0.95 });
txt(8.3, 4.5, 4.3, 0.35, "un punto por salto (10.7 ms) · gris: objetivo", { size: 12, color: C.onv, anim: 6 });
txt(8.3, 1.98, 4.3, 0.35, "valor de la compuerta", { size: 12, color: C.onv, anim: 6 });
const facts16 = [
  [{ t: "Dónde actúa: ", bold: true }, { t: "debajo de 140 Hz y arriba de 4 kHz." }],
  [{ t: "Abre rápido ", bold: true }, { t: "(0.5 por salto, ~1 salto) y " }, { t: "cierra despacio ", bold: true }, { t: "(0.8 por salto, ~4 saltos): sin cortes bruscos." }],
  [{ t: "Límite: ", bold: true }, { t: "con dos fuentes agudas a la vez decide la dominante." }],
];
const yy16 = [5.3, 5.75, 6.4];
facts16.forEach((runs, i) => txt(0.6, yy16[i], 12.1, i === 1 ? 0.7 : 0.4, runs, { size: 14, color: C.on, ls: 1.05, anim: 7 + i }));
footer();

// =========================== 17. Diezmado ===========================
slide(`El último paso es el diezmado: bajar la frecuencia de muestreo de 48 a 16 kHz. Diezmar por 3 es quedarse con una de cada tres muestras: el bloque pasa de 1536 a 512 muestras. Arriba, en la animación, las muestras grises se descartan y las azules se quedan.

Pero no se puede descartar así nomás. A 16 kHz, por Nyquist, solo caben frecuencias hasta 8 kHz. Lo que haya por encima no desaparece: se dobla y aparece como un tono falso más bajo. Eso es el aliasing en el tiempo. Abajo se ve con un tono de 10 kHz: muestreado a 16 kHz, los puntos caen exactamente sobre un tono de 6 kHz, que no estaba en el sonido original.

Por eso antes de diezmar va un filtro antialias que quita lo que está por encima de lo que cabe. Es un filtro FIR de 159 coeficientes, con corte en 7 kHz, diseñado como una sinc con ventana de Hamming. FIR quiere decir respuesta finita al impulso: cada muestra de salida es una suma ponderada de las últimas 159 de entrada, y cada peso es un coeficiente.

¿Por qué 16 kHz alcanza? El autoencoder trabaja con bandas hasta unos 7 kHz, y con menos muestras gasta menos cálculo. ¿Y por qué el DOA sí necesita 48 kHz? Por la resolución de los retardos: a 48 kHz una muestra equivale a 7.1 mm de recorrido del sonido, y a 16 kHz serían 21.4 mm. Un lado del arreglo, 14.3 muestras a 48 kHz, quedaría en solo 4.8 a 16 kHz, y el ángulo saldría mucho más grueso.`);
header("Diezmado", "Diezmado ×3: de 48 a 16 kHz");
rect(0.6, 1.85, 7.3, 2.25, C.sch, { r: 0.45, anim: 2 });
anim("diezmado", 0.7, 1.95, 7.1, 2.05, (t, c) => {
  const x0 = 1.0, yc = 3.1, f = (x) => 0.7 * Math.sin(TAU * (x - x0) / 3.2) + 0.2 * Math.sin(TAU * (x - x0) / 1.1);
  const u = smooth(clamp((fr(t) - 0.2) / 0.4, 0, 1));
  let s = seg(c, x0, yc, 7.6, yc, K("ov"), 2) + path_(curve(c, x0, 7.6, yc, 0.75, f), K("onv"), 2.5, 'opacity="0.4"');
  for (let i = 0; i < 31; i++) {
    const x = x0 + i * 0.22, y = yc - 0.75 * f(x), keep = i % 3 === 0;
    const op = keep ? 1 : 1 - 0.85 * u;
    s += seg(c, x, yc, x, y, keep ? K("primary") : K("outline"), keep ? 3.5 : 2.5, `opacity="${op.toFixed(2)}"`) + dot(c, x, y, keep ? 0.07 : 0.05, keep ? K("primary") : K("outline"), `opacity="${op.toFixed(2)}"`);
  }
  return s;
}, { bg: C.sch, anim: 2, still: 0.8 });
txt(0.95, 1.98, 6.8, 0.35, "48 kHz → se queda 1 de cada 3 → 16 kHz (1536 → 512 por bloque)", { size: 12, color: C.onv, anim: 3 });
rect(0.6, 4.25, 7.3, 2.5, C.sch, { r: 0.45, anim: 4 });
anim("alias_t", 0.7, 4.35, 7.1, 2.3, (t, c) => {
  const x0 = 1.0, x1 = 7.6, yc = 5.6, fs = 16, sc = 0.16; // 1 in = 0.16 ms
  const ms = (x) => (x - x0) * sc, sh = t * (1 / 2);
  const hi = (x) => Math.cos(TAU * 10 * (ms(x) + sh)), lo = (x) => Math.cos(TAU * 6 * (ms(x) + sh));
  let s = path_(curve(c, x0, x1, yc, 0.6, hi, 500), K("primary"), 2.5, 'opacity="0.75"');
  s += path_(curve(c, x0, x1, yc, 0.6, lo, 300), K("tertiary"), 4);
  for (let k = 0; ; k++) { const tm = k / fs - (sh % (1 / fs)); if (tm < 0) continue; const x = x0 + tm / sc; if (x > x1) break; s += dot(c, x, yc - 0.6 * hi(x), 0.07, K("on")); }
  return s;
}, { bg: C.sch, anim: 4, still: 0.2 });
txt(0.95, 4.38, 6.8, 0.35, [{ t: "10 kHz", bold: true, color: C.primary }, { t: " muestreado a 16 kHz: los puntos caen sobre un tono falso de " }, { t: "6 kHz", bold: true, color: C.tertiary }], { size: 12, color: C.onv, anim: 5 });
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
  ["Beamforming", "combinar varios micrófonos para escuchar mejor en una dirección."],
  ["Bin (banda)", "cada frecuencia que entrega la FFT; separadas fs / N."],
  ["Calibración de fase", "medir la fase real de cada par con ruido desde una dirección conocida y guardar la diferencia con la ideal para corregirla."],
  ["Campo cercano", "fuente tan cerca que el frente de onda llega curvo y no plano."],
  ["Coherencia", "qué tan estable es la fase de un par de una trama a otra (0 a 1)."],
  ["Compuerta", "ganancia única del bloque (1 o 0.1) para las bandas que la máscara no decide."],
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
  ["Longitud de onda (λ)", "lo que mide un ciclo en el aire: λ = c / f."],
  ["Máscara", "ganancia por banda: 1 si la banda viene del arco, 0.1 si no."],
  ["Muestra", "valor de la señal medido en un instante."],
  ["Nyquist", "la mitad de la frecuencia de muestreo: lo máximo que se puede representar."],
  ["Onda plana", "frentes rectos y paralelos de una fuente lejana."],
  ["Ondas estacionarias", "máximos y mínimos fijos que forman los rebotes de un tono en una sala."],
  ["Overlap-add", "reconstruir sumando ventanas traslapadas después de la STFT inversa."],
  ["Par de micrófonos", "dos micrófonos cuyo retardo se compara; 4 micrófonos forman 6 pares."],
  ["PHAT", "dividir cada bin entre su magnitud: solo queda la fase."],
  ["Retardo", "cuánto después llega el sonido a un micrófono que a otro."],
  ["SRP-PHAT", "probar los 360 ángulos sumando el GCC-PHAT de los 6 pares; el máximo es el DOA."],
  ["SRP-PHAT por bin", "lo mismo dentro de una sola banda: los 6 pares votan por cada dirección candidata."],
  ["STFT", "FFT de trozos traslapados: el espectro a lo largo del tiempo."],
  ["Ventana (Hann)", "campana que lleva a cero los bordes del trozo antes de la FFT."],
];
for (let part = 0; part < 2; part++) {
  slide(part === 0
    ? `Glosario, primera parte: los términos de la presentación en orden alfabético, de aliasing a FFT. Sirve como referencia rápida al repasar; cada término se explicó con un dibujo la primera vez que apareció.`
    : `Glosario, segunda parte: de FIR a ventana. Con esto se cierra la cadena de audio: captura, DOA con SRP-PHAT, beamforming, máscara por dirección con compuerta y diezmado a 16 kHz.`);
  header("Glosario", part === 0 ? "Glosario (1 de 2)" : "Glosario (2 de 2)");
  const items = part === 0 ? glos.slice(0, 18) : glos.slice(18);
  items.forEach(([t, d], i) => {
    const col = i < 9 ? 0 : 1, row = i % 9, x = 0.6 + col * 6.15, y = 1.7 + row * 0.56;
    txt(x, y, 5.95, 0.54, [{ t: t + ": ", bold: true, color: C.primary }, { t: d }], { size: 12.5, color: C.on, ls: 1.0, anim: 2 + row });
  });
  img(11.85, 0.45, 0.85, 0.85, part === 0 ? "cookie9_pc.png" : "clover_sc.png", { anim: 1, fx: { k: "spin", dur: part === 0 ? 36 : 32 } });
  footer();
}

// ============================ salida PPTX ============================
// El nombre lleva el grupo de entrada y el índice del elemento, para encontrarlo en el XML.
const nm = (o, i) => (o.anim ? `anim${o.anim}_` : "") + `it${i}`;
const { L: GL2, renderGif } = require("./gifs");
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
      const g = o.t === "gif" ? o
        : o.t === "anim" ? { name: `s${String(si + 1).padStart(2, "0")}_${o.name}`, x: o.x, y: o.y, w: o.w, h: o.h, bg: o.bg, loop: o.loop, fps: o.fps, layers: [o.frame] }
        : autoGif(o, `s${String(si + 1).padStart(2, "0")}_${base}_${i}`);
      if (g) {
        const file = renderGif(g, ANIM);
        sl.addImage({ path: file, x: g.x, y: g.y, w: g.w, h: g.h, objectName, altText: g.name });
        placed[si].push({ t: "img", x: g.x, y: g.y, w: g.w, h: g.h, src: file, gif: g.name, bg: g.bg });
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
const NATIVE_EMPH = false; // los énfasis nativos duplicarían el movimiento de los GIF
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
  .fx,.fx>.shape,.overlay *,.film{animation:none!important}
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
  fs.writeFileSync(path.join(ANIM, "posiciones.csv"), rows.join("\n") + "\n");
  // Réplica del .pptx con los GIF, para revisar posición y bordes (no se publica)
  placed.forEach((items, i) => fs.writeFileSync(path.join(tmp, `pptx_${String(i + 1).padStart(2, "0")}.html`), slideHtml({ items })));
  console.log("ok", deck.length, "diapositivas");
})();
