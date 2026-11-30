/* Stepper synth: SKR Pico (RP2040 + 4 TMC2209) como teclado USB-MIDI.
 * Cada nota pone un motor a dar pasos a esa frecuencia (1 voz por motor).
 * STEP sale del PWM por hardware. Los motores necesitan VIN (12-24 V).
 *
 * Fallas: Control Change en el canal 16, motor m = 0..3 (X, Y, Z, E), 0 = sin falla.
 *   CC 20+m  diente roto: salta 1 paso de cada <valor>
 *   CC 24+m  patinado: baja la corriente (127 = 10 %)
 *   CC 28+m  desafinado: +valor x 0.1 %
 *   CC 32+m  paso irregular: periodo aleatorio (127 = ±30 %)
 *   CC 36+m  stealthChop (>= 64)
 *   CC 121   quita todas
 * Ej.: amidi -p hw:2,0,0 -S 'BF 14 32'. Cada cambio se anota en el serie. */
#include <Arduino.h>
#include <Adafruit_TinyUSB.h>
#include <TMCStepper.h>
#include "hardware/clocks.h"
#include "hardware/pwm.h"
#include "hardware/watchdog.h"

#define N_MOTORS   4      /* motores conectados, en el orden de abajo */
#define MAX_VOICES 3      /* con 12 V 1 A, más voces tiran la fuente */
#define RUN_MA     300    /* mA RMS por bobina (12 V 1 A); con 2 A o más: 600 y 4 voces */
#define MICROSTEPS 0      /* paso completo (en TMCStepper es 0, no 1) */
#define MIN_HZ     30.0f  /* fuera de rango se cambia de octava */
#define MAX_HZ     1500.0f
#define R_SENSE    0.11f

struct Motor {
    const char *name;
    uint8_t step, dir, en, addr;
    TMC2209Stepper *drv;
    bool ready;      /* TMC configurado */
    int8_t note;     /* nota que suena, -1 = libre */
    uint32_t since;  /* para robar la voz más vieja */
    float hz;        /* sin desafinar, 0 = silencio */
    uint32_t wrap;   /* periodo del PWM sin variación */
    uint32_t cnt;    /* pasos desde el último salto */
    uint8_t tooth, slip, detune, jitter; /* fallas (valor del CC) */
    bool stealth;
};

static Motor m[4] = {
    {"X", 11, 10, 12, 0},
    {"Y", 6, 5, 7, 2},
    {"Z", 19, 28, 2, 1},
    {"E", 14, 13, 15, 3},
};

static Adafruit_USBD_MIDI usb_midi;
static uint32_t sys_hz;

/* hz <= 0 silencia */
static void set_freq(Motor &mo, float hz) {
    uint slice = pwm_gpio_to_slice_num(mo.step), ch = pwm_gpio_to_channel(mo.step);
    uint32_t irq = save_and_disable_interrupts(); /* pwm_isr también los toca */
    mo.hz = hz;
    if (hz <= 0) {
        pwm_set_chan_level(slice, ch, 0);
    } else {
        hz *= 1.0f + mo.detune * 0.001f;
        /* divisor en 1/16 con margen para que el wrap (+30 %) quepa en 16 bits */
        float div = ceilf(sys_hz / (hz * 50000.0f) * 16.0f) / 16.0f;
        if (div < 1.0f) div = 1.0f;
        mo.wrap = (uint32_t)lroundf(sys_hz / (div * hz)) - 1;
        pwm_set_clkdiv(slice, div);
        pwm_set_wrap(slice, mo.wrap);
        pwm_set_chan_level(slice, ch, mo.wrap / 2);
    }
    restore_interrupts(irq);
}

