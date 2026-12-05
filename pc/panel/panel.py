#!/usr/bin/env python3
"""Panel de RAY-MOD (Flet): estado de la placa por Ethernet, grabación de clips
para el autoencoder y teclado para los motores.

    python3 pc/panel/panel.py [--escuchar | --log | --self-test]

Solo escucha a la placa (UDP 5005 estado, 5006 detector, 5007 haz, 5008 log,
5009 micrófonos crudos cada 256 ms). PC en 192.168.77.1/24. Las FFT de los crudos y del haz las hace la PC.
Clips WAV de 16 kHz en pc/model/data/normal|anomalia; si se pierde un bloque el
clip se corta (no se rellena con ceros).
"""
import array, asyncio, collections, glob, math, os, re, socket, struct, subprocess, sys, time, wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "anomaly"))
sys.path.insert(0, os.path.join(HERE, "..", "..", "stepper_synth", "canciones"))
from record import FEATURES, parse_packet as parse_window  # noqa: E402

PORT_STATUS, PORT_WINDOW, PORT_BEAM, PORT_LOG, PORT_SCOPE = 5005, 5006, 5007, 5008, 5009
BEAM_MAGIC, BEAM_N, SR = 0x41594152, 512, 16000  # firmware/include/eth.h, common/ipc.h
FS_RAW, SCOPE_HDR = 48000, struct.Struct("<4sIBBBxff")
SONGS = os.path.abspath(os.path.join(HERE, "..", "..", "stepper_synth", "canciones"))
MSG_STATUS = 0x01
# common/display_link.h
STATUS_FMT = "<BBhHH3hHI"
LEVELS = ["NORMAL", "ADVERTENCIA", "ANOMALIA", "FALLA"]
FLAG_DOA_VALID = 1 << 3
FLAG_AUDIO_OK, FLAG_VIB_OK, FLAG_CURRENT_OK, FLAG_BUS_OK = 1 << 2, 1 << 5, 1 << 6, 1 << 7
DATA = os.path.abspath(os.path.join(HERE, "..", "model", "data"))
MIN_CLIP_S = 2.0  # clips más cortos (cortados por pérdidas) se descartan


# --------------------------------------------------------------- protocolo
def crc16(data, crc=0xFFFF):
    """CRC-16/CCITT-FALSE, como dl_crc16()."""
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def encode(msg_type, payload):
    body = bytes([msg_type, len(payload)]) + payload
    return bytes([0xA5]) + body + crc16(body).to_bytes(2, "little")


def parse_status(d):
    """Trama STATUS (una por datagrama) como dict, o None."""
    if len(d) < 5 or d[0] != 0xA5 or d[1] != MSG_STATUS or len(d) < 5 + d[2]:
        return None
    n = d[2]
    if crc16(d[1:3 + n]) != int.from_bytes(d[3 + n:5 + n], "little") or n != struct.calcsize(STATUS_FMT):
        return None
    level, flags, doa, audio, vib, c1, c2, c3, bus, up = struct.unpack(STATUS_FMT, d[3:3 + n])
    ok = lambda f, v: v if flags & f else None   # None = sin dato
    return dict(level=level, doa_valid=bool(flags & FLAG_DOA_VALID), doa=doa / 10, audio=ok(FLAG_AUDIO_OK, audio / 1000),
                vib=ok(FLAG_VIB_OK, vib), motor_ma=ok(FLAG_CURRENT_OK, c1), bus_mv=ok(FLAG_BUS_OK, bus), up_s=up / 1000)


def parse_beam(data):
    """(número de bloque, muestras int16) o None."""
    if len(data) != 8 + 2 * BEAM_N:
        return None
    magic, seq = struct.unpack_from("<II", data)
    if magic != BEAM_MAGIC:
        return None
    s = array.array("h")
    s.frombytes(data[8:])
    if sys.byteorder != "little":
        s.byteswap()
    return seq, s


def dbfs(samples):
    rms = math.sqrt(sum(v * v for v in samples) / len(samples)) / 32768
    return 20 * math.log10(rms) if rms > 0 else -120.0


# --------------------------------------------------------------- grabación
class ClipRecorder:
    """Parte el audio en clips WAV de `seconds`; corta el clip si falta un bloque."""

    def __init__(self, label, seconds, folder=DATA, prefix=None):
        self.folder, self.limit = folder, int(seconds * SR)
        self.label = self.prefix = None
        self.retag(label, prefix)
        self.wav, self.n, self.last, self.saved, self.lost, self.k = None, 0, None, 0, 0, 0

    def retag(self, label, prefix=None):
        """Cambia carpeta/nombre; el clip en curso termina aquí (si es corto se tira)."""
        if (label, prefix or label) == (self.label, self.prefix):
            return
        if self.label is not None:
            self._close()
        self.label, self.prefix = label, prefix or label
        self.dir = os.path.join(self.folder, label)
        os.makedirs(self.dir, exist_ok=True)

    def feed(self, seq, samples):
        if self.last is not None and self.last - 8 <= seq <= self.last:
            return                           # repetido o fuera de orden
        if self.last is not None and seq != self.last + 1:
            self.lost += max(0, seq - self.last - 1)   # seq menor = la placa se reinició
            self._close()                    # hueco: este clip termina aquí
        self.last = seq
        if self.wav is None:
            self.k += 1                      # el número de bloque se repite si la placa se reinicia
            name = f"{self.prefix}_{time.strftime('%Y%m%d_%H%M%S')}_{self.k:04d}_{seq:08d}.wav"
            self.path = os.path.join(self.dir, name)
            self.wav = wave.open(self.path, "wb")
            self.wav.setnchannels(1); self.wav.setsampwidth(2); self.wav.setframerate(SR)
            self.n = 0
        self.wav.writeframes(samples.tobytes() if sys.byteorder == "little" else _swapped(samples))
        self.n += len(samples)
        if self.n >= self.limit:
            self._close()

    def _close(self):
        if self.wav is None:
            return
        self.wav.close()
        self.wav = None
        if self.n < min(MIN_CLIP_S * SR, self.limit):
            os.remove(self.path)
        else:
            self.saved += 1

    def pause(self):
        """La máquina está quieta: cierra el clip y no cuenta el hueco como pérdida."""
        self._close()
        self.last = None

    def stop(self):
        self._close()


