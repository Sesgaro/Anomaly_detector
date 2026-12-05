#!/usr/bin/env python3
"""Calcula los datos de las gráficas de la presentación de la cadena de audio y los
guarda en datos.json (deck.js los lee; así no hace falta Python para regenerar).

Réplica en numpy de lo que hace firmware/src/cm7/audio_dsp.c: geometría del arreglo,
GCC-PHAT y SRP-PHAT del DOA, patrón del beamforming, votos de la máscara por bin,
máscara aplicada a una mezcla de dos tonos y respuesta del FIR del diezmado. Además,
espectros y log-mel de las grabaciones de docs/test_gera/turret_opera/ y de dos clips de
entrenamiento del autoencoder (pc/model/data/normal: música e impresora 3D).

    python3 datos.py        (requiere numpy)
"""
import json, os, wave
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
TURRET = os.path.join(REPO, "docs", "test_gera", "turret_opera")

FS, C = 48000, 343.0
A = 0.05105                                      # como audio_dsp.c (102.1 mm entre centros)
MX = np.array([-A, A, -A, A]); MY = np.array([A, A, -A, -A])
PAIRS = [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)]
rng = np.random.default_rng(7)


def u(deg):
    t = np.radians(deg)
    return -np.cos(t), np.sin(t)


def adv(deg):
    """Adelanto de cada micrófono (s) para una fuente en deg (llega antes al más cercano)."""
    ux, uy = u(deg)
    return (MX * ux + MY * uy) / C


def simulate(sources, n, snr_db=25):
    """sources: lista de (señal de largo n + 400, ángulo). Retardos fraccionarios por FFT."""
    out = np.zeros((4, n))
    f = np.fft.rfftfreq(n + 400, 1 / FS)
    for s, deg in sources:
        S = np.fft.rfft(s)
        for m in range(4):
            x = np.fft.irfft(S * np.exp(2j * np.pi * f * adv(deg)[m]), n + 400)
            out[m] += x[200:200 + n]
    p = np.mean(out ** 2)
    return out + rng.normal(0, np.sqrt(p) * 10 ** (-snr_db / 20), out.shape)


def r(x, d=3):
    return np.round(np.asarray(x, float), d).tolist()


D = {}

# ---------- 1. Retardos entre micrófonos ----------
D["lado_muestras"] = round(2 * A / C * FS, 2)
D["diag_muestras"] = round(2 * A * np.sqrt(2) / C * FS, 2)
D["adv45_muestras"] = r(adv(45) * FS, 2)

# ---------- 2. GCC-PHAT y SRP-PHAT (como doa() del firmware) ----------
NFFT, MAXLAG = 2048, 24
b0, b1 = int(np.ceil(200 * NFFT / FS)), int(np.floor(2500 * NFFT / FS))
src_deg = 120
x = simulate([(rng.normal(0, 1, NFFT + 400), src_deg)], NFFT, snr_db=15)
win = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(NFFT) / NFFT)
X = np.fft.rfft(x * win, axis=1)[:, b0:b1 + 1]
k = np.arange(b0, b1 + 1)
lags = np.arange(-MAXLAG, MAXLAG + 1)
gcc = []
for i, j in PAIRS:
    g = X[i] * np.conj(X[j]); g /= np.abs(g) + 1e-20
    gcc.append([float(np.real(np.sum(g * np.exp(2j * np.pi * k * l / NFFT))) / len(k)) for l in lags])
gcc = np.array(gcc)
lagtab = np.array([[-((MX[i] - MX[j]) * u(a)[0] + (MY[i] - MY[j]) * u(a)[1]) * FS / C for i, j in PAIRS] for a in range(360)])
P = np.zeros(360)
for a in range(360):
    for p in range(6):
        xx = lagtab[a, p] + MAXLAG; i0 = int(np.floor(xx)); f = xx - i0
        P[a] += gcc[p, i0] * (1 - f) + gcc[p, i0 + 1] * f
