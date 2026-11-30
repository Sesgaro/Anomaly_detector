// RAY-MOD: genera el .pptx (editable en Canva) y una réplica HTML por diapositiva para las vistas previas.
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
  txt(0.6, 6.98, 4, 0.3, "RAY-MOD", { size: 12, bold: true, cs: 1, color: C.outline });
  txt(11.7, 6.98, 1.0, 0.3, String(n).padStart(2, "0"), { font: F.m, size: 12, color: C.outline, align: "right" });
};
// Texto centrado sobre una forma
const label = (x, y, w, h, runs, o = {}) => txt(x, y, w, h, runs, { align: "center", valign: "middle", ...o });

// =============================== 1. Portada ===============================
slide(`Presentación del proyecto RAY-MOD, un detector de anomalías embebido para motores.

La idea en una frase: la placa escucha el motor con cuatro micrófonos, ubica de dónde viene el sonido, se queda solo con lo que llega desde el motor y lo compara con lo que aprendió del motor funcionando bien. A eso le suma vibración y corriente para decidir un nivel de alerta.

Todo corre en una NUCLEO-H745ZI-Q, que tiene dos núcleos: un Cortex-M7 para el audio y un Cortex-M4 para todo lo demás.`);
img(7.85, 0.75, 5.1, 5.1, "cookie12_pc.png", { anim: 2, fx: { k: "spin", dur: 96 } });
{
  const cx = 10.4, cy = 3.3, s = 1.0, d = 0.72;
  const P = [[cx - s, cy - s, 1], [cx + s, cy - s, 2], [cx + s, cy + s, 4], [cx - s, cy + s, 3]];   // en orden de contorno; 3 atrás-izq, 4 atrás-der (como la PCB)
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % 4];
    line(x1, y1, x2, y2, C.opc, 2.5, { dash: "dash", anim: 3 });
  }
  ell(cx - 0.1, cy - 0.1, 0.2, 0.2, C.primary, { anim: 3 });
  for (const [x, y, n] of P) {
    ell(x - d / 2, y - d / 2, d, d, C.primary, { anim: 3, fx: { k: "pulse", s: 1.1, dur: 1, delay: n * 0.3 }, bg: C.pc, num: String(n) });
    label(x - d / 2, y - d / 2, d, d, String(n), { font: F.m, size: 22, bold: true, color: C.onPrimary, anim: 3, pptx: false });
  }
  txt(cx - 1.2, cy + s + 0.5, 2.4, 0.35, "10 cm", { size: 15, color: C.opc, align: "center", anim: 3 });
}
img(12.0, 5.15, 1.2, 1.2, "cookie7_tertiary.png", { anim: 4, morph: C.tertiary, fx: { k: "spin", dur: 28 } });
ell(8.9, 6.45, 0.42, 0.42, C.sch, { anim: 4, fx: { k: "float", dy: -0.2, dur: 4 } });
ell(12.3, 0.45, 0.34, 0.34, C.pc, { anim: 4, fx: { k: "float", dx: -0.1, dy: 0.16, dur: 4, delay: 0.6 } });
kicker(0.7, 1.25, "Proyecto del Tec · Sistemas embebidos", C.primary, { anim: 1 });
txt(0.7, 1.6, 7.2, 0.85, "Detector de Anomalías:", { font: F.h, size: 42, bold: true, anim: 1 });
txt(0.62, 2.35, 7.3, 2.0, "RAY-MOD", { font: F.h, size: 104, bold: true, color: C.primary, anim: 1 });
txt(0.7, 4.5, 6.6, 1.0, "Escucha un motor, ubica de dónde viene el sonido y avisa cuando algo suena, vibra o consume distinto.",
  { size: 20, color: C.onv, ls: 1.1, anim: 2 });
{
  let x = 0.7;
  for (const [t, w, fill, col] of [["NUCLEO-H745ZI-Q", 2.55, C.sc, C.osc], ["Cortex-M7 + M4", 2.15, C.pc, C.opc], ["4 micrófonos · 10 cm", 2.55, C.schh, C.on]]) {
    pill(x, 5.85, w, 0.56, fill, { anim: 4 });
    label(x, 5.85, w, 0.56, t, { size: 15, bold: true, color: col, anim: 4 });
    x += w + 0.18;
  }
}

// =========================== 2. Problema y objetivo ===========================
slide(`El problema: un motor que empieza a fallar no se rompe de golpe. Antes cambia cómo suena, cómo vibra y cuánta corriente pide (por ejemplo, cuando el control oscila o hay golpeteo mecánico).

El objetivo es detectar esos cambios en tiempo real dentro de la propia placa, sin depender de la PC, y reportarlos con cuatro niveles: normal, advertencia, anomalía y falla.

Tres fuentes de información:
- Sonido: cuatro micrófonos INMP441 en un cuadrado de 10 cm.
- Vibración: IMU MPU-9250 por I2C.
- Corriente: monitor INA3221, que mide la línea de 12 V del motor.

Para probarlo, la máquina vigilada son tres motores a pasos controlados por una SKR Pico que tocan música por USB-MIDI. Las fallas se provocan a propósito con mensajes MIDI: un "diente roto" (se salta pasos), patinado (baja la corriente), desafinado, paso irregular o cambio de modo del driver.`);
header("01 · El problema", "Que el motor avise antes de fallar");
img(11.55, 0.45, 1.15, 1.15, "clover_sc.png", { anim: 1, fx: { k: "spin", dur: 32 } });
rect(0.6, 2.05, 5.7, 4.6, C.sc, { r: 0.55, anim: 2 });
txt(0.95, 2.4, 5.0, 2.0, [
  { t: "Una falla cambia cómo " }, { t: "suena", bold: true, color: "FFFFFF" }, { t: ", cómo " },
  { t: "vibra", bold: true, color: "FFFFFF" }, { t: " y cuánta " }, { t: "corriente", bold: true, color: "FFFFFF" }, { t: " pide el motor." },
], { size: 26, color: C.osc, ls: 1.05, anim: 2 });
kicker(0.95, 4.65, "Objetivo", C.primary, { anim: 3 });
txt(0.95, 5.0, 5.0, 1.4, "Detectarlo en tiempo real, en la propia placa, y avisar con cuatro niveles de alerta.",
  { size: 19, color: C.on, ls: 1.1, anim: 3 });
