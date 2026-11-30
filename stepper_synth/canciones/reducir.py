#!/usr/bin/env python3
"""Reduce un MIDI a N voces para el stepper synth (1 motor por voz): melodía,
bajo y las líneas que se mueven, sin repetir la melodía en otra octava.

    python3 reducir.py cancion.mid [--voces 3] [-o salida.mid]
    python3 reducir.py --self-test
"""
import argparse, os, struct, sys


def vlq_read(d, p):
    v = 0
    while True:
        b = d[p]; p += 1
        v = (v << 7) | (b & 0x7F)
        if b < 0x80:
            return v, p


def vlq(x):
    out = [x & 0x7F]
    while x > 0x7F:
        x >>= 7
        out.insert(0, (x & 0x7F) | 0x80)
    return bytes(out)


def read(path):
    """(pulsos por negra, [(tick, nota, on)], [(tick, tempo µs)])"""
    d = open(path, "rb").read()
    if d[:4] != b"MThd":
        sys.exit(f"{path}: no es un archivo MIDI")
    div = struct.unpack(">H", d[12:14])[0]
    if div & 0x8000:
        sys.exit("MIDI con tiempo SMPTE: no soportado")
    pos, notes, tempos = 14, [], []
    while pos + 8 <= len(d):
        tag, ln = d[pos:pos + 4], struct.unpack(">I", d[pos + 4:pos + 8])[0]
        t, pos = d[pos + 8:pos + 8 + ln], pos + 8 + ln
        if tag != b"MTrk":
            continue
        p = tick = run = 0
        while p < len(t):
            dt, p = vlq_read(t, p)
            tick += dt
            st = t[p]
            if st == 0xFF:
                typ = t[p + 1]
                ln, p = vlq_read(t, p + 2)
                if typ == 0x51:
                    tempos.append((tick, int.from_bytes(t[p:p + 3], "big")))
                p += ln
                continue
            if st in (0xF0, 0xF7):
                ln, p = vlq_read(t, p + 1)
                p += ln
                continue
            if st & 0x80:
                run, p = st, p + 1
            n = 1 if run & 0xF0 in (0xC0, 0xD0) else 2
            a, p = t[p:p + n], p + n
            if run & 0xF0 in (0x80, 0x90) and run & 0x0F != 9:
                notes.append((tick, a[0], run & 0xF0 == 0x90 and a[1] > 0))
    return div, notes, tempos


def reduce(notes, voices, min_late=0):
    """Notas de salida (tick, nota, on) con a lo más `voices` sonando a la vez.
    Una nota que entra tarde (ya sonaba) y dura menos de `min_late` ticks se
    descarta: si no, los cruces de notas sostenidas suenan a tartamudeo."""
    by_tick = {}
    for tick, k, on in notes:
        by_tick.setdefault(tick, []).append((k, on))
    held = {}      # notas originales que suenan
    since = {}     # nota original -> tick del último ataque
    playing = {}   # nota que suena -> (índice de su encendido en out, entró tarde)
    out = []
    for tick in sorted(by_tick):
        onsets = set()
        for k, on in sorted(by_tick[tick], key=lambda e: e[1]):  # primero los apagados
            if on:
                held[k] = 1
                since[k] = tick
                onsets.add(k)
            else:
                held.pop(k, None)  # como un sintetizador: el apagado termina la nota aunque se haya atacado dos veces
        want = set()
        if held:
            top, low = max(held), min(held)
            rest = [k for k in held if k not in (top, low)]
            rest.sort(key=lambda k: (k % 12 != top % 12, since[k], k), reverse=True)  # octavas de la melodía al final
            want = set(([top, low] + rest)[:voices])
        for k in sorted((playing.keys() - want) | (playing.keys() & onsets)):  # sale, o se vuelve a tocar
            i, late = playing.pop(k)
            if late and tick - out[i][0] < min_late:
                out[i] = None
            else:
                out.append((tick, k, False))
        for k in sorted(want - playing.keys()):
            playing[k] = (len(out), k not in onsets)
            out.append((tick, k, True))
    return [e for e in out if e]