class Player:
    """Reproduce bloques mono int16 por las bocinas (aplay). Los bloques perdidos se
    rellenan con silencio para que el audio no se adelante; un salto grande reinicia."""

    def __init__(self, cmd=None, rate=SR, n=BEAM_N):
        cmd = cmd or ["aplay", "-q", "-t", "raw", "-f", "S16_LE", "-r", str(rate), "-c", "1", "--buffer-time=150000"]
        self.p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
        os.set_blocking(self.p.stdin.fileno(), False)   # si la salida se traba, se tira audio, no se congela todo
        self.last, self.n, self.gain = None, n, 1

    def feed(self, seq, samples):
        if self.p is None:
            return
        gap = 0 if self.last is None else seq - self.last - 1
        if -9 <= gap < 0:
            return                           # repetido o fuera de orden
        gap = max(gap, 0)                    # salto hacia atrás: la placa se reinició
        self.last = seq
        if self.gain != 1:                   # los micrófonos llegan bajos (-50 a -70 dBFS)
            samples = array.array("h", (max(-32768, min(32767, int(v * self.gain))) for v in samples))
        data = (bytes(2 * self.n * gap) if 0 < gap <= 8 else b"") + \
            (samples.tobytes() if sys.byteorder == "little" else _swapped(samples))
        try:
            for i in range(0, len(data), 2 * self.n):   # <= PIPE_BUF: cada bloque entra entero o nada
                os.write(self.p.stdin.fileno(), data[i:i + 2 * self.n])
        except BlockingIOError:              # el reproductor no consume: se pierde este audio
            pass
        except OSError:                      # aplay se cerró
            self.p = None

    def stop(self):
        if self.p:
            self.p.stdin.close()
            try:
                self.p.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.p.kill()
            self.p = None


def listen():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
    s.bind(("", PORT_BEAM))
    player, n = Player(), 0
    print(f"Escuchando el haz (UDP {PORT_BEAM}, 16 kHz). Ctrl+C para terminar.")
    try:
        while True:
            b = parse_beam(s.recv(2048))
            if b:
                player.feed(*b)
                n += 1
                if n % 31 == 0:
                    print(f"\r  {dbfs(b[1]):6.1f} dBFS  bloque {b[0]}", end="", flush=True)
    except KeyboardInterrupt:
        player.stop()
        print()


def show_log():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
    s.bind(("", PORT_LOG))
    print(f"Log de la placa (UDP {PORT_LOG}). Ctrl+C para terminar.")
    try:
        while True:
            sys.stdout.write(s.recv(2048).decode("utf-8", "replace").replace("\r", ""))
            sys.stdout.flush()
    except KeyboardInterrupt:
        print()


def _swapped(s):
    c = array.array("h", s); c.byteswap(); return c.tobytes()


# --------------------------------------------------------------- señales
class ScopeRx:
    """Junta los trozos de cada trama cruda (UDP 5009): 1024 x 4 micrófonos a 48 kHz.
    Formato en firmware/include/eth.h; una trama incompleta se tira."""

    def __init__(self):
        self.block, self.parts, self.frame = None, {}, None

    def feed(self, d):
        if len(d) < SCOPE_HDR.size or d[:4] != b"MICS":
            return False
        _, block, chunk, chunks, _, _, _ = SCOPE_HDR.unpack_from(d)
        if chunk >= chunks or len(d) - SCOPE_HDR.size != 1024 * 16 // chunks:   # 1024 muestras x 4 mics x 4 B
            return False
        if block != self.block:
            self.block, self.parts = block, {}
        self.parts[chunk] = d[SCOPE_HDR.size:]
        if len(self.parts) < chunks:
            return False
        import numpy as np
        raw = np.frombuffer(b"".join(self.parts[i] for i in range(chunks)), dtype="<u4").reshape(-1, 4)
        self.frame = (raw & 0xFFFFFF00).view(np.int32) / 2**31   # dato de 24 bits alineado a la izquierda
        self.parts = {}
        return True


def spectrum(x, fs):
    """(frecuencias, dBFS) de cada columna de x, ventana de Hann."""
    import numpy as np
    x = np.asarray(x, float).reshape(len(x), -1)
    w = np.hanning(len(x))
    s = np.abs(np.fft.rfft((x - x.mean(0)) * w[:, None], axis=0)) * 2 / w.sum()
    return np.fft.rfftfreq(len(x), 1 / fs), 20 * np.log10(s + 1e-9)


# --------------------------------------------------------------- canciones
def midi_events(path):
    """[(segundo, nota, encendida)] de un MIDI, con su mapa de tempos."""
    from reducir import read
    div, notes, tempos = read(path)
    tempos, out, ti, sec, last, us = sorted(tempos), [], 0, 0.0, 0, 500000
    for tick, k, on in sorted(notes, key=lambda n: (n[0], n[2])):   # en el mismo tick, apagados primero
        while ti < len(tempos) and tempos[ti][0] <= tick:
            sec += (tempos[ti][0] - last) * us / div / 1e6
            last, us = tempos[ti]
            ti += 1
        out.append((sec + (tick - last) * us / div / 1e6, k, on))
    return out