/* Fin de cada paso: aplica diente roto y paso irregular al siguiente */
static void pwm_isr(void) {
    static uint32_t rnd = 2463534242u;
    uint32_t mask = pwm_get_irq_status_mask();
    for (int i = 0; i < N_MOTORS; i++) {
        Motor &mo = m[i];
        uint slice = pwm_gpio_to_slice_num(mo.step);
        if (!(mask & (1u << slice)))
            continue;
        pwm_clear_irq(slice);
        if (mo.hz <= 0 || (!mo.tooth && !mo.jitter))
            continue;
        uint32_t w = mo.wrap;
        if (mo.jitter) {
            rnd ^= rnd << 13; rnd ^= rnd >> 17; rnd ^= rnd << 5; /* xorshift32 */
            float r = ((int32_t)rnd / 2147483648.0f) * mo.jitter * (0.3f / 127.0f);
            w = (uint32_t)(w * (1.0f + r));
            if (w > 65535) w = 65535;
        }
        bool skip = mo.tooth && ++mo.cnt >= mo.tooth;
        if (skip)
            mo.cnt = 0;
        pwm_set_wrap(slice, w);
        pwm_set_chan_level(slice, pwm_gpio_to_channel(mo.step), skip ? 0 : w / 2);
    }
}

static float note_hz(uint8_t note) {
    float hz = 440.0f * powf(2.0f, (note - 69) / 12.0f);
    while (hz < MIN_HZ) hz *= 2;
    while (hz > MAX_HZ) hz /= 2;
    return hz;
}

static void note_on(uint8_t note) {
    Motor *v = nullptr;
    for (int i = 0; i < N_MOTORS; i++) /* nota repetida: mismo motor */
        if (m[i].note == note) v = &m[i];
    int playing = 0;
    for (int i = 0; i < N_MOTORS; i++)
        playing += m[i].note >= 0;
    for (int i = 0; i < N_MOTORS && !v && playing < MAX_VOICES; i++)
        if (m[i].note < 0) v = &m[i];
    for (int i = 0; i < N_MOTORS && !v; i++) /* sin voces libres: la más vieja */
        if (m[i].note >= 0 && (!v || m[i].since < v->since)) v = &m[i];
    if (v && v->note >= 0 && v->note != note)
        set_freq(*v, 0);
    v->note = note;
    v->since = millis();
    digitalWrite(v->en, v->ready ? LOW : HIGH); /* EN activo en bajo */
    digitalWrite(v->dir, !digitalRead(v->dir)); /* alterna el giro */
    set_freq(*v, note_hz(note));
}

static void note_off(uint8_t note) {
    for (int i = 0; i < N_MOTORS; i++)
        if (m[i].note == note) {
            m[i].note = -1;
            set_freq(m[i], 0);
            digitalWrite(m[i].en, HIGH); /* quieto con corriente chilla */
        }
}

static void all_off(void) {
    for (int i = 0; i < N_MOTORS; i++) {
        m[i].note = -1;
        set_freq(m[i], 0);
        digitalWrite(m[i].en, HIGH);
    }
}

static void apply_tmc(Motor &mo) {
    if (!mo.ready)
        return;
    mo.drv->rms_current((uint16_t)(RUN_MA * (1.0f - mo.slip * (0.9f / 127.0f))), 0.3f);
    mo.drv->en_spreadCycle(!mo.stealth);
}

static void fault_cc(uint8_t cc, uint8_t v) {
    static const char *kind[] = {"diente roto", "patinado", "desafinado", "paso irregular", "stealthChop"};
    if (cc == 121) {
        for (int i = 0; i < N_MOTORS; i++) {
            Motor &mo = m[i];
            mo.tooth = mo.slip = mo.detune = mo.jitter = 0;
            mo.stealth = false;
            set_freq(mo, mo.hz);
            apply_tmc(mo);
        }
        Serial.printf("[FALLA %lu ms] todas quitadas\n", millis());
        return;
    }
    if (cc < 20 || cc >= 40 || (cc - 20) % 4 >= N_MOTORS)
        return;
    Motor &mo = m[(cc - 20) % 4];
    switch ((cc - 20) / 4) {
    case 0: mo.tooth = v < 2 ? 0 : v; mo.cnt = 0; set_freq(mo, mo.hz); break;
    case 1: mo.slip = v; apply_tmc(mo); break;
    case 2: mo.detune = v; set_freq(mo, mo.hz); break;
    case 3: mo.jitter = v; set_freq(mo, mo.hz); break;
    case 4: mo.stealth = v >= 64; apply_tmc(mo); break;
    }
    Serial.printf("[FALLA %lu ms] motor %s %s = %u\n", millis(), mo.name, kind[(cc - 20) / 4], v);
}