img(6.75, 1.95, 2.95, 2.95, "cookie9_primary.png", { anim: 4, fx: { k: "spin", dur: 36 } });
img(7.9, 2.45, 0.65, 0.65, "ic_mic.png", { anim: 4, fx: { k: "pulse", s: 1.15, dur: 0.8 }, bg: C.primary });
label(6.75, 3.15, 2.95, 0.55, "Sonido", { font: F.h, size: 28, bold: true, color: C.onPrimary, anim: 4 });
label(6.75, 3.68, 2.95, 0.35, "4 micrófonos", { size: 15, color: C.onPrimary, anim: 4 });
pill(10.0, 2.3, 2.7, 2.0, C.tertiary, { anim: 5 });
img(10.35, 2.6, 0.6, 0.6, "ic_vibration.png", { anim: 5, fx: { k: "shake", dx: 0.04, dur: 2 }, bg: C.tertiary });
txt(10.35, 3.2, 2.2, 0.45, "Vibración", { font: F.h, size: 24, bold: true, color: C.onTertiary, anim: 5 });
txt(10.35, 3.65, 2.2, 0.35, "MPU-9250", { size: 15, color: C.onTertiary, anim: 5 });
ell(8.95, 4.45, 2.25, 2.25, C.pc, { anim: 6 });
img(9.8, 4.75, 0.55, 0.55, "ic_bolt_l.png", { anim: 6, fx: { k: "pulse", s: 1.2, dur: 0.5, delay: 0.3 }, bg: C.pc });
label(8.95, 5.3, 2.25, 0.45, "Corriente", { font: F.h, size: 24, bold: true, color: C.opc, anim: 6 });
label(8.95, 5.73, 2.25, 0.35, "INA3221", { size: 15, color: C.opc, anim: 6 });
footer(2);

// =============================== 3. Hardware ===============================
slide(`El cerebro es una NUCLEO-H745ZI-Q con el STM32H745: un Cortex-M7 (aquí a 400 MHz, el máximo con la alimentación SMPS directa de la Nucleo) y un Cortex-M4 a 200 MHz, con Ethernet integrado y 1 MB de flash por núcleo.

Sensores y periféricos:
- 4× INMP441: micrófonos MEMS con salida I2S digital, en un cuadrado de 10.2 cm entre centros (1 adelante-izquierda, 2 adelante-derecha, 3 atrás-izquierda, 4 atrás-derecha). Comparten reloj, así que se muestrean exactamente al mismo tiempo, algo crítico para el DOA.
- MPU-9250: acelerómetro y giroscopio de 3 ejes por I2C1 a 400 kHz.
- INA3221: tres canales de corriente y voltaje. Canal 1 = línea de 12 V del motor, canal 2 = 5 V de la Nucleo, canal 3 = 3.3 V. Sus pines de alerta van a interrupciones del M4.
- BTT TFT35: pantalla táctil de 3.5" de una impresora 3D. Tiene su propio microcontrolador (STM32F207) y le cargamos un firmware propio con LVGL; la H745 la actualiza sola por UART.
- SKR Pico (RP2040 + 4 drivers TMC2209) con 3 motores a pasos sobre una caja de resonancia: es la máquina vigilada. Toca música por USB-MIDI y las fallas se provocan con mensajes MIDI en el canal 16.
- PC: recibe por Ethernet el estado, el detector y el audio filtrado (para escucharlo y grabar datos de entrenamiento).
- Todo va en una PCB propia diseñada en KiCad, un shield que se monta sobre la Nucleo.`);
header("02 · Hardware", "Las piezas del sistema");
img(11.75, 0.45, 0.95, 0.95, "cookie9_pc.png", { anim: 1, fx: { k: "spin", dur: 36, dir: -1 } });
rect(0.6, 2.0, 4.5, 4.75, C.pc, { r: 0.5, anim: 2 });
img(0.95, 2.35, 0.75, 0.75, "ic_board.png", { anim: 2 });
txt(0.95, 3.2, 4.0, 0.55, "NUCLEO-H745ZI-Q", { font: F.h, size: 26, bold: true, color: C.opc, anim: 2 });
txt(0.95, 3.75, 4.0, 0.35, "STM32H745 · doble núcleo", { size: 16, color: C.opc, anim: 2 });
pill(0.95, 4.4, 3.3, 0.5, C.primary, { anim: 3 });
label(0.95, 4.4, 3.3, 0.5, [{ t: "Cortex-M7 · ", bold: true }, { t: "400", font: F.m, bold: true }, { t: " MHz", bold: true }], { size: 15, color: C.onPrimary, anim: 3 });
pill(0.95, 5.02, 3.3, 0.5, C.sc, { anim: 3 });
label(0.95, 5.02, 3.3, 0.5, [{ t: "Cortex-M4 · ", bold: true }, { t: "200", font: F.m, bold: true }, { t: " MHz", bold: true }], { size: 15, color: C.osc, anim: 3 });
txt(0.95, 5.8, 3.9, 0.7, "Ethernet integrado · 2 × 1 MB de flash", { size: 15, color: C.opc, anim: 3 });
{
  const tiles = [
    ["cookie", "ic_mic.png", "4× INMP441", "Micrófonos I2S en un cuadrado de 10 cm"],
    [C.tertiary, "ic_vibration.png", "MPU-9250", "Vibración: acelerómetro y giroscopio"],
    [C.primary, "ic_bolt.png", "INA3221", "Corriente del motor, 5 V y 3.3 V"],
    [C.sc, "ic_screen.png", "BTT TFT35", "Pantalla táctil con firmware propio"],
    [C.tertiary, "ic_eq.png", "SKR Pico", "3 motores a pasos: música y fallas por MIDI"],
    ["square", "ic_board.png", "PCB propia", "Shield en KiCad sobre la Nucleo"],
  ];
  tiles.forEach(([shape, icon, t, s], i) => {
    const x = 5.4 + (i % 2) * 3.75, y = 2.0 + Math.floor(i / 2) * 1.65, a = 3 + Math.floor(i / 2);
    rect(x, y, 3.55, 1.45, C.sch, { r: 0.4, anim: a });
    const ix = x + 0.28, iy = y + 0.33, d = 0.8;
    if (shape === "cookie") img(ix - 0.05, iy - 0.05, d + 0.1, d + 0.1, "cookie9_primary.png", { anim: a, fx: { k: "spin", dur: 36 }, bg: C.sch });
    else if (shape === "square") rect(ix, iy, d, d, C.sc, { r: 0.22, anim: a });
    else ell(ix, iy, d, d, shape, { anim: a });
    img(ix + 0.17, iy + 0.17, d - 0.34, d - 0.34, icon, { anim: a });
    txt(x + 1.3, y + 0.27, 2.1, 0.4, t, { size: 18, bold: true, anim: a });
    txt(x + 1.3, y + 0.68, 2.1, 0.6, s, { size: 13, color: C.onv, ls: 1.05, anim: a });
  });
}
footer(3);

