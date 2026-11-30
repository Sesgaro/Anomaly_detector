#!/usr/bin/env python3
"""Panel de RAY-MOD (Flet): estado de la placa por Ethernet, grabación de clips
para el autoencoder y teclado para los motores.

    python3 pc/panel/panel.py [--escuchar | --log | --self-test]

Solo escucha (UDP 5005 estado, 5006 detector, 5007 haz, 5008 log). PC en 192.168.77.1/24.
Clips WAV de 16 kHz en pc/model/data/normal|anomalia; si se pierde un bloque el
clip se corta (no se rellena con ceros).
"""
import array, asyncio, glob, math, os, re, socket, struct, subprocess, sys, time, wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "anomaly"))
from record import FEATURES, parse_packet as parse_window  # noqa: E402

PORT_STATUS, PORT_WINDOW, PORT_BEAM, PORT_LOG = 5005, 5006, 5007, 5008
BEAM_MAGIC, BEAM_N, SR = 0x41594152, 512, 16000  # firmware/include/eth.h, common/ipc.h
MSG_STATUS = 0x01
# common/display_link.h
STATUS_FMT = "<BBhHH3hHI"
LEVELS = ["NORMAL", "ADVERTENCIA", "ANOMALIA", "FALLA"]
FLAG_DOA_VALID = 1 << 3
FLAG_AUDIO_OK, FLAG_VIB_OK, FLAG_INA_OK = 1 << 2, 1 << 5, 1 << 6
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
                vib=ok(FLAG_VIB_OK, vib), motor_ma=ok(FLAG_INA_OK, c1), bus_mv=ok(FLAG_INA_OK, bus), up_s=up / 1000)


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

    def __init__(self, label, seconds, folder=DATA):
        self.dir = os.path.join(folder, label)
        os.makedirs(self.dir, exist_ok=True)
        self.label, self.limit = label, int(seconds * SR)
        self.wav, self.n, self.last, self.saved, self.lost, self.k = None, 0, None, 0, 0, 0

    def feed(self, seq, samples):
        if self.last is not None and self.last - 8 <= seq <= self.last:
            return                           # repetido o fuera de orden
        if self.last is not None and seq != self.last + 1:
            self.lost += max(0, seq - self.last - 1)   # seq menor = la placa se reinició
            self._close()                    # hueco: este clip termina aquí
        self.last = seq
        if self.wav is None:
            self.k += 1                      # el número de bloque se repite si la placa se reinicia
            name = f"{self.label}_{time.strftime('%Y%m%d_%H%M%S')}_{self.k:04d}_{seq:08d}.wav"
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

    def stop(self):
        self._close()


class Player:
    """Reproduce el haz por las bocinas (aplay). Los bloques perdidos se rellenan
    con silencio para que el audio no se adelante; un salto grande reinicia."""
    CMD = ["aplay", "-q", "-t", "raw", "-f", "S16_LE", "-r", str(SR), "-c", "1", "--buffer-time=150000"]

    def __init__(self, cmd=None):
        self.p = subprocess.Popen(cmd or self.CMD, stdin=subprocess.PIPE)
        self.last = None

    def feed(self, seq, samples):
        if self.p is None:
            return
        gap = 0 if self.last is None else seq - self.last - 1
        if -9 <= gap < 0:
            return                           # repetido o fuera de orden
        gap = max(gap, 0)                    # salto hacia atrás: la placa se reinició
        self.last = seq
        data = (bytes(2 * BEAM_N * gap) if 0 < gap <= 8 else b"") + \
            (samples.tobytes() if sys.byteorder == "little" else _swapped(samples))
        try:
            self.p.stdin.write(data)
            self.p.stdin.flush()
        except (BrokenPipeError, OSError):   # aplay se cerró
            self.p = None

    def stop(self):
        if self.p:
            self.p.stdin.close()
            self.p.wait(timeout=2)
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


# Teclado de la PC -> semitono desde el do de la octava (como en los DAW)
KEYMAP = {"A": 0, "W": 1, "S": 2, "E": 3, "D": 4, "F": 5, "T": 6, "G": 7, "Y": 8, "H": 9,
          "U": 10, "J": 11, "K": 12, "O": 13, "L": 14, "P": 15, ";": 16}
NAMES = ["do", "do#", "re", "re#", "mi", "fa", "fa#", "sol", "sol#", "la", "la#", "si"]


