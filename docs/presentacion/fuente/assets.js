// Genera los gráficos complejos como SVG y los pasa a PNG con Chromium headless.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const OUT = path.resolve(process.argv[2]);
const FONTS = path.resolve(__dirname, "../fuentes");
fs.mkdirSync(OUT, { recursive: true });

const C = {
  primary: "#A8C8FF", onPrimary: "#0A305F", pc: "#284777", opc: "#D6E3FF",
  sc: "#3E4759", osc: "#DAE2F9", tertiary: "#DCBCE0", tc: "#573E5C",
  surface: "#111318", scl: "#191C20", scn: "#1D2024", sch: "#282A2F", schh: "#33353A",
  on: "#E2E2E9", onv: "#C4C6D0", outline: "#8E9099", ov: "#44474E",
};

// Forma "cookie" de M3: círculo con n lóbulos suaves.
function cookie(cx, cy, R, n, a, rot = 0) {
  const pts = [];
  for (let i = 0; i <= 720; i++) {
    const t = (i / 720) * 2 * Math.PI;
    const r = R * (1 - a + a * (Math.cos(n * (t + rot)) + 1) / 2);
    pts.push(`${(cx + r * Math.cos(t)).toFixed(2)},${(cy + r * Math.sin(t)).toFixed(2)}`);
  }
  return `M${pts.join("L")}Z`;
}

const fontCss = `
@font-face{font-family:"Google Sans";font-weight:100 900;src:local("Google Sans"),url(file://${FONTS}/GoogleSans.ttf)}
@font-face{font-family:"Google Sans Code";font-weight:300 800;src:local("Google Sans Code"),url(file://${FONTS}/GoogleSansCode.ttf)}`;