/* spreadCycle: con stealthChop casi no suena */
static bool config_tmc(Motor &mo) {
    TMC2209Stepper &d = *mo.drv;
    d.begin();
    if (d.test_connection() != 0)
        return false;
    d.pdn_disable(true);     /* PDN/UART solo como UART */
    d.mstep_reg_select(true);
    d.I_scale_analog(false);
    d.toff(4);
    d.blank_time(24);
    d.microsteps(MICROSTEPS);
    d.intpol(false); /* interpolado casi no suena */
    d.TPWMTHRS(0);
    d.GSTAT(0b111); /* para detectar el próximo reinicio */
    if (d.test_connection() != 0)
        return false;
    mo.ready = true;
    apply_tmc(mo);
    return true;
}

static void play_scale(void) { /* al arrancar: do-mi-sol-do */
    static const uint8_t notes[] = {60, 64, 67, 72};
    for (uint8_t n : notes) {
        note_on(n);
        delay(250);
        note_off(n);
    }
}

void setup() {
    TinyUSBDevice.setProductDescriptor("RAY-MOD Stepper Synth");
    usb_midi.begin();
    Serial.begin(115200);
    /* re-enumerar si la PC la vio antes de agregar el MIDI */
    if (TinyUSBDevice.mounted()) {
        TinyUSBDevice.detach();
        delay(10);
        TinyUSBDevice.attach();
    }

    Serial2.setTX(8); /* UART compartido por los 4 TMC2209 */
    Serial2.setRX(9);
    Serial2.begin(115200);

    sys_hz = clock_get_hz(clk_sys);
    for (int i = 0; i < 4; i++) {
        Motor &mo = m[i];
        mo.drv = new TMC2209Stepper(&Serial2, R_SENSE, mo.addr);
        mo.note = -1;
        pinMode(mo.dir, OUTPUT);
        pinMode(mo.en, OUTPUT);
        /* apagado hasta configurarlo: de fábrica arranca a corriente máxima */
        digitalWrite(mo.en, HIGH);
        gpio_set_function(mo.step, GPIO_FUNC_PWM);
        set_freq(mo, 0);
        pwm_set_irq_enabled(pwm_gpio_to_slice_num(mo.step), i < N_MOTORS);
        pwm_set_enabled(pwm_gpio_to_slice_num(mo.step), true);
    }
    irq_set_exclusive_handler(PWM_IRQ_WRAP, pwm_isr);
    irq_set_enabled(PWM_IRQ_WRAP, true);
    watchdog_enable(4000, true);
}

void loop() {
    watchdog_update();
    uint8_t p[4];
    while (usb_midi.readPacket(p)) {
        uint8_t type = p[1] & 0xF0, chan = p[1] & 0x0F;
        if (chan == 15) { /* canal 16 = fallas */
            if (type == 0xB0)
                fault_cc(p[2], p[3]);
            continue;
        }
        if (chan == 9) /* canal 10 = batería */
            continue;
        if (type == 0x90 && p[3] > 0)
            note_on(p[2]);
        else if (type == 0x80 || type == 0x90)
            note_off(p[2]);
        else if (type == 0xB0 && (p[2] == 120 || p[2] == 123)) /* all notes off */
            all_off();
    }

    static uint32_t last;
    if (millis() - last < 1000)
        return;
    last = millis();
    bool new_ready = false;
    for (int i = 0; i < N_MOTORS; i++) {
        Motor &mo = m[i];
        /* si VIN bajó, el TMC vuelve a fábrica: apagar y reconfigurar */
        if (mo.ready && (mo.drv->test_connection() != 0 || (mo.drv->GSTAT() & 1))) {
            mo.ready = false;
            digitalWrite(mo.en, HIGH);
            Serial.printf("[TMC %s] se reinició o no contesta (¿bajó VIN?)\n", mo.name);
        }
        if (m[i].ready)
            continue;
        m[i].ready = config_tmc(m[i]);
        if (m[i].ready)
            Serial.printf("[TMC %s] listo GCONF=0x%03lX CHOPCONF=0x%08lX\n", m[i].name, m[i].drv->GCONF(), m[i].drv->CHOPCONF());
        else
            Serial.printf("[TMC %s] no contesta (¿hay VIN?)\n", m[i].name);
        new_ready |= m[i].ready;
    }
    static bool played;
    if (new_ready && !played) { /* solo la primera vez */
        played = true;
        play_scale();
    }
}