// =========================== 4. Doble núcleo ===========================
slide(`El STM32H745 tiene dos núcleos y los repartimos así:

Cortex-M7 a 400 MHz, sin sistema operativo: solo audio. Al arrancar configura la alimentación y los relojes mientras el M4 duerme, y luego lo despierta con un semáforo de hardware (HSEM). Después procesa el audio en bloques de 32 ms: captura por SAI y DMA, DOA, beamforming, máscara por dirección con compuerta, log-mel y autoencoder.

Cortex-M4 a 200 MHz con FreeRTOS: todo lo demás, repartido en tareas.
- supervisor: vigila el latido del M7; si se detiene, el sistema pasa a FALLA (fail-safe).
- sensores: lee el INA3221 y el MPU-9250 por I2C1 a 400 kHz.
- pantalla: enlace por USART2, actualización del firmware de la pantalla, estado a 10 Hz, botón y LEDs.
- scope: manda muestras crudas de los micrófonos a la PC.
- log: mensajes por USART3.
- red: Ethernet (LwIP); manda a la PC por UDP el estado, las variables del detector cada segundo y el audio filtrado a 16 kHz.

En sensores corre además el Isolation Forest, que junta cada segundo el score del autoencoder, la vibración y la corriente.

Se comunican por memoria compartida en la SRAM4 (dirección 0x38000000), marcada como no cacheable en el M7. Cada publicación usa un contador de secuencia: impar mientras se escribe, par cuando está completa, así el M4 nunca lee datos a medias.`);
header("03 · Arquitectura", "Dos núcleos, un solo chip");
ell(11.85, 0.55, 0.5, 0.5, C.pc, { anim: 1, fx: { k: "float", dy: 0.18, dur: 4 } });
ell(11.35, 1.15, 0.28, 0.28, C.tertiary, { anim: 1, fx: { k: "float", dy: -0.14, dur: 2, delay: 0.4 } });
rect(0.6, 2.0, 6.4, 3.65, C.pc, { r: 0.6, anim: 2 });
kicker(1.0, 2.3, "Cortex-M7 · audio", C.primary, { anim: 2 });
txt(1.0, 2.6, 5.0, 1.1, "400 MHz", { font: F.h, size: 64, bold: true, color: C.opc, anim: 2 });
pill(1.0, 3.75, 1.55, 0.42, C.primary, { anim: 2 });
label(1.0, 3.75, 1.55, 0.42, "sin RTOS", { size: 14, bold: true, color: C.onPrimary, anim: 2 });
txt(1.0, 4.4, 5.7, 1.15, [
  { t: "Captura de los 4 micrófonos por SAI + DMA", bullet: true, br: true },
  { t: "DOA, beamforming y máscara por dirección", bullet: true, br: true },
  { t: "Log-mel y autoencoder", bullet: true },
], { size: 17, color: C.opc, para: 4, anim: 3 });
rect(7.2, 2.0, 5.5, 3.65, C.sc, { r: 0.6, anim: 2 });
kicker(7.6, 2.3, "Cortex-M4 · resto", C.primary, { anim: 2 });
txt(7.6, 2.6, 4.5, 1.1, "200 MHz", { font: F.h, size: 64, bold: true, color: C.osc, anim: 2 });
pill(7.6, 3.75, 1.45, 0.42, C.secondary, { anim: 2 });
label(7.6, 3.75, 1.45, 0.42, "FreeRTOS", { size: 14, bold: true, color: C.onSecondary, anim: 2 });
for (const [t, x, y, w] of [["supervisor", 7.6, 4.4, 1.65], ["sensores", 9.4, 4.4, 1.45], ["pantalla", 11.0, 4.4, 1.4], ["scope", 7.6, 4.98, 1.1], ["log", 8.85, 4.98, 0.8], ["red", 9.8, 4.98, 0.8]]) {
  pill(x, y, w, 0.45, C.sch, { anim: 4 });
  label(x, y, w, 0.45, t, { font: F.m, size: 14, bold: true, color: C.primary, anim: 4 });
}
line(3.8, 5.65, 3.8, 5.92, C.outline, 2.5, { anim: 5 });
line(9.95, 5.65, 9.95, 5.92, C.outline, 2.5, { anim: 5 });
ell(3.73, 5.6, 0.14, 0.14, C.primary, { anim: 5, fx: { k: "travel", dy: 0.28, dur: 1 } });
ell(9.88, 5.86, 0.14, 0.14, C.tertiary, { anim: 5, fx: { k: "travel", dy: -0.28, dur: 1, delay: 0.5 } });
pill(0.6, 5.92, 12.1, 0.85, C.tc, { anim: 5 });
txt(1.0, 5.92, 4.6, 0.85, "Memoria compartida · SRAM4", { size: 20, bold: true, color: C.otc, valign: "middle", anim: 5 });
txt(5.5, 5.92, 6.85, 0.85, "0x38000000 · resultados + latido · secuencia impar/par", { font: F.m, size: 14, color: C.otc, valign: "middle", align: "right", anim: 5 });
footer(4);