D["gcc"] = {"src": src_deg, "curvas": r(gcc), "esperado": r(lagtab[src_deg], 2), "bins": [b0, b1]}
D["srp"] = {"src": src_deg, "P": r(P), "pico": int(np.argmax(P)), "conf": round(float(P.max() / 6), 2)}

# ---------- 3. Patrón del beamforming hacia 90° (retardos enteros, como beamform()) ----------
a90 = adv(90); dly = np.round((a90 - a90.min()) * FS)
pat = {}
for fr in (500, 1000, 2000, 3000):
    resp = []
    for a in range(0, 360, 2):
        # llegada a cada micrófono: e^{j w adv}; el beamforming retrasa dly muestras
        z = np.mean(np.exp(1j * 2 * np.pi * fr * (adv(a) - dly / FS)))
        resp.append(max(-30.0, 20 * np.log10(abs(z) + 1e-9)))
    pat[str(fr)] = r(resp, 1)
D["patron"] = pat

# ---------- 4. Votos de la máscara por bin (SRP-PHAT por bin, fuente a 100°) ----------
MKN = 1024
klo, khi = int(np.ceil(140 * MKN / FS)), int(np.floor(4000 * MKN / FS))
dirs = np.arange(36) * 10
src_m = 100
def dpair(p, deg):
    i, j = PAIRS[p]; ux, uy = u(deg)
    return ((MX[i] - MX[j]) * ux + (MY[i] - MY[j]) * uy) / C
votos_par, votos_6 = [], []
for kk in range(klo, khi + 1):
    f = kk * FS / MKN
    v = [[np.cos(2 * np.pi * f * (dpair(p, a) - dpair(p, src_m))) for a in dirs] for p in range(6)]
    votos_par.append(r(v[0], 2)); votos_6.append(r(np.sum(v, axis=0) / 6, 2))
D["votos"] = {"src": src_m, "klo": klo, "khi": khi, "par12": votos_par, "seis": votos_6}

