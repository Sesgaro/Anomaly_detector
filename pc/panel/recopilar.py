#!/usr/bin/env python3
"""Recopila clips del haz para el autoencoder sin la interfaz del panel.

Alterna sola: una canción de stepper_synth/canciones/, luego el modo impresora
N minutos, la siguiente canción, impresora otra vez... Graba clips de 10 s con
la misma etiqueta automática del panel (pc/model/data/normal/musica_*,
normal/impresora_*) y deja escuchar el haz en vivo.

    python3 pc/panel/recopilar.py [--empieza Third] [--solo Joplin,Pou] [--impresora-min 10]
                                  [--salida SINK] [--ganancia 8] [--sin-audio] [--fallas [PROB]]

Ctrl+C detiene los motores y cierra el clip en curso.
"""
import argparse, asyncio, json, os, random, signal, socket, subprocess, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from panel import (FAULTS, MOTORS, PORT_BEAM, SONGS, SR, ClipRecorder, Machine, Midi, Player,  # noqa: E402
                   SongPlayer, clip_label, dbfs, find_midi, parse_beam)


# Valores por falla (índice de FAULTS): al azar dentro de lo que se nota sin romper la música
FAULT_VALUES = [range(2, 9), range(40, 128), range(10, 61), range(40, 128), [127]]


TRES = "--tres" in sys.argv   # falla en los 3 motores a la vez
if TRES: sys.argv.remove("--tres")


def random_fault(machine, prob):
    """Con probabilidad prob activa una falla al azar en un motor al azar; devuelve su descripción."""
    machine.clear()
    if random.random() >= prob:
        return "sin falla"
    if TRES:   # la misma falla con carga (diente, desafinado, irregular) en X, Y y Z
        k = random.choice([0, 2, 3]); v = random.choice(FAULT_VALUES[k])
        for m in range(3):
            machine.fault(k, m, v)
        return f"{FAULTS[k][0]} XYZ={v}"
    k, m = random.randrange(len(FAULTS)), random.randrange(len(MOTORS))
    v = random.choice(FAULT_VALUES[k])
    machine.fault(k, m, v)
    return f"{FAULTS[k][0]} {MOTORS[m]}={v}"


def playlist(first, only=""):
    """Canciones en orden, empezando por `first`; `only`: partes de nombre separadas por comas."""
    keep = [w.strip().lower() for w in only.split(",") if w.strip()]
    songs = sorted(f for f in os.listdir(SONGS) if f.endswith(".mid")
                   and (not keep or any(w in f.lower() for w in keep)))
    i = next((k for k, f in enumerate(songs) if first.lower() in f.lower()), 0)
    return songs[i:] + songs[:i]