// =========================== 5. Cadena de audio ===========================
slide(`Todo avanza en bloques de 32 ms: el DMA del SAI entrega 1536 muestras por canal a 48 kHz. Cada bloque produce un ángulo, una trama nueva y una inferencia.

1. Captura: los 4 INMP441 por SAI1 A (maestro) y B (síncrono), mismo reloj, 48 kHz.
2. DOA con SRP-PHAT: FFT de 2048 puntos, banda de 200 a 2500 Hz, los 6 pares de micrófonos y una rejilla de 1°. El GCC se evalúa solo en los ±24 retardos posibles en vez de hacer una IFFT completa.
3. Beamforming delay-and-sum hacia el enfoque: una sola señal, alineada con el motor.
4. Máscara por dirección con compuerta: 513 bandas de 47 Hz; solo deja pasar lo que viene del arco de interés. Las 32 bandas de 140 Hz a 1.6 kHz se deciden una por una; las demás, con la compuerta del bloque (ver la siguiente diapositiva).
5. Diezmado ×3 a 16 kHz con un FIR antialias: el autoencoder no necesita más de 8 kHz de ancho de banda.
6. Log-mel: ventana de 1024 muestras (64 ms), paso de 512 (32 ms), 64 bandas.
7. Autoencoder: entrada de 5 tramas (192 ms); su error de reconstrucción es el score.

Por qué 48 kHz para el DOA: con micrófonos a 10.2 cm el retardo máximo es de 0.30 ms en los lados y 0.42 ms en diagonal, es decir 14 y 20 muestras a 48 kHz. A 16 kHz serían menos de 7 y el ángulo saldría mucho más grueso.`);
header("04 · Cadena de audio", "Del micrófono al score, cada 32 ms");
img(11.45, 0.4, 1.15, 1.15, "clover_sc.png", { anim: 1, fx: { k: "spin", dur: 32 } });
pill(0.6, 3.38, 12.1, 1.04, C.tc, { anim: 2, pptx: false });
pill(0.6, 3.38, 7.95, 1.04, C.pc, { anim: 2, pptx: false });
gifI({ name: "s05_riel", x: 0.6, y: 3.18, w: 12.2, h: 1.44, loop: 4, fps: 15, layers: [
  GL.rect({ x: 0.6, y: 3.38, w: 12.1, h: 1.04, color: C.tc }), GL.rect({ x: 0.6, y: 3.38, w: 7.95, h: 1.04, color: C.pc }),
  GL.travel({ x0: 0.86, y0: 3.9, x1: 12.4, y1: 3.9, d: 0.22, color: C.opc }),
  GL.cookie({ cx: 1.25 + 6 * 1.8, cy: 3.9, d: 1.44 * 0.98, n: 7, a: 0.14, color: C.tertiary, spin: 1 }),
] }, { anim: 2 });
ell(0.75, 3.79, 0.22, 0.22, C.opc, { anim: 3, fx: { k: "travel", dx: 11.65, dur: 4 }, pptx: false });
{
  const steps = [
    ["Captura", "SAI + DMA · 48 kHz"], ["DOA", "SRP-PHAT · FFT 2048"], ["Beamforming", "delay-and-sum"],
    ["Máscara", "+ compuerta · 513 bandas"], ["Diezmado", "48 → 16 kHz"], ["Log-mel", "64 bandas"], ["Autoencoder", "error = score"],
  ];
  const cy = 3.9;
  steps.forEach(([t, s], i) => {
    const cx = 1.25 + i * 1.8, a = 3 + i;
    if (i === 6) {
      img(cx - 0.72, cy - 0.72, 1.44, 1.44, "cookie7_tertiary.png", { anim: a, fx: { k: "spin", dur: 28 }, pptx: false });
      label(cx - 0.72, cy - 0.72, 1.44, 1.44, "7", { font: F.m, size: 26, bold: true, color: C.onTertiary, anim: a });
    } else {
      const fill = i < 4 ? C.primary : C.tertiary, col = i < 4 ? C.onPrimary : C.onTertiary;
      ell(cx - 0.42, cy - 0.42, 0.84, 0.84, fill, { anim: a });
      label(cx - 0.42, cy - 0.42, 0.84, 0.84, String(i + 1), { font: F.m, size: 22, bold: true, color: col, anim: a });
    }
    const w = 2.4, x = Math.max(0.6, Math.min(12.7 - w, cx - w / 2)), al = x === 0.6 ? "left" : x === 12.7 - w ? "right" : "center";
    if (i % 2 === 0) {
      txt(x, 2.0, w, 1.2, [{ t, font: F.h, size: 21, bold: true, br: true }, { t: s, size: 14, color: C.onv }], { align: al, valign: "bottom", anim: a });
    } else {
      txt(x, 4.62, w, 1.2, [{ t, font: F.h, size: 21, bold: true, br: true }, { t: s, size: 14, color: C.onv }], { align: al, anim: a });
    }
  });
}
pill(0.6, 6.05, 5.6, 0.55, C.pc, { anim: 10 });
label(0.6, 6.05, 5.6, 0.55, [{ t: "48", font: F.m, bold: true }, { t: " kHz", bold: true }, { t: " · 4 canales · 1536 muestras por bloque" }], { size: 14, color: C.opc, anim: 10 });
pill(6.4, 6.05, 6.3, 0.55, C.tc, { anim: 10 });
label(6.4, 6.05, 6.3, 0.55, [{ t: "16", font: F.m, bold: true }, { t: " kHz", bold: true }, { t: " · 1 canal (el haz) · 512 muestras por bloque" }], { size: 14, color: C.otc, anim: 10 });
footer(5);