# ---------- 5. Máscara aplicada a dos tonos a la vez (réplica de mask_block, sin calibración) ----------
def mask_demo(f_in, f_out, nblk=24, focus=90.0, ap=60.0):
    n = 1536 * nblk
    t = np.arange(n + 400) / FS
    x = simulate([(0.5 * np.sin(2 * np.pi * f_in * t), 90), (0.5 * np.sin(2 * np.pi * f_out * t), 270)], n, snr_db=30)
    beam = np.mean([np.roll(x[m], int(dly[m])) for m in range(4)], axis=0)      # delay-and-sum hacia 90°
    w = np.sqrt(0.5 - 0.5 * np.cos(2 * np.pi * np.arange(MKN) / MKN))
    ph = np.array([[2 * np.pi * dpair(p, a) * FS / MKN for a in dirs] for p in range(6)])   # fase por bin
    indir = np.array([min(abs(a - focus), 360 - abs(a - focus)) <= ap / 2 for a in dirs])
    msm = np.ones(MKN // 2 + 1); gate = 1.0
    out = np.zeros(n); spec_in, spec_out = [], []
    for st in range(0, n - MKN, 512):
        Xm = [np.fft.rfft(x[m, st:st + MKN] * w) for m in range(4)]
        B = np.fft.rfft(beam[st:st + MKN] * w)
        e_in = e_tot = 0.0
        for kk in range(klo, khi + 1):
            P = np.zeros(36)
            for p, (i, j) in enumerate(PAIRS):
                g = Xm[i][kk] * np.conj(Xm[j][kk]); g /= abs(g) + 1e-20
                P += np.real(g * np.exp(-1j * ph[p] * kk))
            inn = P[indir].max() > P[~indir].max()
            e = abs(B[kk]) ** 2; e_tot += e; e_in += e if inn else 0
            msm[kk] = 0.5 * msm[kk] + 0.5 * (1.0 if inn else 0.1)
        e_all = np.sum(np.abs(B[1:MKN // 2]) ** 2)
        frac = e_in / e_tot if e_tot > 0 else 0
        target = 1.0 if (e_tot >= 0.1 * e_all and frac >= 0.5) else 0.1
        gate = 0.5 * gate + 0.5 * target if target > gate else 0.8 * gate + 0.2 * target
        g = np.full(MKN // 2 + 1, gate); g[klo:khi + 1] = msm[klo:khi + 1]
        if st > 4 * 512:
            spec_in.append(np.abs(B) ** 2); spec_out.append(np.abs(B * g) ** 2)
    si, so = np.mean(spec_in, 0), np.mean(spec_out, 0)
    ref = si.max()
    kmax = int(5000 * MKN / FS)
    db = lambda s: r(np.maximum(-60, 10 * np.log10(s[:kmax] / ref + 1e-12)), 1)
    ki, ko = int(round(f_in * MKN / FS)), int(round(f_out * MKN / FS))
    att = lambda kk: round(float(10 * np.log10(so[kk - 1:kk + 2].sum() / si[kk - 1:kk + 2].sum())), 1)
    return {"f_in": f_in, "f_out": f_out, "antes": db(si), "despues": db(so), "att_in": att(ki), "att_out": att(ko), "df": FS / MKN}
D["mascara"] = [mask_demo(700, 1100), mask_demo(2500, 3500)]

# ---------- 6. FIR antialias del diezmado (como au_dsp_init) ----------
T, FC = 159, 7000.0
wc = 2 * FC / FS
tt = np.arange(T) - (T - 1) / 2
h = np.where(tt == 0, wc, np.sin(np.pi * wc * tt) / (np.pi * np.where(tt == 0, 1, tt)))
h *= 0.54 - 0.46 * np.cos(2 * np.pi * np.arange(T) / (T - 1)); h /= h.sum()
Hf = np.fft.rfft(h, 4096); ff = np.fft.rfftfreq(4096, 1 / FS)
sel = ff <= 24000
D["fir"] = {"f": r(ff[sel][::8] / 1000, 3), "db": r(np.maximum(-100, 20 * np.log10(np.abs(Hf[sel][::8]) + 1e-12)), 1),
            "db_8k": round(float(20 * np.log10(abs(Hf[np.argmin(abs(ff - 8000))]))), 1),
            "db_7k": round(float(20 * np.log10(abs(Hf[np.argmin(abs(ff - 7000))]))), 1)}

# ---------- 7. Grabaciones de Turret Opera ----------
def leer(nombre):
    with wave.open(os.path.join(TURRET, nombre)) as w:
        fs = w.getframerate(); a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(float) / 32768
    return fs, a

def logmel(sig, fs, t0, dur, nmel=64, nfft=None, fmax=8000.0, ncols=110):
    nfft = nfft or (1024 if fs == 16000 else 3072)
    hop = nfft // 2
    seg = sig[int(t0 * fs):int((t0 + dur) * fs)]
    w = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(nfft) / nfft)
    frames = [np.abs(np.fft.rfft(seg[i:i + nfft] * w)) ** 2 for i in range(0, len(seg) - nfft, hop)]
    S = np.array(frames).T
    fr = np.fft.rfftfreq(nfft, 1 / fs)
    mel = lambda f: 2595 * np.log10(1 + f / 700)
    imel = lambda m: 700 * (10 ** (m / 2595) - 1)
    edges = imel(np.linspace(mel(50), mel(fmax), nmel + 2))
    M = np.zeros((nmel, len(fr)))
    for b in range(nmel):
        lo, ce, hi = edges[b:b + 3]
        M[b] = np.clip(np.minimum((fr - lo) / (ce - lo), (hi - fr) / (hi - ce)), 0, None)
    L = 10 * np.log10(M @ S + 1e-10)
    idx = np.linspace(0, L.shape[1] - 1, ncols).astype(int)
    L = L[:, idx]
    L = (L - L.max() + 60) / 60                  # 0..1 sobre 60 dB
    return r(np.clip(L, 0, 1), 2)

fs_m, mot = leer("motores_simulados.wav")
fs_c, cel = leer("celular.wav")
fs_h, haz = leer("haz_m7.wav")
# energía por bandas hasta 8 kHz (del motor simulado)
Sm = np.abs(np.fft.rfft(mot)) ** 2; fm = np.fft.rfftfreq(len(mot), 1 / fs_m)
tot = Sm[(fm > 0) & (fm <= 8000)].sum()
D["bandas_motor"] = [round(float(100 * Sm[(fm > a) & (fm <= b)].sum() / tot), 1) for a, b in ((0, 1000), (1000, 2000), (2000, 4000), (4000, 8000))]
# espectro promedio (dB) del motor simulado, 0–8 kHz, en 160 puntos
edges = np.linspace(0, 8000, 161)
spec = [Sm[(fm >= edges[i]) & (fm < edges[i + 1])].mean() for i in range(160)]
spec = 10 * np.log10(np.array(spec) / max(spec))
D["espectro_motor"] = r(np.maximum(-60, spec), 1)
D["logmel"] = {
    "motor": logmel(mot, fs_m, 20.0, 6.0),
    "celular": logmel(cel, fs_c, 20.0, 6.0),
    "haz": logmel(haz, fs_h, 33.1, 6.0),
}

# ---------- Clips reales de entrenamiento del autoencoder (pc/model/data/normal, 16 kHz) ----------
NORMAL = os.path.join(REPO, "pc", "model", "data", "normal")
CLIPS = {"musica": "musica_20261201_220439_1805_00039905.wav",        # motores tocando una canción
         "impresora": "impresora_20261201_212623_0240_00000368.wav"}  # motores en modo impresora 3D


def leer_clip(nombre):
    with wave.open(os.path.join(NORMAL, nombre)) as w:
        assert w.getframerate() == 16000 and w.getnchannels() == 1
        return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(float) / 32768


clip = {k: leer_clip(v) for k, v in CLIPS.items()}
D["clips"] = CLIPS

# Ventana de Hann sobre un trozo real: 256 muestras (16 ms) del clip de música, sin la deriva lenta.
# Se elige el trozo más fuerte cuya nota dominante esté entre 500 y 1100 Hz y cuyos bordes no coincidan.
NH = 256
x = clip["musica"] - np.convolve(clip["musica"], np.ones(320) / 320, "same")
hw = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(NH) / NH)


def apto(i):
    t = x[i:i + NH] / np.max(np.abs(x[i:i + NH]))
    fpk = np.argmax(np.abs(np.fft.rfft(t * hw, 4096))) * 16000 / 4096
    return 500 <= fpk <= 1100 and abs(t[0] - t[-1]) > 0.8


k0 = max((i for i in range(0, len(x) - NH, NH // 4) if apto(i)), key=lambda i: np.sum(x[i:i + NH] ** 2))
tro = x[k0:k0 + NH] / np.max(np.abs(x[k0:k0 + NH]))


def esp_db(v, npad=8192, fmax=4000.0, npts=128):
    """Espectro (dB respecto a su máximo, piso −80) de 0 a fmax en npts puntos (máximo de cada tramo)."""
    S = np.abs(np.fft.rfft(v, npad)) ** 2
    S = S[: int(fmax / 16000 * npad)]
    S = S.reshape(npts, -1).max(1)
    return r(np.maximum(-80, 10 * np.log10(S / S.max() + 1e-12)), 1)


D["hann"] = {"t0": round(k0 / 16000, 3), "trozo": r(tro, 3), "sin": esp_db(tro), "con": esp_db(tro * hw)}

# STFT de 64 columnas (ventana 1024, salto 512) sobre el clip de impresora, en 64 bandas mel de 50 Hz a 4 kHz
NF, HOP, NCOL = 1024, 512, 64
x = clip["impresora"]
i0 = int(1.0 * 16000)
seg = x[i0:i0 + NF + HOP * NCOL]                       # logmel() toma range(0, len − NF, HOP): 64 ventanas
hp = seg - np.convolve(seg, np.ones(320) / 320, "same")  # sin la deriva lenta (< 50 Hz) para dibujar la onda
env = np.abs(hp[: NF + HOP * (NCOL - 1)]).reshape(-1, 130).max(1)
D["stft"] = {"t0": i0 / 16000, "spec": logmel(seg, 16000, 0.0, len(seg) / 16000, fmax=4000.0, ncols=NCOL),
             "env": r(env / env.max(), 3)}

# Espectro promedio (0–8 kHz), energía por bandas y log-mel de los 10 s de cada clip
D["clip_espectro"], D["clip_bandas"], D["clip_logmel"] = {}, {}, {}
for k, x in clip.items():
    S = np.abs(np.fft.rfft(x)) ** 2; f = np.fft.rfftfreq(len(x), 1 / 16000)
    tot = S[(f > 0) & (f <= 8000)].sum()
    D["clip_bandas"][k] = [round(float(100 * S[(f > a) & (f <= b)].sum() / tot), 1) for a, b in ((0, 1000), (1000, 2000), (2000, 4000), (4000, 8000))]
    e = [S[(f >= edges[i]) & (f < edges[i + 1])].mean() for i in range(160)]
    D["clip_espectro"][k] = r(np.maximum(-60, 10 * np.log10(np.array(e) / max(e))), 1)
    D["clip_logmel"][k] = logmel(x, 16000, 0.0, len(x) / 16000)

# Compuerta del bloque (mask_block() en audio_dsp.c): una ganancia por salto de 512 muestras, 3 por bloque.
# Escenario de 12 bloques (36 saltos); por fase: (bloques, block_in, low_ok, frac, etiqueta)
FASES = [(2, 0, 0, 0.6, "ruido de fondo"), (3, 1, 1, 0.8, "motor en el arco"), (3, 0, 1, 0.25, "domina una fuente de fuera"),
         (2, 0, 1, 0.7, "sin DOA válido; 140 Hz–4 kHz del arco"), (2, 0, 0, 0.6, "ruido de fondo")]
g, gate_t, gate_g = 1.0, [], []                        # el firmware arranca con la compuerta abierta
for nb, bi, lo, fr, _ in FASES:
    for _h in range(3 * nb):
        tgt = 1.0 if (bi or (lo and fr >= 0.5)) else 0.1
        g = 0.5 * g + 0.5 * tgt if tgt > g else 0.8 * g + 0.2 * tgt
        gate_t.append(tgt); gate_g.append(g)
assert abs(0.5 * 0.1 + 0.5 - 0.55) < 1e-9 and min(gate_g) >= 0.1
D["compuerta"] = {"fases": [[nb, lbl] for nb, _, _, _, lbl in FASES], "obj": gate_t, "g": r(gate_g, 4)}

with open(os.path.join(HERE, "datos.json"), "w") as f:
    json.dump(D, f, separators=(",", ":"))
print("datos.json:", {k: (v if isinstance(v, (int, float)) else type(v).__name__) for k, v in D.items()})
print("bandas del motor (0-1, 1-2, 2-4, 4-8 kHz %):", D["bandas_motor"])
print("SRP pico", D["srp"]["pico"], "conf", D["srp"]["conf"], "| FIR a 7 y 8 kHz:", D["fir"]["db_7k"], D["fir"]["db_8k"])
print("clips:", D["clip_bandas"], "| Hann t0", D["hann"]["t0"])
print("máscara:", [(m["f_in"], m["att_in"], m["f_out"], m["att_out"]) for m in D["mascara"]])