class SongPlayer:
    """Toca un MIDI por la SKR Pico; pausa y sigue donde se quedó."""

    def __init__(self, midi):
        self.midi, self.ev, self.task, self.finished = midi, [], None, False
        self.i, self.t, self.held = 0, 0.0, set()

    @property
    def playing(self):
        return self.task is not None and not self.task.done()

    @property
    def length(self):
        return self.ev[-1][0] if self.ev else 0.0

    def load(self, path):
        self.stop()
        self.ev = midi_events(path)

    async def _run(self):
        for k in self.held:                  # las que sonaban al pausar
            self.midi.note(k, True)
        t0 = time.monotonic() - self.t
        while self.i < len(self.ev):
            sec, k, on = self.ev[self.i]
            if (d := sec - (time.monotonic() - t0)) > 0:
                await asyncio.sleep(d)
            self.midi.note(k, on)
            (self.held.add if on else self.held.discard)(k)
            self.i, self.t = self.i + 1, sec
        self.i, self.t = 0, 0.0              # terminó: la próxima vez empieza de nuevo
        self.finished = True

    def toggle(self):
        """Reproducir/pausar; llamar desde el bucle de asyncio."""
        if self.playing:
            self.task.cancel()
            self.midi.all_off()
        elif self.ev:
            self.finished = False
            self.task = asyncio.get_running_loop().create_task(self._run())

    def stop(self):
        if self.playing:
            self.task.cancel()
        self.midi.all_off()
        self.i, self.t, self.held = 0, 0.0, set()


# --------------------------------------------------------------- MIDI
def find_midi():
    """Dispositivo MIDI crudo de la SKR Pico (/dev/snd/midiCxD0) o None."""
    try:
        cards = open("/proc/asound/cards").read()
    except OSError:
        return None
    m = re.search(r"^\s*(\d+) \[.*\]: .*Stepper Synth", cards, re.M)
    if not m:
        return None
    devs = sorted(glob.glob(f"/dev/snd/midiC{m.group(1)}D*"))
    return devs[0] if devs else None


class Midi:
    def __init__(self, path):
        self.path, self.f = path, open(path, "wb", buffering=0) if path else None

    def send(self, *b):
        if self.f:
            try:
                self.f.write(bytes(b))
            except OSError:              # se desconectó la placa
                self.f = None

    def note(self, n, on):
        self.send(0x90 if on else 0x80, n, 100 if on else 0)

    def all_off(self):
        self.send(0xB0, 123, 0)


# Fallas de stepper_synth (CC en el canal 16): (nombre, CC del motor X, pista del valor)
FAULTS = [("diente roto", 20, "salta 1 paso de cada N (2 = grave)"), ("patinado", 24, "baja la corriente (127 = 10 %)"),
          ("desafinado", 28, "+valor x 0.1 %"), ("paso irregular", 32, "periodo aleatorio (127 = ±30 %)"),
          ("stealthChop", 36, "modo silencioso del driver")]
MOTORS = "XYZE"


class Machine:
    """Modo y fallas de la SKR Pico por MIDI; recuerda lo activo para etiquetar las grabaciones."""

    def __init__(self, midi):
        self.midi, self.faults, self.printing = midi, {}, False

    def fault(self, kind, motor, v):
        self.midi.send(0xBF, FAULTS[kind][1] + motor, v)
        key = (MOTORS[motor], FAULTS[kind][0])
        active = v >= 64 if kind == 4 else v >= 2 if kind == 0 else v > 0   # como fault_cc() del firmware
        if active:
            self.faults[key] = v
        else:
            self.faults.pop(key, None)

    def clear(self):
        self.midi.send(0xBF, 121, 0)
        self.faults.clear()

    def set_printing(self, on):
        self.midi.send(0xBF, 40, 127 if on else 0)
        self.printing = on

    def tag(self):
        """'' sin fallas; si no, p. ej. 'X-diente_roto-50+Y-patinado-90'."""
        return "+".join(f"{m}-{k.replace(' ', '_')}-{v}" for (m, k), v in sorted(self.faults.items()))


def clip_label(machine, music):
    """(carpeta, prefijo) del clip según lo que hace la máquina; None = quieta, no se graba."""
    mode = "impresora" if machine.printing else "musica" if music else None
    if mode is None:
        return None
    tag = machine.tag()
    return ("anomalia", f"{mode}_{tag}") if tag else ("normal", mode)


# Teclado de la PC -> semitono desde el do de la octava (como en los DAW)
KEYMAP = {"A": 0, "W": 1, "S": 2, "E": 3, "D": 4, "F": 5, "T": 6, "G": 7, "Y": 8, "H": 9,
          "U": 10, "J": 11, "K": 12, "O": 13, "L": 14, "P": 15, ";": 16}
NAMES = ["do", "do#", "re", "re#", "mi", "fa", "fa#", "sol", "sol#", "la", "la#", "si"]