# --------------------------------------------------------------- interfaz
def run():
    import flet as ft

    LEVEL_COLOR = [ft.Colors.GREEN, ft.Colors.AMBER, ft.Colors.RED, ft.Colors.GREY]

    async def main(page: ft.Page):
        page.title = "RAY-MOD · Panel"
        page.theme = ft.Theme(color_scheme_seed=ft.Colors.TEAL)
        state = dict(status=None, win=None, beam_db=-120.0, t={}, rec=None, play=None, lost=0, last_beam=None)
        midi = Midi(find_midi())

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
                    if state["rec"]:
                        state["rec"].feed(seq, samples)
                    if state["play"]:
                        state["play"].feed(seq, samples)
                else:
                    return
                state["t"][self.port] = now

        loop = asyncio.get_running_loop()
        for port in (PORT_STATUS, PORT_WINDOW, PORT_BEAM):
            await loop.create_datagram_endpoint(lambda p=port: Rx(p), local_addr=("0.0.0.0", port), reuse_port=True)

        def card(title, *controls):
            return ft.Card(content=ft.Container(padding=16, content=ft.Column(
                [ft.Text(title, size=18, weight=ft.FontWeight.BOLD), *controls], spacing=8)))

        # ---- estado (5005) y detector (5006)
        links = {p: ft.Text("", size=12) for p in (PORT_STATUS, PORT_WINDOW, PORT_BEAM)}
        st_level = ft.Text("sin datos", size=28, weight=ft.FontWeight.BOLD)
        st_info = ft.Text("", size=14)
        if_score = ft.Text("—", size=28, weight=ft.FontWeight.BOLD)
        if_info = ft.Text("", size=13, font_family="monospace")

        # ---- audio (5007) y grabación
        beam_bar = ft.ProgressBar(value=0, bar_height=10)
        beam_txt = ft.Text("", size=13)
        label = ft.Dropdown(value="normal", width=180, label="Etiqueta",
                            options=[ft.DropdownOption(key="normal", text="normal"),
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
                state["rec"] = ClipRecorder(label.value, float(seconds.value))
                rec_btn.content = ft.Text("Detener")
            label.disabled = seconds.disabled = state["rec"] is not None
            page.update()
        rec_btn.on_click = toggle_rec

        def toggle_play(e):
            if state["play"]:
                state["play"].stop()
                state["play"] = None
            if e.control.value:
                state["play"] = Player()
        play_sw = ft.Switch(label="Escuchar", value=False, on_change=toggle_play)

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

        layout = ft.Column(scroll=ft.ScrollMode.AUTO, expand=True, controls=[
            ft.Row([ft.Text("RAY-MOD", size=24, weight=ft.FontWeight.BOLD), *links.values()], spacing=20),
            ft.ResponsiveRow([
                ft.Container(col={"md": 6}, content=card("Estado de la placa", st_level, st_info)),
                ft.Container(col={"md": 6}, content=card("Detector (Isolation Forest)", if_score, if_info)),
                ft.Container(col={"md": 12}, content=card("Audio del haz (16 kHz) · datos del autoencoder",
                                                          beam_bar, beam_txt, ft.Row([label, seconds, rec_btn, play_sw]), rec_txt)),
                ft.Container(col={"md": 12}, content=teclado),
            ]),
        ])
        page.add(ft.KeyboardListener(content=layout, autofocus=True, on_key_down=on_down, on_key_up=on_up))

        # ---- refresco de la pantalla a 10 Hz
        async def refresh():
            names = {PORT_STATUS: "estado", PORT_WINDOW: "detector", PORT_BEAM: "audio"}
            while True:
                now = time.monotonic()
                for p, t in links.items():
                    ok = now - state["t"].get(p, -99) < 2
                    t.value, t.color = f"● {names[p]} {p}", ft.Colors.GREEN if ok else ft.Colors.GREY
                s = state["status"]
                if s:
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
                    rec_txt.value = f"Grabando {r.label}: {r.saved} clips guardados, {r.n / SR:.1f} s del actual, {r.lost} perdidos"
                page.update()
                await asyncio.sleep(0.1)

        page.run_task(refresh)

    ft.run(main)


# --------------------------------------------------------------- autoprueba
def self_test():
    import tempfile
    p = struct.pack(STATUS_FMT, 1, FLAG_DOA_VALID | FLAG_INA_OK, 900, 424, 12, 300, 120, 80, 12000, 5000)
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
