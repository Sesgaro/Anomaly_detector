#!/usr/bin/env python3
"""Graba las ventanas del detector (UDP 5006) en CSV, etiquetadas con las fallas
que reporta la SKR Pico por serie.

    python3 pc/anomaly/record.py datos/sesion1.csv [--skr none]
    python3 pc/anomaly/record.py --self-test
"""
import argparse, csv, glob, os, re, select, socket, struct, sys, termios, time

FEATURES = ["ae", "vib_rms", "vib_crest", "vib_kurt", "i_mean", "i_std"]  # orden de anomaly.h
PORT, MAGIC = 5006, 0x46594152
PKT = struct.Struct("<IIIBB2x6ff")  # 44 bytes
COLUMNS = ["t_pc", "seq", "t_ms", "valid"] + FEATURES + ["score", "level", "fault", "mode"]
FALLA = re.compile(r"\[FALLA (\d+) ms\] (?:motor (\S+) (.+?) = (\d+)|todas quitadas)")
MODO = re.compile(r"\[MODO \d+ ms\] (\w+)")


def parse_packet(data):
    if len(data) != PKT.size:
        return None
    magic, seq, t_ms, valid, level, *rest = PKT.unpack(data)
    if magic != MAGIC:
        return None
    return {"seq": seq, "t_ms": t_ms, "valid": valid, **dict(zip(FEATURES, rest[:6])),
            "score": rest[6], "level": level}


class Faults:
    """Estado de fallas a partir de las líneas [FALLA ...] de stepper_synth."""
    def __init__(self):
        self.active, self.mode = {}, "musica"

    def feed(self, line):
        if mm := MODO.search(line):
            self.mode = mm.group(1)
            return True
        m = FALLA.search(line)
        if not m:
            return False
        if m.group(2) is None:
            self.active.clear()
        elif int(m.group(4)) == 0:
            self.active.pop((m.group(2), m.group(3)), None)
        else:
            self.active[(m.group(2), m.group(3))] = int(m.group(4))
        return True

    def label(self):  # "" = normal
        return ";".join(f"{mot} {kind}={v}" for (mot, kind), v in sorted(self.active.items()))


def open_skr(path):
    if path == "none":
        return None
    if path == "auto":
        found = glob.glob("/dev/serial/by-id/*Stepper_Synth*")
        if not found:
            sys.exit("No encuentro la SKR Pico (RAY-MOD Stepper Synth). Conéctala o usa --skr none.")
        path = found[0]
    fd = os.open(path, os.O_RDONLY | os.O_NOCTTY | os.O_NONBLOCK)
    attr = termios.tcgetattr(fd)
    attr[3] &= ~(termios.ICANON | termios.ECHO)  # crudo; USB CDC ignora la velocidad
    termios.tcsetattr(fd, termios.TCSANOW, attr)
    return fd


def record(out, skr_path):
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("", PORT))
    skr = open_skr(skr_path)
    faults, buf, n = Faults(), b"", 0
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    new = not os.path.exists(out)
    with open(out, "a", newline="") as f:
        w = csv.DictWriter(f, COLUMNS)
        if new:
            w.writeheader()
        print(f"Escuchando UDP {PORT}" + (f", fallas de {skr_path}" if skr else ", sin etiquetas") + ". Ctrl+C para terminar.")
        try:
            while True:
                ready, _, _ = select.select([sock] + ([skr] if skr is not None else []), [], [])
                if skr in ready:
                    buf += os.read(skr, 4096)
                    *lines, buf = buf.split(b"\n")
                    for line in lines:
                        if faults.feed(line.decode(errors="replace")):
                            print(f"  modo {faults.mode}, falla:", faults.label() or "(ninguna)")
                if sock in ready:
                    row = parse_packet(sock.recv(256))
                    if row is None:
                        continue
                    row.update(t_pc=f"{time.time():.3f}", fault=faults.label(), mode=faults.mode)
                    w.writerow(row)
                    f.flush()
                    n += 1
                    if n % 10 == 0:
                        print(f"  {n} ventanas (última: score {row['score']:.3f}, valid {row['valid']})")
        except KeyboardInterrupt:
            print(f"\n{n} ventanas guardadas en {out}")


def self_test():
    x = [0.35, 12.0, 3.1, 3.4, 410.0, 8.0]
    pkt = PKT.pack(MAGIC, 7, 1234, 7, 1, *x, 0.42)
    r = parse_packet(pkt)
    assert PKT.size == 44 and r["seq"] == 7 and r["level"] == 1 and abs(r["vib_crest"] - 3.1) < 1e-6
    assert parse_packet(pkt[:-1]) is None and parse_packet(b"\0" * 44) is None
    f = Faults()
    f.feed("[FALLA 100 ms] motor X diente roto = 50")
    f.feed("[FALLA 200 ms] motor Y patinado = 90")
    assert f.label() == "X diente roto=50;Y patinado=90", f.label()
    f.feed("[FALLA 300 ms] motor X diente roto = 0")
    assert f.label() == "Y patinado=90"
    f.feed("[FALLA 400 ms] todas quitadas")
    assert f.label() == "" and not f.feed("[TMC X] listo")
    assert f.mode == "musica" and f.feed("[MODO 500 ms] impresora") and f.mode == "impresora"
    print("self-test OK")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", nargs="?", help="CSV de salida (se agrega si existe)")
    ap.add_argument("--skr", default="auto", help="puerto serie de la SKR Pico, 'auto' o 'none'")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test:
        self_test()
    elif a.out:
        record(a.out, a.skr)
    else:
        ap.error("falta el CSV de salida")