# --------------------------------------------------------------- interfaz
def run():
    import flet as ft
    import flet.canvas as cv

    LEVEL_COLOR = [ft.Colors.GREEN, ft.Colors.AMBER, ft.Colors.RED, ft.Colors.GREY]

    async def main(page: ft.Page):
        page.title = "RAY-MOD · Panel"
        page.theme = ft.Theme(color_scheme_seed=ft.Colors.TEAL)
        state = dict(status=None, win=None, beam_db=-120.0, t={}, rec=None, play=None, lost=0, last_beam=None,
                     scope=ScopeRx(), beam_buf=collections.deque(maxlen=2), machine=None)
        midi = Midi(find_midi())
        song = SongPlayer(midi)
        machine = Machine(midi)

        # ---- recepción UDP (solo escucha)
        class Rx(asyncio.DatagramProtocol):
            def __init__(self, port):
                self.port = port

            def datagram_received(self, data, addr):
                now = time.monotonic()
                if self.port == PORT_STATUS and (s := parse_status(data)):
                    state["status"] = s
                elif self.port == PORT_WINDOW and (w := parse_window(data)):
                    state["win"] = w
                elif self.port == PORT_BEAM and (b := parse_beam(data)):
                    seq, samples = b
                    if state["last_beam"] is not None and seq > state["last_beam"] + 1:
                        state["lost"] += seq - state["last_beam"] - 1
                    state["last_beam"] = seq
                    state["beam_db"] = dbfs(samples)
                    state["beam_buf"].append(samples)
                    if r := state["rec"]:
                        want = clip_label(machine, song.playing or bool(active)) if label.value == "auto" else (label.value, None)
                        if want is None:
                            r.pause()
                        else:
                            r.retag(*want)
                            r.feed(seq, samples)
                    if state["play"]:
                        state["play"].feed(seq, samples)
                elif not (self.port == PORT_SCOPE and state["scope"].feed(data)):
                    return
                state["t"][self.port] = now

        loop = asyncio.get_running_loop()
        for port in (PORT_STATUS, PORT_WINDOW, PORT_BEAM, PORT_SCOPE):
            await loop.create_datagram_endpoint(lambda p=port: Rx(p), local_addr=("0.0.0.0", port), reuse_port=True)

        def card(title, *controls):
            return ft.Card(content=ft.Container(padding=16, content=ft.Column(
                [ft.Text(title, size=18, weight=ft.FontWeight.BOLD), *controls], spacing=8)))

        # ---- estado (5005) y detector (5006)
        links = {p: ft.Text("", size=12) for p in (PORT_STATUS, PORT_WINDOW, PORT_BEAM, PORT_SCOPE)}
        st_level = ft.Text("sin datos", size=28, weight=ft.FontWeight.BOLD)
        st_info = ft.Text("", size=14)
        if_score = ft.Text("—", size=28, weight=ft.FontWeight.BOLD)
        if_info = ft.Text("", size=13, font_family="monospace")

        # ---- audio (5007) y grabación
        beam_bar = ft.ProgressBar(value=0, bar_height=10)
        beam_txt = ft.Text("", size=13)
        label = ft.Dropdown(value="auto", width=200, label="Etiqueta",
                            options=[ft.DropdownOption(key="auto", text="auto (según fallas)"),
                                     ft.DropdownOption(key="normal", text="normal"),
                                     ft.DropdownOption(key="anomalia", text="anomalía")])
        seconds = ft.Dropdown(value="10", width=120, label="Clip (s)",
                              options=[ft.DropdownOption(key=v, text=v) for v in ("5", "10", "30")])
        rec_txt = ft.Text(f"Carpeta: {DATA}/<etiqueta>/", size=12)
        rec_btn = ft.FilledButton(content=ft.Text("Grabar"), icon=ft.Icons.FIBER_MANUAL_RECORD)

        def toggle_rec(e):
            if state["rec"]:
                state["rec"].stop()
                r, state["rec"] = state["rec"], None
                rec_txt.value = f"{r.saved} clips en {r.dir} ({r.lost} bloques perdidos)"
                rec_btn.content = ft.Text("Grabar")
            else:
                state["rec"] = ClipRecorder("normal" if label.value == "auto" else label.value, float(seconds.value))
                rec_btn.content = ft.Text("Detener")
            label.disabled = seconds.disabled = state["rec"] is not None
            page.update()
        rec_btn.on_click = toggle_rec

        def toggle_play(e):
            if state["play"]:
                state["play"].stop()
                state["play"] = None
            if play_sw.value:
                state["play"] = Player()
                set_gain()

        def set_gain(e=None):
            if state["play"]:
                state["play"].gain = int(gain.value)
        play_sw = ft.Switch(label="Escuchar haz filtrado", value=False, on_change=toggle_play)
        gain = ft.Dropdown(value="1", width=130, label="Ganancia", on_select=set_gain,
                           options=[ft.DropdownOption(key=v, text=f"x{v}") for v in ("1", "4", "16", "64")])

        # ---- teclado
        octave = {"base": 48}  # do 3
        active = set()
        keys = {}
        WHITE = [0, 2, 4, 5, 7, 9, 11]
        KW, KH = 44, 150
        piano = ft.Stack(width=KW * 14, height=KH)
        oct_txt = ft.Text("")

        def set_note(semi, on):
            n = octave["base"] + semi
            if on == (n in active):
                return
            (active.add if on else active.discard)(n)
            midi.note(n, on)
            k = keys.get(semi)
            if k:
                k.bgcolor = ft.Colors.TEAL_200 if on else k.data
            page.update()

        def make_key(semi, left, black):
            c = ft.Container(width=KW * 0.6 if black else KW - 2, height=KH * 0.62 if black else KH,
                             bgcolor=ft.Colors.BLACK if black else ft.Colors.WHITE, data=ft.Colors.BLACK if black else ft.Colors.WHITE,
                             border=ft.Border.all(1, ft.Colors.GREY_600), border_radius=4)
            keys[semi] = c
            return ft.GestureDetector(left=left, top=0, content=c,
                                      on_tap_down=lambda e: set_note(semi, True),
                                      on_tap_up=lambda e: set_note(semi, False),
                                      on_tap_cancel=lambda e: set_note(semi, False))

        whites, blacks = [], []
        for o in range(2):
            for i, w in enumerate(WHITE):
                x = (o * 7 + i) * KW
                whites.append(make_key(o * 12 + w, x, False))
                if w in (0, 2, 5, 7, 9):
                    blacks.append(make_key(o * 12 + w + 1, x + KW * 0.7, True))
        piano.controls = whites + blacks

        def show_octave():
            oct_txt.value = f"Octava: do{octave['base'] // 12 - 1} a si{octave['base'] // 12}  (Z / X para cambiar)"

        def shift(d):
            for n in list(active):
                midi.note(n, False)
            active.clear()
            for k in keys.values():
                k.bgcolor = k.data
            octave["base"] = max(24, min(84, octave["base"] + 12 * d))
            show_octave()
            page.update()
        show_octave()

        def on_down(e):
            k = e.key.upper()
            if k in KEYMAP:
                set_note(KEYMAP[k], True)
            elif k in ("Z", "X"):
                shift(-1 if k == "Z" else 1)

        def on_up(e):
            k = e.key.upper()
            if k in KEYMAP:
                set_note(KEYMAP[k], False)

        midi_txt = ft.Text(f"MIDI: {midi.path}" if midi.f else "MIDI: no encuentro la SKR Pico (RAY-MOD Stepper Synth)",
                           color=None if midi.f else ft.Colors.RED, size=12)

        teclado = card("Teclado (motores)", midi_txt, oct_txt, piano,
                       ft.Text("Teclas: A W S E D F T G Y H U J K O L P ;  — mantenlas para sostener la nota. "
                               "Si no responde, haz clic en el piano para darle el foco.", size=12),
                       ft.OutlinedButton(content=ft.Text("Silencio"), on_click=lambda e: (midi.all_off(), shift(0))))

        # ---- señales: crudos (5009, 48 kHz) y haz diezmado con máscara (5007, 16 kHz)
        PW, PH = 560, 150
        MIC_COLORS = [ft.Colors.BLUE, ft.Colors.ORANGE, ft.Colors.GREEN, ft.Colors.PINK]
        grid = ft.Paint(color=ft.Colors.OUTLINE_VARIANT, stroke_width=0.5)
        small = ft.TextStyle(size=10, color=ft.Colors.ON_SURFACE_VARIANT)

        def plot(canvas, series, ymin, ymax, xmax, yunit, xunit):
            """series: [(valores, color)] a lo ancho del lienzo, de 0 a xmax."""
            sh = [cv.Rect(0, 0, PW, PH, paint=ft.Paint(color=ft.Colors.OUTLINE, style=ft.PaintingStyle.STROKE))]
            for i in range(1, 4):
                sh += [cv.Line(0, PH * i / 4, PW, PH * i / 4, paint=grid), cv.Line(PW * i / 4, 0, PW * i / 4, PH, paint=grid),
                       cv.Text(PW * i / 4 + 2, PH - 13, f"{xmax * i / 4:g}", style=small)]
            sh += [cv.Text(3, 2, f"{ymax:.3g} {yunit}", style=small), cv.Text(3, PH - 13, f"{ymin:.3g}", style=small),
                   cv.Text(PW - 30, PH - 13, xunit, style=small)]
            for ys, color in series:
                k = (PH / (ymax - ymin))
                sh.append(cv.Points([(PW * i / (len(ys) - 1), PH - (min(max(v, ymin), ymax) - ymin) * k) for i, v in enumerate(ys)],
                                    point_mode=cv.PointMode.POLYGON, paint=ft.Paint(color=color, stroke_width=1.2)))
            canvas.shapes = sh

        raw_wave, raw_fft, beam_wave, beam_fft = (cv.Canvas(width=PW, height=PH) for _ in range(4))
        raw_txt, beam_sig_txt = ft.Text("", size=12, font_family="monospace"), ft.Text("", size=12, font_family="monospace")
        mic_chk = [ft.Checkbox(label=f"mic {i + 1}", value=True, fill_color=c) for i, c in enumerate(MIC_COLORS)]

        def draw_signals():
            import numpy as np
            x = state["scope"].frame
            if x is not None:
                on = [i for i in range(4) if mic_chk[i].value]
                f, db = spectrum(x, FS_RAW)
                amp = max(float(np.abs(x[:, on]).max()) if on else 0, 1e-6)
                plot(raw_wave, [(x[::2, i], MIC_COLORS[i]) for i in on], -amp, amp, len(x) / FS_RAW * 1000, "FS", "ms")
                plot(raw_fft, [(db[:, i], MIC_COLORS[i]) for i in on], -140, 0, FS_RAW / 2000, "dBFS", "kHz")
                band = f > 50
                raw_txt.value = "  ".join(f"mic{i + 1} {f[band][np.argmax(db[band, i])]:6.0f} Hz" for i in range(4))
            if len(state["beam_buf"]) == 2:
                b = np.concatenate([np.frombuffer(s, dtype=np.int16) for s in state["beam_buf"]]) / 32768
                f, db = spectrum(b, SR)
                amp = max(float(np.abs(b).max()), 1e-6)
                plot(beam_wave, [(b[::2], ft.Colors.TEAL)], -amp, amp, len(b) / SR * 1000, "FS", "ms")
                plot(beam_fft, [(db[:, 0], ft.Colors.TEAL)], -140, 0, SR / 2000, "dBFS", "kHz")
                band = f > 50
                beam_sig_txt.value = f"pico {f[band][np.argmax(db[band, 0])]:.0f} Hz"

        def sub(title, *c):
            return ft.Column([ft.Text(title, weight=ft.FontWeight.BOLD), *c], spacing=4)

        senales = card("Micrófonos: crudos y haz",
                       ft.Row([*mic_chk, ft.Text("FFT hechas en la PC", size=12)], wrap=True),
                       ft.Row([sub("Crudos 48 kHz · forma de onda", raw_wave), sub("Crudos · FFT (1024 puntos)", raw_fft)], wrap=True),
                       raw_txt,
                       ft.Row([sub("Haz 16 kHz (diezmado + máscara) · forma de onda", beam_wave),
                               sub("Haz · FFT (1024 puntos)", beam_fft)], wrap=True),
                       beam_sig_txt)

        # ---- canciones por la SKR Pico
        songs = sorted(glob.glob(os.path.join(SONGS, "*.mid")))
        song_dd = ft.Dropdown(label="Canción", width=420, value=songs[0] if songs else None,
                              options=[ft.DropdownOption(key=p, text=os.path.basename(p)) for p in songs])
        song_txt = ft.Text(f"MIDI en {SONGS}" if songs else f"No hay .mid en {SONGS}", size=12)
        play_btn = ft.FilledButton(content=ft.Text("Reproducir"), icon=ft.Icons.PLAY_ARROW)

        def load_song(e=None):
            try:
                song.load(song_dd.value)
                song_txt.value = os.path.basename(song_dd.value)
            except (SystemExit, OSError, IndexError, struct.error) as ex:   # reducir.read sale con sys.exit
                song.ev = []
                song_txt.value = f"No pude leer el MIDI: {ex}"
            page.update()

        async def on_play(e):
            if not song.ev and song_dd.value:
                load_song()
            if machine.printing:                 # una cosa a la vez
                pr_sw.value = False
                machine.set_printing(False)
            song.toggle()

        def on_stop(e):
            song.stop()
            page.update()

        song_dd.on_select = load_song
        play_btn.on_click = on_play
        loop_chk = ft.Checkbox(label="Todas en bucle (para grabar horas)", value=False)
        cancion = card("Canción (motores)", ft.Row([song_dd, play_btn,
                                                    ft.OutlinedButton(content=ft.Text("Detener"), icon=ft.Icons.STOP, on_click=on_stop)],
                                                   wrap=True), loop_chk, song_txt)

        async def next_song():                   # al terminar una canción, con el bucle activo
            song.finished = False
            if not songs:
                return
            i = (songs.index(song_dd.value) + 1) % len(songs) if song_dd.value in songs else 0
            song_dd.value = songs[i]
            load_song()
            song.toggle()

        # ---- máquina: modo impresora y fallas (CC en el canal 16)
        pr_sw = ft.Switch(label="Modo impresora 3D (la SKR mueve los motores sola)", value=False)
        stop_sw = ft.Switch(label="Detener la SKR si la placa marca ANOMALIA", value=True)
        stop_txt = ft.Text("", color=ft.Colors.RED)
        last_level = [None]

        def stop_machine():                      # canción, impresora y notas
            loop_chk.value = False
            song.stop()
            if pr_sw.value:
                pr_sw.value = False
                machine.set_printing(False)
            midi.all_off()
            stop_txt.value = "SKR detenida por anomalía a las " + time.strftime("%H:%M:%S")
        fault_txt = ft.Text("Fallas activas: ninguna", size=13, weight=ft.FontWeight.BOLD)
        fault_ctl = {}

        def show_faults():
            fault_txt.value = "Fallas activas: " + (machine.tag().replace("+", ", ") or "ninguna")
            page.update()

        def on_printer(e):
            if pr_sw.value:
                song.stop()
            machine.set_printing(pr_sw.value)
            page.update()
        pr_sw.on_change = on_printer

        def set_fault(k, mi, v):
            machine.fault(k, mi, v)
            show_faults()

        def clear_faults(e):
            machine.clear()
            for c in fault_ctl.values():
                c.value = False if isinstance(c, ft.Checkbox) else 0
            show_faults()

        fault_rows = []
        for k, (name, _, hint) in enumerate(FAULTS):
            ctl = []
            for mi, mn in enumerate(MOTORS):
                if k == 4:
                    c = ft.Checkbox(label=mn, value=False,
                                    on_change=lambda e, k=k, mi=mi: set_fault(k, mi, 127 if e.control.value else 0))
                    ctl.append(c)
                else:
                    c = ft.Slider(min=0, max=127, divisions=127, value=0, label=f"{mn} {{value}}", width=150,
                                  on_change_end=lambda e, k=k, mi=mi: set_fault(k, mi, int(e.control.value)))
                    ctl.append(ft.Row([ft.Text(mn, size=12), c], spacing=0))
                fault_ctl[(k, mi)] = c
            fault_rows.append(ft.Column([ft.Text(f"{name}: {hint}", size=13), ft.Row(ctl, wrap=True)], spacing=0))
        maquina = card("Máquina: modo y fallas", pr_sw, stop_sw, stop_txt, *fault_rows,
                       ft.Row([ft.OutlinedButton(content=ft.Text("Quitar todas"), icon=ft.Icons.HEALING, on_click=clear_faults),
                               fault_txt], wrap=True),
                       ft.Text("Las fallas se aplican a lo que esté sonando (canción, teclado o impresora). "
                               "Con la etiqueta \"auto\", cada clip va a normal/ o anomalia/ según las fallas activas.", size=12))

        full = lambda c: ft.Container(col={"md": 12}, content=c)
        sections = [
            ft.ResponsiveRow([ft.Container(col={"md": 6}, content=card("Estado de la placa", st_level, st_info)),
                              ft.Container(col={"md": 6}, content=card("Detector (Isolation Forest)", if_score, if_info))]),
            ft.ResponsiveRow([full(cancion), full(maquina), full(teclado)]),
            ft.ResponsiveRow([full(card("Escuchar y grabar", beam_bar, beam_txt,
                                        ft.Row([play_sw, gain], wrap=True),
                                        ft.Row([label, seconds, rec_btn], wrap=True), rec_txt,
                                        ft.Text("Se graba el haz filtrado (16 kHz) para el autoencoder.", size=12))),
                              full(senales)]),
        ]

        def show_tab(e=None):
            for i, sec in enumerate(sections):
                sec.visible = i == tabs.selected_index
            page.update()

        tabs = ft.Tabs(length=3, selected_index=0, on_change=show_tab, content=ft.TabBar(tabs=[
            ft.Tab(label="Score", icon=ft.Icons.INSIGHTS), ft.Tab(label="Midis", icon=ft.Icons.PIANO),
            ft.Tab(label="Micrófonos", icon=ft.Icons.MIC)]))
        for i, sec in enumerate(sections):
            sec.visible = i == 0
        page.scroll = ft.ScrollMode.AUTO
        layout = ft.Column(controls=[
            ft.Row([ft.Text("RAY-MOD", size=24, weight=ft.FontWeight.BOLD), *links.values()], spacing=20, wrap=True),
            tabs, *sections])
        page.add(ft.KeyboardListener(content=layout, autofocus=True, on_key_down=on_down, on_key_up=on_up))

        # ---- refresco de la pantalla a 10 Hz
        async def refresh():
            names = {PORT_STATUS: "estado", PORT_WINDOW: "detector", PORT_BEAM: "audio", PORT_SCOPE: "crudos"}
            tick = 0
            while True:
                now = time.monotonic()
                for p, t in links.items():
                    ok = now - state["t"].get(p, -99) < 2
                    t.value, t.color = f"● {names[p]} {p}", ft.Colors.GREEN if ok else ft.Colors.GREY
                s = state["status"]
                if s:
                    if s["level"] == 2 and last_level[0] != 2 and stop_sw.value:
                        stop_machine()
                    last_level[0] = s["level"]
                    st_level.value = LEVELS[s["level"]] if s["level"] < len(LEVELS) else str(s["level"])
                    st_level.color = LEVEL_COLOR[min(s["level"], 3)]
                    v = lambda x, f="{}": "--" if x is None else f.format(x)
                    st_info.value = (f"score audio {v(s['audio'], '{:.3f}')} · vibración {v(s['vib'])} mg · "
                                     f"motor {v(s['motor_ma'])} mA {v(s['bus_mv'] and s['bus_mv'] / 1000, '{:.2f}')} V\nDOA "
                                     + (f"{s['doa']:.0f}°" if s["doa_valid"] else "sin fuente")
                                     + f" · encendida {s['up_s']:.0f} s")
                w = state["win"]
                if w:
                    if_score.value = "sin modelo" if w["score"] < 0 else f"{w['score']:.3f} · " + ["normal", "advertencia", "alarma"][min(w["level"], 2)]
                    if_score.color = LEVEL_COLOR[min(w["level"], 2)] if w["score"] >= 0 else ft.Colors.GREY
                    if_info.value = "\n".join(f"{k:10s} {w[k]:10.3f}" for k in FEATURES) + f"\nfuentes    {w['valid']:#05b} (AE, vib, I)"
                db = state["beam_db"]
                beam_bar.value = max(0.0, min(1.0, (db + 90) / 90))
                beam_txt.value = f"{db:.1f} dBFS · {state['lost']} bloques perdidos"
                r = state["rec"]
                if r:
                    rec_txt.value = (f"Grabando en {r.label}/ como {r.prefix}: " if r.last is not None else "En pausa (máquina quieta): ") + \
                        f"{r.saved} clips guardados, {r.n / SR:.1f} s del actual, {r.lost} perdidos"
                if loop_chk.value and song.finished:
                    await next_song()
                tick += 1
                if tabs.selected_index == 2 and tick % 3 == 0:   # solo con la pestaña abierta, ~3 veces por segundo
                    draw_signals()
                mmss = lambda t: f"{int(t) // 60}:{int(t) % 60:02d}"
                song_txt.value = (f"{'Tocando' if song.playing else 'En pausa'} {mmss(song.t)} / {mmss(song.length)}"
                                  if song.ev else song_txt.value)
                play_btn.icon = ft.Icons.PAUSE if song.playing else ft.Icons.PLAY_ARROW
                play_btn.content = ft.Text("Pausar" if song.playing else "Reproducir")
                try:
                    page.update()
                except RuntimeError:             # la ventana se cerró
                    return
                await asyncio.sleep(0.1)

        page.run_task(refresh)

    ft.run(main)