def write(path, div, notes, tempos):
    ev = [(t, 0, b"\xff\x51\x03" + us.to_bytes(3, "big")) for t, us in tempos]
    ev += [(t, 1 if on else 0, bytes([0x90 if on else 0x80, k, 100 if on else 0])) for t, k, on in notes]
    ev.sort(key=lambda e: (e[0], e[1]))   # en el mismo tick: tempo y apagados antes que encendidos
    trk, last = b"", 0
    for t, _, b in ev:
        trk += vlq(t - last) + b
        last = t
    trk += b"\x00\xff\x2f\x00"
    with open(path, "wb") as f:
        f.write(b"MThd" + struct.pack(">IHHH", 6, 0, 1, div) + b"MTrk" + struct.pack(">I", len(trk)) + trk)


def tick_at(sec, div, tempos):
    """Segundos -> tick con el mapa de tempos."""
    t, last, us = 0.0, 0, 500000
    for tt, u in sorted(tempos):
        if t + (tt - last) * us / div / 1e6 >= sec:
            break
        t += (tt - last) * us / div / 1e6
        last, us = tt, u
    return last + int((sec - t) * 1e6 * div / us)


def drop_low(notes, tick, below):
    """Desde `tick`, sin notas más graves que `below`: corta las que sonaban y no deja entrar nuevas."""
    keep = [n for n in notes if not (n[1] < below and n[0] >= tick and n[2])]
    return keep + [(tick, k, False) for k in {n[1] for n in notes if n[1] < below}]


def max_poly(notes):
    cur = mx = 0
    for _, _, on in sorted(notes, key=lambda n: (n[0], n[2])):
        cur += 1 if on else -1
        mx = max(mx, cur)
    return mx


def self_test():
    import tempfile
    # acorde de 5 notas que dura 4 tiempos y una melodía que cambia encima
    notes = [(0, k, True) for k in (36, 48, 55, 60, 64)] + [(400, 64, False), (400, 67, True),
             (800, 67, False), (800, 72, True), (1600, 72, False)] + [(1600, k, False) for k in (36, 48, 55, 60)]
    out = reduce(notes, 3)
    assert max_poly(out) <= 3
    ons = [(t, k) for t, k, on in out if on]
    assert (0, 64) in ons and (0, 36) in ons and (400, 67) in ons and (800, 72) in ons, ons
    assert [t for t, k in ons if k == 55] == [800]  # entra sostenida cuando do4 sería octava de la melodía (do5)
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "t.mid")
        write(p, 480, out, [(0, 500000)])
        div, back, tempos = read(p)
        assert div == 480 and tempos == [(0, 500000)] and sorted(back) == sorted(out)
    assert tick_at(1.5, 480, [(0, 500000)]) == 1440 and tick_at(3.0, 480, [(0, 500000), (960, 1000000)]) == 1920
    low = drop_low([(0, 40, True), (0, 70, True), (500, 41, True), (900, 40, False)], 400, 60)
    assert (400, 40, False) in low and (500, 41, True) not in low and (0, 70, True) in low
    print("self-test OK")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("entrada", nargs="?")
    ap.add_argument("--voces", type=int, default=3)
    ap.add_argument("-o", "--salida")
    ap.add_argument("--sin-graves-desde", metavar="M:SS", help="desde ese momento solo quedan las notas agudas")
    ap.add_argument("--grave", type=int, default=60, help="nota MIDI más grave que se conserva (60 = do4)")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test:
        self_test()
    elif a.entrada:
        div, notes, tempos = read(a.entrada)
        if a.sin_graves_desde:
            m, sec = a.sin_graves_desde.split(":")
            notes = drop_low(notes, tick_at(int(m) * 60 + float(sec), div, tempos), a.grave)
        out = reduce(notes, a.voces, min_late=div // 8)  # fusa
        dst = a.salida or os.path.splitext(a.entrada)[0] + f"_{a.voces}voces.mid"
        write(dst, div, out, tempos)
        print(f"{sum(on for *_, on in notes)} notas, polifonía {max_poly(notes)} -> "
              f"{sum(on for *_, on in out)} notas, polifonía {max_poly(out)}: {dst}")
    else:
        ap.error("falta el MIDI de entrada")
