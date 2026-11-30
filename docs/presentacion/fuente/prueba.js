// prueba_canva_gif.pptx: una diapositiva con un GIF incrustado y un texto.
const path = require("path");
const pptxgen = require("pptxgenjs");
const OUT = path.resolve(process.argv[2]);
const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE";
pres.title = "Prueba de GIF en Canva";
const s = pres.addSlide();
s.background = { color: "111318" };
s.addImage({ path: path.join(OUT, "animados", require("fs").readdirSync(path.join(OUT, "animados")).find((f) => /^s02_cookie9_primary_\d+\.gif$/.test(f))), x: 0.9, y: 1.85, w: 3.8, h: 3.8, objectName: "cookie_gif", altText: "Cookie girando (GIF)" });
s.addText([
  { text: "¿Esta forma gira?", options: { fontFace: "Google Sans", fontSize: 48, bold: true, color: "A8C8FF", breakLine: true } },
  { text: "Si gira en Canva, los GIF del .pptx se conservan. Si queda fija, Canva los convirtió en imagen.", options: { fontFace: "Google Sans", fontSize: 22, color: "E2E2E9" } },
], { x: 5.4, y: 2.2, w: 7.2, h: 3.0, margin: 0, isTextBox: true, valign: "top", fit: "none" });
const file = path.join(OUT, "prueba_canva_gif.pptx");
// sin entradas de carpeta en el ZIP (algunos servicios no abren el archivo si las tiene)
pres.writeFile({ fileName: file }).then(() => { require("child_process").execFileSync("zip", ["-dq", file, "*/"]); console.log("ok"); });