# --------------------------------------------------------------- autoprueba
def self_test():
    import tempfile
    p = struct.pack(STATUS_FMT, 1, FLAG_DOA_VALID | FLAG_CURRENT_OK, 900, 424, 12, 300, 0, 0, 0, 5000)
    s = parse_status(encode(MSG_STATUS, p))
    assert s and s["level"] == 1 and s["doa"] == 90.0 and s["motor_ma"] == 300 and s["vib"] is None, s
    blk = array.array("h", [1000] * BEAM_N)
    seq, got = parse_beam(struct.pack("<II", BEAM_MAGIC, 5) + blk.tobytes())
    assert seq == 5 and list(got) == list(blk) and parse_beam(b"\0" * 1032) is None
    assert abs(dbfs(blk) - 20 * math.log10(1000 / 32768)) < 1e-6
    with tempfile.TemporaryDirectory() as d:
        r = ClipRecorder("normal", 1.0, folder=d)            # 1 s = 31.25 bloques
        for q in range(40):                                  # 40 bloques seguidos: 1 clip + resto corto
            r.feed(q, blk)
        r.feed(39, blk)                                      # repetido: se ignora
        for q in range(45, 120):                             # hueco de 5: clip nuevo
            r.feed(q, blk)
        r.feed(0, blk); r.feed(1, blk)                       # la placa se reinició: clip nuevo (corto), sin contar pérdidas
        r.stop()
        files = sorted(os.listdir(os.path.join(d, "normal")))
        # 0..39: 1 clip + resto descartado; 45..119: 2 clips + resto descartado
        assert r.saved == 3 and len(files) == 3 and r.lost == 5, (r.saved, files, r.lost)
        with wave.open(os.path.join(d, "normal", files[0])) as w:
            assert w.getframerate() == SR and w.getnframes() == 32 * BEAM_N
    assert {KEYMAP[k] for k in "AWSEDFTGYHUJK"} == set(range(13))
    with tempfile.NamedTemporaryFile() as f:
        m = Midi(f.name)
        m.note(60, True); m.note(60, False); m.all_off()
        assert open(f.name, "rb").read() == bytes([0x90, 60, 100, 0x80, 60, 0, 0xB0, 123, 0])
    with tempfile.NamedTemporaryFile() as f:            # el reproductor rellena huecos con silencio
        pl = Player(["sh", "-c", f"cat > {f.name}"])
        pl.feed(100, blk); pl.feed(100, blk); pl.feed(103, blk); pl.feed(0, blk); pl.stop()   # 0: la placa se reinició
        out = array.array("h"); out.frombytes(open(f.name, "rb").read())
        assert len(out) == 5 * BEAM_N and out[0] == 1000 and set(out[BEAM_N:3 * BEAM_N]) == {0} and out[-1] == 1000
    import numpy as np
    from reducir import write
    # crudos: 1 kHz en el mic 2, en 16 trozos (el último llega primero) -> pico en 1 kHz
    t = np.arange(1024) / FS_RAW
    raw = np.zeros((1024, 4), np.int64)
    raw[:, 1] = (np.round(0.5 * np.sin(2 * np.pi * 1000 * t) * 2**23).astype(np.int64) << 8) & 0xFFFFFFFF
    body = raw.astype("<u4").tobytes()
    sc = ScopeRx()
    got = [sc.feed(SCOPE_HDR.pack(b"MICS", 7, c, 16, 1, 90.0, 0.5) + body[c * 1024:(c + 1) * 1024]) for c in reversed(range(16))]
    assert got == [False] * 15 + [True] and abs(sc.frame[:, 1].max() - 0.5) < 1e-3 and not sc.frame[:, 0].any()
    f, db = spectrum(sc.frame, FS_RAW)
    assert abs(f[np.argmax(db[:, 1])] - 1000) < FS_RAW / 1024 and db[:, 1].max() > -8
    assert not sc.feed(b"MICS" + bytes(20))         # trozo suelto de otra trama: no completa nada
    with tempfile.NamedTemporaryFile() as f:            # ganancia con saturación
        pl = Player(["sh", "-c", f"cat > {f.name}"], rate=FS_RAW, n=4)
        pl.gain = 16
        pl.feed(0, array.array("h", [100, -100, 4000, -4000])); pl.stop()
        out = array.array("h"); out.frombytes(open(f.name, "rb").read())
        assert list(out) == [1600, -1600, 32767, -32768], list(out)
    # canción: negra = 0.5 s y luego tempo doble
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "t.mid")
        write(p, 480, [(0, 60, True), (480, 60, False), (960, 62, True), (1440, 62, False)], [(0, 500000), (960, 250000)])
        assert midi_events(p) == [(0.0, 60, True), (0.5, 60, False), (1.0, 62, True), (1.25, 62, False)], midi_events(p)
        with tempfile.NamedTemporaryFile() as f:      # pausa a la mitad: apaga, y al seguir vuelve a encender la nota
            sp = SongPlayer(Midi(f.name))
            sp.load(p)

            async def go():
                sp.toggle(); await asyncio.sleep(0.2)
                sp.toggle(); await asyncio.sleep(0.05)
                sp.toggle(); await sp.task
            asyncio.run(go())
            sent = open(f.name, "rb").read()
            assert sent == bytes([0xB0, 123, 0, 0x90, 60, 100, 0xB0, 123, 0, 0x90, 60, 100,
                                  0x80, 60, 0, 0x90, 62, 100, 0x80, 62, 0]), sent.hex()
    # máquina: CC del canal 16, fallas activas como el firmware y etiqueta de los clips
    with tempfile.NamedTemporaryFile() as f:
        mc = Machine(Midi(f.name))
        assert clip_label(mc, False) is None and clip_label(mc, True) == ("normal", "musica")
        mc.fault(0, 0, 50); mc.fault(1, 1, 90); mc.fault(0, 2, 1); mc.fault(4, 3, 30)   # Z diente 1 y E stealth 30: inactivas
        assert mc.tag() == "X-diente_roto-50+Y-patinado-90", mc.tag()
        mc.set_printing(True)
        assert clip_label(mc, False) == ("anomalia", "impresora_X-diente_roto-50+Y-patinado-90")
        mc.fault(0, 0, 0); mc.clear(); mc.set_printing(False)
        assert mc.tag() == "" and not mc.printing
        assert open(f.name, "rb").read() == bytes([0xBF, 20, 50, 0xBF, 25, 90, 0xBF, 22, 1, 0xBF, 39, 30, 0xBF, 40, 127,
                                                   0xBF, 20, 0, 0xBF, 121, 0, 0xBF, 40, 0])
    with tempfile.TemporaryDirectory() as d:               # cambio de etiqueta y pausa sin contar pérdidas
        r = ClipRecorder("normal", 1.0, folder=d)
        for q in range(40):
            r.feed(q, blk)
        r.retag("anomalia", "musica_X-diente_roto-50")       # el resto corto (8 bloques) se tira
        for q in range(40, 80):
            r.feed(q, blk)
        r.pause()
        for q in range(200, 240):
            r.feed(q, blk)
        r.stop()
        assert r.lost == 0 and sorted(os.listdir(d)) == ["anomalia", "normal"], (r.lost, os.listdir(d))
        assert len(os.listdir(os.path.join(d, "normal"))) == 1
        names = os.listdir(os.path.join(d, "anomalia"))
        assert len(names) == 2 and all(n.startswith("musica_X-diente_roto-50_") for n in names), names
    print("self-test OK", "| MIDI:", find_midi() or "SKR Pico no conectada")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test()
    elif "--escuchar" in sys.argv:
        listen()
    elif "--log" in sys.argv:
        show_log()
    else:
        run()