// ====================== 6. Ignorar otros ángulos ======================
slide(`Vista desde arriba: 0° es la izquierda, 90° el frente, 180° la derecha y 270° atrás. El usuario elige en la pantalla un enfoque (hacia el motor) y una apertura; eso define el arco azul.

Beamforming (delay-and-sum): un sonido lejano llega como una onda plana y toca primero a los micrófonos más cercanos. Si a cada micrófono se le aplica el retardo justo (máximo 24 muestras a 48 kHz), las cuatro señales que vienen del enfoque quedan alineadas y al sumarlas se refuerzan; las de otras direcciones siguen desalineadas y se cancelan en parte. Contra ruido difuso da hasta 6 dB (10·log10 de 4).

Pero con un arreglo de 10 cm el beamforming solo no alcanza: por debajo de ~1 kHz el arreglo es mucho más chico que la longitud de onda y casi no filtra (justo donde está el zumbido del motor), y por encima de ~1.7 kHz aparece aliasing espacial.

Por eso filtra la máscara por dirección. El audio se parte en 513 bandas de 47 Hz (STFT de 1024 puntos a 48 kHz, con salto de 512). En las 32 bandas de 140 Hz a 1.6 kHz, en cada una se calcula de dónde viene comparando la fase entre los micrófonos de cada lado del cuadrado: si viene del arco pasa, si no se atenúa 20 dB. Así se separan sonidos que suenan al mismo tiempo desde direcciones distintas, aun en los graves donde el beamforming no filtra.

Arriba de 1.6 kHz la fase se vuelve ambigua, así que decide la compuerta del bloque: abre si la fuente dominante (SRP-PHAT) o la mayor parte de lo grave viene del arco, y si no cierra a −20 dB, con un desvanecimiento para no cortar de golpe.

Resultados: en simulación, con un tono de frente y otro desde atrás al mismo tiempo, el de frente pasa entero y el de atrás baja 27 dB. En la placa, un sonido que llegó desde 148° salió 22 dB más bajo que en los micrófonos. Cuesta 4 % más de CPU del M7 y agrega 11 ms de retraso. Si más de la mitad de los bloques de los últimos 2 s vienen de fuera, se levanta una bandera de interferencia.

La tira de bandas de la diapositiva es esquemática (no a escala): muestra qué parte decide la máscara banda por banda y qué parte decide la compuerta.`);
header("05 · Filtro espacial", "Solo escucha hacia el motor");
img(0.55, 1.85, 5.05, 5.05, "polar.png", { anim: 2, special: "polar" });
// Beamforming (compacto)
rect(6.1, 2.0, 6.6, 1.3, C.pc, { r: 0.45, anim: 3 });
txt(6.45, 2.13, 4.0, 0.45, "Beamforming", { font: F.h, size: 22, bold: true, color: C.opc, anim: 3 });
txt(6.45, 2.6, 3.5, 0.6, "Alinea los 4 micrófonos hacia el enfoque y los suma.", { size: 14, color: C.opc, ls: 1.05, anim: 3 });
txt(10.4, 2.1, 2.0, 0.6, "6 dB", { font: F.h, size: 34, bold: true, color: C.primary, align: "right", anim: 4 });
txt(10.0, 2.72, 2.4, 0.35, "más contra ruido difuso", { size: 12, color: C.opc, align: "right", anim: 4 });
// Máscara + compuerta: tira de bandas (no a escala)
rect(6.1, 3.45, 6.6, 3.3, C.sch, { r: 0.45, anim: 5 });
txt(6.45, 3.6, 4.0, 0.45, "Máscara + compuerta", { font: F.h, size: 22, bold: true, anim: 5 });
txt(6.45, 4.05, 3.6, 0.3, [{ t: "513", font: F.m, bold: true, color: C.on }, { t: " bandas de " }, { t: "47", font: F.m, bold: true, color: C.on }, { t: " Hz (STFT de 1024 a 48 kHz)" }], { size: 12, color: C.onv, anim: 5 });
txt(10.4, 3.55, 2.0, 0.55, "−22 dB", { font: F.h, size: 30, bold: true, color: C.primary, align: "right", anim: 6 });
txt(9.6, 4.05, 2.8, 0.3, "a un sonido de atrás, en la placa", { size: 12, color: C.onv, align: "right", anim: 6 });
txt(6.55, 4.42, 0.9, 0.28, "140 Hz", { font: F.m, size: 12, color: C.onv, align: "center", anim: 7 });
txt(9.79, 4.42, 0.9, 0.28, "1.6 kHz", { font: F.m, size: 12, color: C.onv, align: "center", anim: 7 });
txt(11.45, 4.42, 0.9, 0.28, "24 kHz", { font: F.m, size: 12, color: C.onv, align: "right", anim: 7 });
pill(6.45, 4.72, 0.5, 0.5, C.tc, { anim: 7 });
for (let i = 0; i < 32; i++) {
  const enArco = (i * 7) % 5 < 2; // ilustrativo: unas bandas vienen del arco y otras no
  pill(7.05 + i * 0.1, 4.72, 0.07, 0.5, enArco ? C.primary : C.ov,
    { anim: 7, fx: enArco ? { k: "pulseY", s: 0.55, dur: 1, delay: (i % 8) * 0.12, html: true } : undefined });
}
pill(10.3, 4.72, 2.05, 0.5, C.tc, { anim: 7 });
label(10.3, 4.72, 2.05, 0.5, "compuerta", { size: 12, bold: true, color: C.otc, anim: 7 });
txt(6.45, 5.3, 3.4, 0.55, [{ t: "32", font: F.m, bold: true, color: C.on }, { t: " bandas, una por una: pasa solo si viene del arco" }], { size: 12, color: C.onv, ls: 1.05, anim: 8 });
txt(9.95, 5.3, 2.4, 0.55, "el resto y < 140 Hz: compuerta del bloque", { size: 12, color: C.onv, ls: 1.05, align: "right", anim: 8 });
pill(6.45, 5.95, 3.05, 0.62, C.okC, { anim: 9 });
txt(6.7, 5.95, 2.7, 0.62, [{ t: "Abierta: ", bold: true }, { t: "la fuente dominante o lo grave viene del arco" }], { size: 12, color: C.okT, valign: "middle", ls: 1.0, anim: 9 });
pill(9.65, 5.95, 2.7, 0.62, C.schh, { anim: 9 });
txt(9.9, 5.95, 2.4, 0.62, [{ t: "Cerrada: ", bold: true }, { t: "−20 dB, con desvanecimiento" }], { size: 12, color: C.on, valign: "middle", ls: 1.0, anim: 9 });
footer(6);

// =========================== 7. Autoencoder ===========================
slide(`El autoencoder es una red que comprime su entrada a un cuello de botella pequeño y luego intenta reconstruirla.

Se entrena solo con sonido normal del motor. Así aprende a reconstruir muy bien lo que es normal y mal lo que nunca ha visto. El error de reconstrucción (qué tan distinta sale la salida de la entrada) es el score de anomalía: bajo cuando todo está bien, alto cuando el sonido cambia.

Entrada: 5 tramas log-mel de 64 bandas (192 ms de audio, 320 valores), estandarizadas. Cada 32 ms entra una trama nueva y sale un score.

Un detalle importante: el modelo se debe entrenar con audio que pasó por la misma cadena de la placa (mismo micrófono, beamforming hacia el motor, diezmado a 16 kHz). Con otra ganancia u otra posición los niveles en dB cambian y la estandarización deja de servir.

Las imágenes del espectrograma son ilustrativas.`);
header("06 · Autoencoder", "Aprende solo cómo suena lo normal");
img(11.75, 0.45, 0.95, 0.95, "cookie9_pc.png", { anim: 1, fx: { k: "spin", dur: 36 } });
img(0.6, 2.05, 2.55, 2.55, "mel_in.png", { anim: 2 });
txt(0.6, 4.72, 2.55, 0.35, "Entrada · 5 tramas × 64 bandas", { size: 13, color: C.onv, align: "center", anim: 2 });
{
  const hs = [2.55, 1.9, 1.25, 0.7, 1.25, 1.9, 2.55], cy = 3.325;
  hs.forEach((h, i) => {
    const x = 3.55 + i * 0.68;
    pill(x, cy - h / 2, 0.44, h, i === 3 ? C.tertiary : C.primary, { anim: i < 3 ? 3 : i === 3 ? 4 : 5, fx: { k: "pulseY", s: 0.84, dur: 1, delay: i * 0.12 } });
  });
  txt(3.4, 4.72, 2.2, 0.35, "comprime", { size: 13, color: C.onv, align: "center", anim: 3 });
  txt(6.05, 4.72, 2.0, 0.35, "reconstruye", { size: 13, color: C.onv, align: "center", anim: 5 });
}
img(8.6, 2.05, 2.55, 2.55, "mel_out.png", { anim: 7 });
txt(8.6, 4.72, 2.55, 0.35, "Reconstrucción", { size: 13, color: C.onv, align: "center", anim: 7 });
img(11.35, 2.6, 1.4, 1.4, "cookie7_tertiary.png", { anim: 8, fx: { k: "spin", dur: 28 } });
label(11.35, 2.6, 1.4, 1.4, [{ t: "error", font: F.h, size: 22, bold: true, br: true }, { t: "= score", size: 13 }], { color: C.onTertiary, anim: 8 });
rect(0.6, 5.35, 5.95, 1.3, C.okC, { r: 0.45, anim: 9 });
ell(0.95, 5.67, 0.26, 0.26, C.ok, { anim: 9 });
txt(1.35, 5.55, 5.0, 0.45, "Sonido normal", { font: F.h, size: 22, bold: true, color: C.okT, anim: 9 });
txt(1.35, 6.03, 5.0, 0.45, "La red lo reconstruye bien → error bajo", { size: 15, color: C.okT, anim: 9 });
rect(6.75, 5.35, 5.95, 1.3, C.anomC, { r: 0.45, anim: 10 });
ell(7.1, 5.67, 0.26, 0.26, C.anom, { anim: 10 });
txt(7.5, 5.55, 5.0, 0.45, "Sonido nuevo", { font: F.h, size: 22, bold: true, color: C.anomT, anim: 10 });
txt(7.5, 6.03, 5.0, 0.45, "No lo sabe reconstruir → error alto → anomalía", { size: 15, color: C.anomT, anim: 10 });
footer(7);

