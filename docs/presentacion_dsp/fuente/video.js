// Un MP4 en bucle de 8 s por diapositiva, capturado del HTML cuadro por cuadro (tiempo controlado,
// sin depender de la velocidad de la máquina). Todas las animaciones continuas cierran su ciclo en 8 s.
// Uso: node video.js <docs/presentacion> [diapositivas separadas por coma]
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const puppeteer = require("puppeteer-core");

const DIR = path.resolve(process.argv[2]);
const OUT = path.join(DIR, "video");
const FPS = 25, LOOP = 8, T0 = 3; // T0: ya terminaron las entradas
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const HTML = path.join(DIR, "cadena_audio.html");
  const total = (fs.readFileSync(HTML, "utf8").match(/<section class="slide"/g) || []).length, only = process.argv[3] ? process.argv[3].split(",").map(Number) : null;
  for (let n = 1; n <= total; n++) {
    if (only && !only.includes(n)) continue;
    // un navegador por diapositiva: la memoria no se acumula entre videos
    const browser = await puppeteer.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium", args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars"] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    await page.goto(`file://${HTML}#${n}`, { waitUntil: "load" });
    await page.reload({ waitUntil: "load" }); // el cambio de #n no recarga: así cada diapositiva arranca en t = 0
    await page.evaluate(() => document.fonts.ready);
    const file = path.join(OUT, `cadena_audio_${String(n).padStart(2, "0")}.mp4`);
    const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-i", "-",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-preset", "slow", "-movflags", "+faststart", file]);
    for (let i = 0; i < FPS * LOOP; i++) {
      const T = T0 + i / FPS;
      await page.evaluate((T) => {
        document.getAnimations().forEach((a) => { a.pause(); a.currentTime = T * 1000; });
        document.querySelectorAll("svg").forEach((s) => { if (s.pauseAnimations) { s.pauseAnimations(); s.setCurrentTime(T); } });
      }, T);
      const buf = await page.screenshot({ type: "png" });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
    }
    ff.stdin.end();
    await new Promise((r) => ff.on("close", r));
    await browser.close();
    console.log(path.basename(file), (fs.statSync(file).size / 1e6).toFixed(1) + " MB");
  }
})();