async def main(a):
    dev = find_midi()
    if not dev:
        sys.exit("No veo la SKR Pico por USB-MIDI")
    midi = Midi(dev)
    machine, song = Machine(midi), SongPlayer(midi)
    machine.clear()
    machine.set_printing(False)
    rec = ClipRecorder("normal", a.segundos)
    cmd = ["pacat", "--raw", "--format=s16le", f"--rate={SR}", "--channels=1", "--latency-msec=150"]
    cmd += [f"--device={a.salida}"] if a.salida else []

    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
    s.bind(("", PORT_BEAM))
    s.setblocking(False)
    loop = asyncio.get_running_loop()
    state = {"what": "", "db": -120.0, "blocks": 0, "play": None}
    for sig in (signal.SIGINT, signal.SIGTERM):          # en segundo plano SIGINT viene ignorado
        loop.add_signal_handler(sig, asyncio.current_task().cancel)

    def sink_ok():
        """Solo suena por la salida pedida: si se desconecta (audífonos BT), PipeWire
        movería el audio a las bocinas de la laptop."""
        if not a.salida:
            return True
        r = subprocess.run(["pactl", "list", "short", "sinks"], capture_output=True, text=True)
        return any(l.split("\t")[1:2] == [a.salida] for l in r.stdout.splitlines())

    def route():
        """PipeWire puede ignorar --device (regla guardada para "pacat"): mover el flujo a mano."""
        if not a.salida:
            return
        pid = str(state["play"].p.pid)
        r = subprocess.run(["pactl", "-f", "json", "list", "sink-inputs"], capture_output=True, text=True)
        sinks = subprocess.run(["pactl", "-f", "json", "list", "short", "sinks"], capture_output=True, text=True)
        want = next((k["index"] for k in json.loads(sinks.stdout or "[]") if k["name"] == a.salida), None)
        for i in json.loads(r.stdout or "[]"):
            if i["properties"].get("application.process.id") == pid and i["sink"] != want:
                subprocess.run(["pactl", "move-sink-input", str(i["index"]), a.salida])

    async def audio():
        while not a.sin_audio:
            ok = sink_ok()
            if ok and state["play"] is None:
                state["play"] = Player(cmd)
                state["play"].gain = a.ganancia
            if ok and state["play"] is not None and state["play"].p is not None:
                route()
            elif not ok and state["play"] is not None:
                state["play"].stop()
                state["play"] = None
                print(f"\n  la salida {a.salida} se desconectó: sin audio hasta que vuelva")
            await asyncio.sleep(2)

    async def beam():
        while True:
            b = parse_beam(await loop.sock_recv(s, 2048))
            if not b:
                continue
            label = clip_label(machine, song.playing)
            if label:
                rec.retag(*label)
                rec.feed(*b)
            else:
                rec.pause()
            if state["play"]:
                state["play"].feed(*b)
            state["db"], state["blocks"] = dbfs(b[1]), state["blocks"] + 1

    async def status():
        t0 = time.monotonic()
        while True:
            await asyncio.sleep(1)
            m = int(time.monotonic() - t0) // 60
            print(f"\r[{m:4d} min] {state['what'][:48]:48s} haz {state['db']:6.1f} dBFS | "
                  f"clips {rec.saved}, bloques perdidos {rec.lost}   ", end="", flush=True)

    async def sequence():
        while True:
            for name in playlist(a.empieza, a.solo):
                f = (random_fault(machine, a.fallas) + " · ") if a.fallas else ""
                state["what"] = f + "canción " + name.replace("_3voces.mid", "")
                song.load(os.path.join(SONGS, name))
                song.toggle()
                while song.playing:
                    await asyncio.sleep(0.2)
                song.stop()
                print(f"\n  terminó {name}: {rec.saved} clips")
                if a.impresora_min <= 0:              # solo canciones
                    await asyncio.sleep(2)
                    continue
                f = (random_fault(machine, a.fallas) + " · ") if a.fallas else ""
                state["what"] = f + f"impresora {a.impresora_min} min"
                machine.set_printing(True)
                await asyncio.sleep(a.impresora_min * 60)
                machine.set_printing(False)
                print(f"\n  terminó la impresora: {rec.saved} clips")
                await asyncio.sleep(2)               # que los motores se detengan antes de la canción

    tasks = [loop.create_task(c()) for c in (beam, status, sequence, audio)]
    try:
        await asyncio.gather(*tasks)
    except asyncio.CancelledError:
        pass
    finally:
        for t in tasks:
            t.cancel()
        song.stop()
        machine.set_printing(False)
        machine.clear()
        rec.stop()
        if state["play"]:
            state["play"].stop()
        print(f"\nListo: {rec.saved} clips en pc/model/data, {rec.lost} bloques perdidos")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--empieza", default="Third", help="parte del nombre de la primera canción")
    p.add_argument("--solo", default="", help="solo estas canciones: partes del nombre separadas por comas")
    p.add_argument("--impresora-min", type=float, default=10)
    p.add_argument("--segundos", type=float, default=10, help="largo de cada clip")
    p.add_argument("--salida", help="sink de PipeWire/Pulse para escuchar (default: el predeterminado)")
    p.add_argument("--ganancia", type=int, default=8)
    p.add_argument("--sin-audio", action="store_true")
    p.add_argument("--fallas", type=float, nargs="?", const=1.0, default=0.0, metavar="PROB",
                   help="falla al azar (con probabilidad PROB, 1 si se omite) en cada canción y tramo "
                        "de impresora; esos clips van a data/anomalia, los demás a data/normal")
    try:
        asyncio.run(main(p.parse_args()))
    except KeyboardInterrupt:
        pass