// =========================== 8. Resultados ===========================
slide(`Todo medido en la placa con el contador de ciclos (DWT) del M7 a 400 MHz.

- DOA, beamforming y máscara por dirección con los 4 micrófonos: alrededor de 21 % de CPU del M7 (la máscara suma 4 %; antes de ella eran 17 %).
- Autoencoder: el log-mel de una trama tarda 195 µs y la red de 64 bandas (unos 100 mil MACs) 1.37 ms, unos 4 % más de CPU. La red es más lenta de lo que su tamaño sugiere (~5.5 ciclos por MAC) porque los 391 KB de pesos float32 no caben en la caché y se leen de la flash en cada inferencia.
- Todo eso cabe con mucho margen en cada bloque de 32 ms: el M7 queda alrededor del 25 %, con cerca del 75 % libre.
- Verificación contra la PC con un vector de prueba: el error de reconstrucción coincide (0.3453) y el log-mel difiere menos de 0.001 dB.

Para llegar ahí hizo falta compilar con la FPU (PlatformIO no la activa y los float iban por software, unas 11 veces más lento), -O3 en el DSP, la flash con 1 estado de espera y evaluar el GCC solo en los 49 retardos útiles.`);
header("07 · Resultados en la placa", "Cabe de sobra en el M7");
ell(12.0, 0.55, 0.45, 0.45, C.sc, { anim: 1, fx: { k: "float", dy: 0.18, dur: 4 } });
rect(0.6, 2.0, 4.6, 2.6, C.pc, { r: 0.5, anim: 2 });
txt(0.95, 2.15, 4.0, 1.4, "~21 %", { font: F.h, size: 76, bold: true, color: C.opc, anim: 2 });
txt(0.95, 3.6, 4.0, 0.8, "CPU del M7 con DOA, beamforming y máscara", { size: 16, color: C.opc, ls: 1.05, anim: 2 });
rect(5.4, 2.0, 3.4, 2.6, C.tertiary, { r: 1.0, anim: 3, fx: { k: "morphR" } });
txt(5.8, 2.15, 2.8, 1.4, "+4 %", { font: F.h, size: 76, bold: true, color: C.onTertiary, anim: 3 });
txt(5.8, 3.6, 2.8, 0.8, "con el autoencoder", { size: 16, color: C.onTertiary, anim: 3 });
rect(9.0, 2.0, 3.7, 2.6, C.sch, { r: 0.5, anim: 4 });
txt(9.35, 2.15, 3.1, 1.4, "= PC", { font: F.h, size: 76, bold: true, color: C.primary, anim: 4 });
txt(9.35, 3.6, 3.1, 0.8, "mismo error de reconstrucción que en la PC", { size: 16, color: C.onv, ls: 1.05, anim: 4 });
txt(0.6, 4.9, 8, 0.35, "Un bloque de 32 ms (1536 muestras a 48 kHz)", { size: 15, color: C.onv, anim: 5 });
pill(0.6, 5.35, 12.1, 0.78, C.schh, { anim: 5, pptx: false });
gifI({ name: "s08_bloque_32ms", x: 0.6, y: 5.3, w: 12.1, h: 0.88, loop: 4, fps: 15, layers: [
  GL.rect({ x: 0.6, y: 5.35, w: 12.1, h: 0.78, color: C.schh }),
  GL.travel({ x0: 0.655, y0: 5.74, x1: 12.6, y1: 5.74, color: C.outline, rect: { w: 0.07, h: 0.88 }, linear: true }),
  GL.rect({ x: 0.6, y: 5.35, w: 2.54, h: 0.78, color: C.primary }),
  GL.circle({ cx: 3.59, cy: 5.74, d: 0.78, color: C.tertiary, pulse: { s: 1.08, cycles: 2 } }),
] }, { anim: 5 });
pill(0.62, 5.3, 0.07, 0.88, C.outline, { anim: 7, fx: { k: "travel", dx: 11.95, dur: 4 }, pptx: false });
pill(0.6, 5.35, 2.54, 0.78, C.primary, { anim: 6, grow: true, pptx: false });
pill(3.2, 5.35, 0.78, 0.78, C.tertiary, { anim: 7, fx: { k: "pulse", s: 1.08, dur: 1 }, pptx: false });
txt(4.3, 5.35, 8.1, 0.78, [{ t: "log-mel ", color: C.onv }, { t: "195", font: F.m, bold: true }, { t: " µs", bold: true }, { t: "  ·  red ", color: C.onv }, { t: "1.37", font: F.m, bold: true }, { t: " ms", bold: true }, { t: "  por bloque", color: C.onv }],
  { size: 17, valign: "middle", anim: 7 });
txt(0.6, 6.22, 2.0, 0.35, "DOA ~21 %", { size: 13, bold: true, color: C.primary, anim: 6 });
txt(3.12, 6.22, 1.6, 0.35, "AE ~4 %", { size: 13, bold: true, color: C.tertiary, anim: 7 });
txt(9.7, 6.22, 3.0, 0.35, "libre ~ 75 %", { size: 13, bold: true, color: C.onv, align: "right", anim: 7 });
footer(8);