function render(name, w, h, svgBody) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${svgBody}</svg>`;
  fs.writeFileSync(path.join(OUT, name + ".svg"), svg);
  const html = path.join(OUT, name + ".tmp.html");
  fs.writeFileSync(html, `<!doctype html><html><head><style>${fontCss}html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${svg}</body></html>`);
  execFileSync("chromium", ["--headless", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
    "--default-background-color=00000000", `--window-size=${w},${h}`,
    `--screenshot=${path.join(OUT, name + ".png")}`, "file://" + html], { stdio: "ignore" });
  fs.unlinkSync(html);
}

// Formas expresivas
render("cookie12_pc", 1200, 1200, `<path d="${cookie(600, 600, 590, 12, 0.09)}" fill="${C.pc}"/>`);
render("cookie9_primary", 800, 800, `<path d="${cookie(400, 400, 392, 9, 0.12)}" fill="${C.primary}"/>`);
render("cookie7_tertiary", 600, 600, `<path d="${cookie(300, 300, 294, 7, 0.14)}" fill="${C.tertiary}"/>`);
render("cookie9_pc", 800, 800, `<path d="${cookie(400, 400, 392, 9, 0.12)}" fill="${C.pc}"/>`);
render("clover_sc", 800, 800, `<path d="${cookie(400, 400, 392, 4, 0.22, Math.PI / 4)}" fill="${C.sc}"/>`);
render("wavy_scl", 1400, 1400, `<path d="${cookie(700, 700, 690, 16, 0.05)}" fill="${C.scl}"/>`);

// Íconos de Material Symbols (redondeados, rellenos)
const ICONS = path.join(path.dirname(require.resolve("@material-symbols/svg-500/package.json")), "rounded");
const icon = (n, color, out) => {
  const d = fs.readFileSync(path.join(ICONS, n + "-fill.svg"), "utf8").match(/ d="([^"]+)"/)[1];
  render(out, 256, 256, `<g transform="scale(${256 / 960}) translate(0 960)"><path d="${d}" fill="${color}"/></g>`);
};
icon("mic", C.onPrimary, "ic_mic");
icon("vibration", "#3F2844", "ic_vibration");
icon("bolt", C.onPrimary, "ic_bolt");
icon("desktop_windows", C.osc, "ic_screen");
icon("computer", "#3F2844", "ic_pc");
icon("developer_board", C.osc, "ic_board");
icon("graphic_eq", C.onPrimary, "ic_eq");
icon("vibration", C.onPrimary, "ic_vibration_b");
icon("bolt", C.opc, "ic_bolt_l");

// Diagrama polar: arco de enfoque, fuente dentro y fuente fuera
{
  const S = 1000, cx = 500, cy = 500, Rr = 330;
  const dir = (deg, r) => [cx - r * Math.cos(deg * Math.PI / 180), cy - r * Math.sin(deg * Math.PI / 180)];
  const wedge = (a0, a1, r) => {
    const [x0, y0] = dir(a0, r), [x1, y1] = dir(a1, r);
    return `M${cx},${cy}L${x0},${y0}A${r},${r} 0 0 1 ${x1},${y1}Z`;
  };
  const arcs = (deg, n) => {
    // ondas que viajan desde la fuente hacia el centro
    const [sx, sy] = dir(deg, 395);
    let s = "";
    for (let i = 1; i <= n; i++) {
      const r = 50 + i * 38;
      const a = (deg * Math.PI) / 180;
      const ang = Math.atan2(cy - sy, cx - sx);
      const da = 0.42;
      const p0 = [sx + r * Math.cos(ang - da), sy + r * Math.sin(ang - da)];
      const p1 = [sx + r * Math.cos(ang + da), sy + r * Math.sin(ang + da)];
      s += `<path d="M${p0}A${r},${r} 0 0 1 ${p1}" fill="none" stroke-width="10" stroke-linecap="round" opacity="${1 - i * 0.22}"/>`;
    }
    return s;
  };
  const mic = (x, y, n) => `<circle cx="${x}" cy="${y}" r="34" fill="${C.primary}"/><text x="${x}" y="${y + 13}" text-anchor="middle" font-family="Google Sans Code" font-weight="700" font-size="36" fill="${C.onPrimary}">${n}</text>`;
  const h = 70;
  const [inX, inY] = dir(90, 395), [outX, outY] = dir(215, 395);
  const T = (x, y, a, t, sub) => `<text x="${x}" y="${y}" text-anchor="${a}" font-family="Google Sans" font-weight="700" font-size="40" fill="${C.on}">${t}</text><text x="${x}" y="${y + 34}" text-anchor="${a}" font-family="Google Sans" font-size="28" fill="${C.onv}">${sub}</text>`;
  const polarBody = (withArcs) => `
    <path d="${cookie(cx, cy, 370, 14, 0.05)}" fill="${C.scl}"/>
    <path d="${wedge(60, 120, 352)}" fill="${C.pc}"/>
    <circle cx="${cx}" cy="${cy}" r="${Rr}" fill="none" stroke="${C.ov}" stroke-width="4" stroke-dasharray="14 14"/>
    <rect x="${cx - h}" y="${cy - h}" width="${2 * h}" height="${2 * h}" fill="none" stroke="${C.outline}" stroke-width="5"/>
    ${mic(cx - h, cy - h, 1)}${mic(cx + h, cy - h, 2)}${mic(cx - h, cy + h, 3)}${mic(cx + h, cy + h, 4)}
    ${withArcs ? `<g stroke="${C.primary}">${arcs(90, 3)}</g><g stroke="${C.outline}">${arcs(215, 3)}</g>` : ""}
    <path d="${cookie(inX, inY, 54, 8, 0.14)}" fill="${C.primary}"/>
    <path d="M${inX - 18},${inY}l12,14l26,-28" fill="none" stroke="${C.onPrimary}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${outX}" cy="${outY}" r="48" fill="${C.schh}" stroke="${C.outline}" stroke-width="5"/>
    <path d="M${outX - 16},${outY - 16}l32,32M${outX + 16},${outY - 16}l-32,32" stroke="${C.on}" stroke-width="9" stroke-linecap="round"/>
    <text x="${cx}" y="${cy - 200}" text-anchor="middle" font-family="Google Sans" font-weight="700" font-size="28" fill="${C.opc}">enfoque ± apertura</text>
    ${T(16, 492, "start", "0°", "izq.")}${T(984, 492, "end", "180°", "der.")}${T(500, 950, "middle", "270°", "atrás")}${T(580, 66, "start", "90°", "frente")}
  `;
  render("polar", S, S, polarBody(true));
  render("polar_base", S, S, polarBody(false));
}

// Log-mel de entrada y su reconstrucción (ilustrativo)
{
  const W = 800, H = 800, F = 40, B = 32;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const ramp = ["#1A2233", "#1D2A40", "#284777", "#3D64A3", "#6F98D8", "#A8C8FF", "#D6E3FF"];
  const base = [], noisy = [];
  for (let f = 0; f < F; f++) {
    base.push([]); noisy.push([]);
    for (let b = 0; b < B; b++) {
      const y = 1 - b / B; // banda alta arriba
      let v = 0.18 + 0.5 * Math.exp(-((b - 4) ** 2) / 3) + 0.42 * Math.exp(-((b - 9) ** 2) / 2)
        + 0.3 * Math.exp(-((b - 15) ** 2) / 4) + 0.06 * Math.sin(f / 2.5);
      v *= 0.85 + 0.15 * Math.sin(f / 5);
      base[f].push(v);
      noisy[f].push(v + (rnd() - 0.5) * 0.28);
    }
  }
  const draw = (m, name) => {
    let s = `<clipPath id="k"><rect width="${W}" height="${H}" rx="90"/></clipPath><g clip-path="url(#k)">`;
    const cw = W / F, ch = H / B;
    for (let f = 0; f < F; f++) for (let b = 0; b < B; b++) {
      const v = Math.max(0, Math.min(0.999, m[f][b]));
      s += `<rect x="${(f * cw).toFixed(1)}" y="${(H - (b + 1) * ch).toFixed(1)}" width="${(cw + 0.6).toFixed(1)}" height="${(ch + 0.6).toFixed(1)}" fill="${ramp[Math.floor(v * ramp.length)]}"/>`;
    }
    render(name, W, H, s + "</g>");
  };
  draw(noisy, "mel_in");
  draw(base, "mel_out");
}
console.log("ok", fs.readdirSync(OUT).filter((f) => f.endsWith(".png")).length, "png");