// ====================== 9. Precisión contra reacción ======================
slide(`Cada 32 ms sale un error de reconstrucción, pero un solo valor es ruidoso. El score es la media de las últimas N ventanas. Más ventanas = score más estable y mejor AUC, pero se tarda más en reaccionar.

Retraso ≈ 32 ms del bloque + 192 ms de las 5 tramas + N × 32 ms + 1.6 ms de cálculo. El cálculo del modelo es menos del 1 % del retraso: lo que manda es N.

Medido con el modelo de 64 bandas sobre ToyCar (1080 clips normales y 1059 con anomalía):
N = 1: 0.26 s, AUC 0.683
N = 8: 0.49 s, AUC 0.711
N = 16: 0.74 s, AUC 0.726
N = 32: 1.25 s, AUC 0.740
N = 64: 2.28 s, AUC 0.758
N = 128: 4.33 s, AUC 0.782

El AUC sube sin un codo claro, pero cada segundo extra rinde menos: de 16 a 32 ventanas gana 0.03 de AUC por segundo, de 32 a 64 solo 0.02 y de 64 a 128 0.01. Por eso se eligió N = 32, unos 1.25 s. Coincide con lo que reporta un autoencoder igual al de MLPerf Tiny.

Si hiciera falta reaccionar antes se pueden usar dos medias: una corta (8 a 16 ventanas) para la advertencia y la de 32 para la anomalía. Una falla provocada en el motor debería ser mucho más clara que las anomalías sutiles de ToyCar; los números se volverán a medir con grabaciones reales.

Nota: el eje del AUC empieza en 0.60 para que se vean las diferencias.`);
header("08 · Promedio del score", "Precisión contra reacción");
img(11.85, 0.45, 0.85, 0.85, "clover_sc.png", { anim: 1, fx: { k: "spin", dur: 32, dir: -1 } });
txt(0.6, 1.72, 8.4, 0.35, "Promediar más ventanas mejora el AUC, pero tarda más en avisar", { size: 16, color: C.onv, anim: 1 });
{
  const rows = [[1, 0.26, 0.683], [8, 0.49, 0.711], [16, 0.74, 0.726], [32, 1.25, 0.740], [64, 2.28, 0.758], [128, 4.33, 0.782]];
  const y0 = 2.62, dy = 0.66, bx = 1.75, bmax = 4.3, ax = 7.25, amax = 1.0;
  txt(0.6, 2.2, 1.0, 0.3, "N", { size: 13, bold: true, color: C.onv, anim: 2 });
  txt(bx, 2.2, 3.0, 0.3, "Retraso total", { size: 13, bold: true, color: C.onv, anim: 2 });
  txt(ax, 2.2, 1.7, 0.3, "AUC (desde 0.60)", { size: 13, bold: true, color: C.onv, anim: 2 });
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
  txt(0.6, 6.6, 8.6, 0.3, "Modelo de 64 bandas · ToyCar: 1080 clips normales y 1059 con anomalía", { size: 12, color: C.outline, anim: 9 });
}
rect(9.45, 2.05, 3.25, 4.7, C.pc, { r: 0.6, anim: 9 });
kicker(9.8, 2.4, "Elegido", C.primary, { anim: 9 });
txt(9.8, 2.7, 2.8, 1.0, "N = 32", { font: F.h, size: 46, bold: true, color: C.opc, anim: 9 });
txt(9.8, 3.75, 2.7, 0.9, [{ t: "≈ ", bold: true, size: 22 }, { t: "1.25", font: F.m, bold: true, size: 22 }, { t: " s", bold: true, size: 22, br: true }, { t: "de retraso", size: 16 }], { color: C.opc, anim: 10 });
txt(9.8, 4.75, 2.7, 0.4, [{ t: "AUC ", size: 16 }, { t: "0.740", font: F.m, bold: true, size: 18 }], { color: C.opc, anim: 10 });
txt(9.8, 5.3, 2.65, 1.3, "Después, cada segundo extra rinde cada vez menos.", { size: 14, color: C.opc, ls: 1.05, anim: 10 });
footer(9);

// =========================== 10. Alertas y pantalla ===========================
slide(`Cuatro niveles de alerta, con los mismos colores en la pantalla y en la presentación:
- Normal: error de reconstrucción, vibración y corriente dentro del rango normal.
- Advertencia: se superó el umbral bajo o hay una tendencia creciente. Se registra y se notifica.
- Anomalía: se superó el umbral alto de forma sostenida. Se notifica y se puede reducir la referencia del motor.
- Falla: pico de corriente peligroso (el pin CRITICAL del INA3221 genera una interrupción inmediata), o falla del propio detector, por ejemplo si el M7 deja de mandar su latido. Hay que detener el motor.

La pantalla BTT TFT35 tiene firmware propio (LVGL, interfaz Material Expressive). Muestra el nivel, el ángulo del sonido, el score, la vibración y la corriente, y permite ajustar los umbrales, el ángulo de enfoque y la apertura sin usar la PC. La H745 la actualiza sola por UART cuando cambia su firmware.

En camino: en lugar de umbrales fijos, un Isolation Forest en el M4 combina cada segundo seis variables (score del autoencoder, vibración RMS, factor de cresta y curtosis, corriente media y su variación) para decidir el nivel. Ya corre en la placa y se exporta desde la PC verificado contra scikit-learn; falta entrenarlo con grabaciones reales, etiquetadas con las fallas que provoca la SKR Pico.`);
header("09 · Alertas", "Cuatro niveles, a la vista");
ell(12.0, 0.55, 0.45, 0.45, C.sc, { anim: 1, fx: { k: "float", dx: -0.12, dy: 0.12, dur: 4 } });
{
  const lv = [
    ["Normal", "Todo dentro del rango normal", C.ok, C.okC, C.okT],
    ["Advertencia", "Superó el umbral bajo o va subiendo", C.warn, C.warnC, C.warnT],
    ["Anomalía", "Umbral alto superado de forma sostenida", C.anom, C.anomC, C.anomT],
    ["Falla", "Pico de corriente o detector caído: detener", C.fail, C.failC, C.failT],
  ];
  lv.forEach(([n, d, dot, bg, fg], i) => {
    const x = 0.6 + i * 0.35, y = 2.0 + i * 0.97, w = 5.9, h = 0.84, a = 2 + i;
    pill(x, y, w, h, bg, { anim: a });
    ell(x + 0.3, y + h / 2 - 0.14, 0.28, 0.28, dot, { anim: a, fx: i === 3 ? { k: "pulse", s: 1.3, dur: 0.5 } : undefined, bg: bg });
    txt(x + 0.8, y + 0.08, 4.9, 0.4, n, { font: F.h, size: 21, bold: true, color: fg, anim: a });
    txt(x + 0.8, y + 0.45, 4.9, 0.32, d, { size: 13, color: fg, anim: a });
  });
}
rect(7.65, 1.95, 5.05, 3.55, C.schh, { r: 0.35, anim: 6 });
rect(7.85, 2.15, 4.65, 3.15, C.surface, { r: 0.14, anim: 6 });
pill(8.05, 2.35, 1.55, 0.4, C.okC, { anim: 7 });
ell(8.17, 2.48, 0.14, 0.14, C.ok, { anim: 7, fx: { k: "pulse", s: 1.4, dur: 1 }, bg: C.okC });
txt(8.38, 2.35, 1.2, 0.4, "Normal", { size: 13, bold: true, color: C.okT, valign: "middle", anim: 7 });
txt(8.05, 2.85, 2.2, 0.75, "90°", { font: F.h, size: 44, bold: true, anim: 7 });
txt(8.05, 3.55, 2.4, 0.3, "ángulo del sonido", { size: 12, color: C.onv, anim: 7 });
txt(8.05, 4.0, 1.5, 0.3, "score", { size: 12, color: C.onv, anim: 7 });
pill(8.05, 4.32, 2.5, 0.22, C.schh, { anim: 7 });
pill(8.05, 4.32, 0.85, 0.22, C.primary, { anim: 7, fx: { k: "pulseX", s: 1.9, dur: 2 }, bg: C.schh });
pill(8.05, 4.75, 1.15, 0.36, C.sch, { anim: 7 });
label(8.05, 4.75, 1.15, 0.36, "vibración", { size: 12, color: C.on, anim: 7 });
pill(9.3, 4.75, 1.15, 0.36, C.sch, { anim: 7 });
label(9.3, 4.75, 1.15, 0.36, "corriente", { size: 12, color: C.on, anim: 7 });
img(10.75, 2.5, 1.55, 1.55, "cookie9_pc.png", { anim: 8, fx: { k: "spin", dur: 36 } });
label(10.75, 2.5, 1.55, 1.55, [{ t: "±30°", font: F.m, bold: true, size: 16, br: true }, { t: "apertura", size: 12 }], { color: C.opc, anim: 8 });
pill(10.75, 4.32, 1.55, 0.79, C.primary, { anim: 8 });
label(10.75, 4.32, 1.55, 0.79, "umbrales", { size: 14, bold: true, color: C.onPrimary, anim: 8 });
txt(7.65, 5.58, 5.05, 0.32, "BTT TFT35 con firmware propio", { size: 13, color: C.onv, align: "center", anim: 8 });
pill(0.6, 6.05, 12.1, 0.72, null, { line: C.tertiary, lw: 1.75, dash: "dash", anim: 9 });
txt(0.95, 6.05, 2.4, 0.72, "En camino", { size: 13, bold: true, cs: 2, color: C.tertiary, valign: "middle", caps: true, anim: 9 });
txt(3.1, 6.05, 9.4, 0.72, [{ t: "Isolation Forest", bold: true }, { t: " en el M4: audio + vibración + corriente · falta entrenarlo" }], { size: 16, valign: "middle", anim: 9 });
footer(10);

// =============================== 11. Cierre ===============================
slide(`Para cerrar, RAY-MOD en cuatro verbos:
- Escucha: cuatro micrófonos muestreados con el mismo reloj a 48 kHz.
- Ubica: SRP-PHAT da el ángulo de la fuente dominante en cada bloque de 32 ms.
- Filtra: el beamforming refuerza lo que viene del motor y la máscara por dirección deja pasar, frecuencia por frecuencia, solo lo que llega del arco.
- Compara: el autoencoder, entrenado solo con sonido normal, mide qué tan distinto suena el motor; con la vibración y la corriente se decide el nivel de alerta.

Todo en tiempo real dentro de la NUCLEO-H745ZI-Q, usando alrededor de una cuarta parte del M7.

Gracias. Preguntas.`);
pill(0.6, 1.0, 3.9, 1.2, C.primary, { anim: 1 });
label(0.6, 1.0, 3.9, 1.2, "Escucha", { font: F.h, size: 40, bold: true, color: C.onPrimary, anim: 1 });
img(4.75, 0.6, 2.4, 2.4, "cookie9_pc.png", { anim: 2, fx: { k: "spin", dur: 36 } });
label(4.75, 0.6, 2.4, 2.4, "Ubica", { font: F.h, size: 36, bold: true, color: C.opc, anim: 2 });
rect(0.6, 2.55, 2.75, 2.15, C.sc, { r: 0.7, anim: 3, fx: { k: "morphR" } });
label(0.6, 2.55, 2.75, 2.15, "Filtra", { font: F.h, size: 36, bold: true, color: C.osc, anim: 3 });
img(3.6, 3.0, 2.5, 2.5, "cookie7_tertiary.png", { anim: 4, morph: C.tertiary, fx: { k: "spin", dur: 56, dir: -1 } });
label(3.6, 3.0, 2.5, 2.5, "Compara", { font: F.h, size: 28, bold: true, color: C.onTertiary, anim: 4 });
txt(7.5, 2.0, 5.3, 1.7, "Gracias", { font: F.h, size: 92, bold: true, color: C.primary, anim: 5 });
txt(7.6, 3.75, 5.1, 0.6, "¿Preguntas?", { size: 32, color: C.on, anim: 6 });
pill(7.6, 4.65, 3.0, 0.5, C.sc, { anim: 6 });
label(7.6, 4.65, 3.0, 0.5, "NUCLEO-H745ZI-Q", { size: 15, bold: true, color: C.osc, anim: 6 });
ell(12.15, 6.3, 0.45, 0.45, C.pc, { anim: 7, fx: { k: "float", dy: -0.2, dur: 4 } });
ell(6.6, 5.85, 0.3, 0.3, C.tertiary, { anim: 7, fx: { k: "float", dx: 0.12, dy: -0.12, dur: 2, delay: 0.5 } });
ell(12.35, 0.6, 0.3, 0.3, C.sch, { anim: 7, fx: { k: "float", dy: 0.16, dur: 4, delay: 0.2 } });
txt(0.6, 6.25, 9, 0.45, [{ t: "Detector de Anomalías: ", color: C.onv }, { t: "RAY-MOD", bold: true, color: C.primary }], { size: 18, anim: 7 });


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
  pres.title = "Detector de Anomalías: RAY-MOD";
  pres.theme = { headFontFace: F.h, bodyFontFace: F.b };
  for (const [si, s] of deck.entries()) {
    const sl = pres.addSlide();
    placed[si] = [];
    sl.background = { color: C.surface };
    s.items.forEach((o, i) => {
      const objectName = nm(o, i);
      if (o.pptx === false) return;
      const base = o.file ? o.file.replace(".png", "") : o.special || o.t;
      const g = o.t === "gif" ? o : autoGif(o, `s${String(si + 1).padStart(2, "0")}_${base}_${i}`);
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
<title>Detector de Anomalías: RAY-MOD</title>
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
  .fx,.fx>.shape,.overlay *{animation:none!important}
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
  const pptxFile = path.join(OUT, "RAY-MOD.pptx");
  await writePptx(pptxFile);
  await addAnimations(pptxFile);
  fs.writeFileSync(path.join(OUT, "RAY-MOD.html"), deckHtml());
  const prev = path.join(OUT, "preview");
  fs.mkdirSync(prev, { recursive: true });
  const tmp = path.join(process.env.RAYMOD_TMP || require("os").tmpdir(), "raymod-html");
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
