/* M4 (FreeRTOS): todo lo que no es audio.
 *
 *  Tarea       Prio  Periodo  Qué hace
 *  supervisor   5    100 ms   latido del M7
 *  sensores     4     10 ms   INA3221 (100 ms) y FIFO del MPU (30 ms), comparten I2C1
 *  pantalla     3      2 ms   USART2, actualización de la pantalla, botón, LEDs
 *  log          1      1 s    resumen por Ethernet (UDP 5008)
 *  red          2      2 ms   Ethernet: estado, detector, haz, log y muestras crudas
 *
 * LEDs: LD1 latido, LD2 actualizando la pantalla, LD3 falla o M7 caído.
 * Con USER presionado al arrancar suelta el SWD (programar la pantalla). */
#include "stm32h7xx_hal.h"
#include "FreeRTOS.h"
#include "task.h"
#include "display_link.h"
#include "display_fwpush.h"
#include "display_fw_info.h"
#include "status.h"
#include "ina3221.h"
#include "mpu9250.h"
#include "eth.h"
#include "ipc.h"
#include <math.h>
#include <string.h>
#include <stdio.h>
#include <stdarg.h>

extern const uint8_t display_fw_image[];

#define LD1_PORT GPIOB
#define LD1_PIN  GPIO_PIN_0
#define LD2_PORT GPIOE
#define LD2_PIN  GPIO_PIN_1
#define LD3_PORT GPIOB
#define LD3_PIN  GPIO_PIN_14
#define BTN_PORT GPIOC
#define BTN_PIN  GPIO_PIN_13

#define RX_BUF   512u

static UART_HandleTypeDef huart2;       /* pantalla */
static volatile uint8_t  rx_buf[RX_BUF];
static volatile uint16_t rx_head;
static uint16_t rx_tail;
static volatile bool m7_dead;

static dl_parser_t parser;
static fwpush_t    push;

/* Últimas lecturas, para el log */
static struct {
    bool       ina_ok, mpu_new;
    int32_t    bus_mv[3];
    int16_t    ma[3];
    bool       crit, warn;
    mpu_vib_t  vib;
    bool        win_new;
    an_packet_t win;
} sens;

/* ------------------------------------------------------------- FreeRTOS + HAL */

/* SysTick es de FreeRTOS; el tick de la HAL avanza aquí */
HAL_StatusTypeDef HAL_InitTick(uint32_t prio)
{
    (void)prio;
    return HAL_OK;
}

void vApplicationTickHook(void)
{
    HAL_IncTick();
}

void vApplicationStackOverflowHook(TaskHandle_t t, char *name)
{
    (void)t; (void)name;
    taskDISABLE_INTERRUPTS();
    HAL_GPIO_WritePin(LD3_PORT, LD3_PIN, GPIO_PIN_SET);
    for (;;) {}
}

void vApplicationMallocFailedHook(void)
{
    vApplicationStackOverflowHook(NULL, NULL);
}

/* ------------------------------------------------------------- hardware */

static void gpio_init(void)
{
    GPIO_InitTypeDef g = {0};

    __HAL_RCC_GPIOB_CLK_ENABLE();
    __HAL_RCC_GPIOC_CLK_ENABLE();
    __HAL_RCC_GPIOD_CLK_ENABLE();
    __HAL_RCC_GPIOE_CLK_ENABLE();

    g.Mode = GPIO_MODE_OUTPUT_PP;
    g.Speed = GPIO_SPEED_FREQ_LOW;
    g.Pin = LD1_PIN | LD3_PIN;
    HAL_GPIO_Init(GPIOB, &g);
    g.Pin = LD2_PIN;
    HAL_GPIO_Init(GPIOE, &g);

    g.Mode = GPIO_MODE_INPUT;
    g.Pull = GPIO_NOPULL;
    g.Pin = BTN_PIN;
    HAL_GPIO_Init(BTN_PORT, &g);
}

static void uart_init(void)
{
    GPIO_InitTypeDef g = {0};

    __HAL_RCC_USART2_CLK_ENABLE();
    g.Pin = GPIO_PIN_5 | GPIO_PIN_6;        /* PD5 TX, PD6 RX (CN11-41, CN11-43) */
    g.Mode = GPIO_MODE_AF_PP;
    g.Pull = GPIO_PULLUP;
    g.Speed = GPIO_SPEED_FREQ_MEDIUM;
    g.Alternate = GPIO_AF7_USART2;
    HAL_GPIO_Init(GPIOD, &g);

    huart2.Instance = USART2;
    huart2.Init.BaudRate = DL_BAUDRATE;
    huart2.Init.WordLength = UART_WORDLENGTH_8B;
    huart2.Init.StopBits = UART_STOPBITS_1;
    huart2.Init.Parity = UART_PARITY_NONE;
    huart2.Init.Mode = UART_MODE_TX_RX;
    huart2.Init.HwFlowCtl = UART_HWCONTROL_NONE;
    huart2.Init.OverSampling = UART_OVERSAMPLING_16;
    HAL_UART_Init(&huart2);

    __HAL_UART_ENABLE_IT(&huart2, UART_IT_RXNE);
    HAL_NVIC_SetPriority(USART2_IRQn, 1, 0);    /* no usa la API de FreeRTOS */
    HAL_NVIC_EnableIRQ(USART2_IRQn);
}

/* Log por Ethernet (UDP ETH_LOG_PORT), desde cualquier tarea */
void log_printf(const char *fmt, ...)
{
    char buf[160];
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(buf, sizeof(buf), fmt, ap);
    va_end(ap);
    if (n <= 0)
        return;
    if (n >= (int)sizeof(buf))
        n = sizeof(buf) - 1;
    eth_log(buf, (unsigned)n);
}

static const char *state_name(fwpush_state_t s)
{
    static const char *names[] = { "espera", "consultando", "borrando", "enviando",
                                   "verificando", "reiniciando", "al dia", "fallo" };
    return (unsigned)s < sizeof(names) / sizeof(names[0]) ? names[s] : "?";
}

void USART2_IRQHandler(void)
{
    uint32_t isr = USART2->ISR;

    if (isr & (USART_ISR_ORE | USART_ISR_FE | USART_ISR_NE))
        USART2->ICR = USART_ICR_ORECF | USART_ICR_FECF | USART_ICR_NECF;
    if (isr & USART_ISR_RXNE_RXFNE) {
        uint8_t b = (uint8_t)USART2->RDR;
        uint16_t next = (uint16_t)((rx_head + 1u) % RX_BUF);
        if (next != rx_tail) {
            rx_buf[rx_head] = b;
            rx_head = next;
        }
    }
}

static void uart_send(const uint8_t *data, uint32_t len)
{
    HAL_UART_Transmit(&huart2, (uint8_t *)data, (uint16_t)len, 50);
}

void link_send(uint8_t type, const void *payload, uint8_t len)
{
    uint8_t buf[DL_MAX_PAYLOAD + 5];
    size_t n = dl_encode(type, payload, len, buf);
    uart_send(buf, (uint32_t)n);
}

/* Copia coherente del bloque del M7 */
static bool ipc_snapshot(ipc_t *out)
{
    if (IPC->magic != IPC_MAGIC)
        return false;
    for (int tries = 0; tries < 4; tries++) {
        uint32_t s0 = IPC->seq;
        __DMB();
        memcpy(out, (const void *)IPC, sizeof(*out));
        __DMB();
        if (!(s0 & 1u) && s0 == IPC->seq)
            return true;
    }
    return false;
}

static void programmer_mode(void)
{
    __HAL_RCC_GPIOA_CLK_ENABLE();
    GPIOA->PUPDR &= ~(GPIO_PUPDR_PUPD13 | GPIO_PUPDR_PUPD14);
    GPIOA->MODER |= GPIO_MODER_MODE13 | GPIO_MODER_MODE14;
    for (;;) {                                  /* sin FreeRTOS: espera activa */
        HAL_GPIO_TogglePin(LD3_PORT, LD3_PIN);
        for (volatile uint32_t i = 0; i < 6000000u; i++) {}
    }
}

/* ------------------------------------------------------------- tareas */

static void supervisor_task(void *arg)
{
    (void)arg;
    TickType_t t = xTaskGetTickCount();
    uint32_t last = IPC->heartbeat, stale = 0;
    for (;;) {
        vTaskDelayUntil(&t, pdMS_TO_TICKS(100));
        uint32_t hb = IPC->heartbeat;
        stale = (hb == last) ? stale + 1 : 0;
        last = hb;
        bool dead = stale >= 3;                 /* 300 ms sin bloques de audio */
        if (dead && !m7_dead)
            log_printf("[M4] el M7 no responde (latido detenido)\r\n");
        m7_dead = dead;
        status_set_m7(!dead);
    }
}

/* Direcciones que contestan en I2C1 (cuando falta un sensor) */
static void i2c_scan(void)
{
    char list[80] = "";
    size_t n = 0;
    for (uint8_t a = 0x08; a < 0x78 && n < sizeof(list) - 6; a++)
        if (HAL_I2C_IsDeviceReady(&hi2c1, (uint16_t)(a << 1), 1, 2) == HAL_OK)
            n += snprintf(list + n, sizeof(list) - n, " 0x%02X", a);
    bool scl, sda;
    i2c1_lines(&scl, &sda);
    log_printf("[I2C1] responden:%s | en reposo SCL %s, SDA %s%s\r\n", n ? list : " ninguna",
               scl ? "alto" : "BAJO", sda ? "alto" : "BAJO",
               (scl && sda) ? "" : " (algo sostiene la línea: corto a GND, módulo sin 3V3 o sin pull-up)");
}

static void sensors_task(void *arg)
{
    (void)arg;
    uint16_t ina = 0;
    uint8_t who = 0, ina_fails = 0;
    bool ina_warned = false, mpu_warned = false;
    /* ventana del detector (~1 s) */
    float i_s1 = 0, i_s2 = 0;
    uint32_t i_n = 0, an_seq = 0, vib_t = 0;
    mpu_vib_t vib = {0};
    bool vib_have = false;

    TickType_t t = xTaskGetTickCount();
    for (uint32_t tick = 0;; tick++) {
        vTaskDelayUntil(&t, pdMS_TO_TICKS(10));

        /* Sin sensor: reintenta cada segundo */
        if (tick % 100 == 0 && (!ina || !who)) {
            if (!ina) {
                uint16_t manuf = 0, die = 0;
                ina = ina3221_init(&manuf, &die);
                if (ina)
                    log_printf("[INA3221] encontrado en 0x%02X, fabricante 0x%04X (esperado 0x5449), chip 0x%04X (esperado 0x3220)\r\n",
                               ina, manuf, die);
                else if (!ina_warned)
                    log_printf("[INA3221] no responde en I2C1 (PB8/PB9, direcciones 0x40-0x43); reintentando cada 1 s\r\n");
            }
            if (!who) {
                who = mpu9250_init();
                if (who)
                    log_printf("[MPU] encontrado en 0x68, WHO_AM_I 0x%02X (0x71 MPU-9250, 0x70 MPU-6500)\r\n", who);
                else if (!mpu_warned)
                    log_printf("[MPU] no responde en I2C1 (0x68): falló el paso %d, error I2C 0x%lX; reintentando cada 1 s\r\n",
                               mpu9250_fail_step, (unsigned long)hi2c1.ErrorCode);
            }
            if ((!ina && !ina_warned) || (!who && !mpu_warned))
                i2c_scan();
            ina_warned |= !ina;
            mpu_warned |= !who;
        }
        if (who && tick % 100 == 50 && HAL_GetTick() - vib_t > 2000) {
            uint32_t o, f, b, m;
            mpu9250_stats(&o, &f, &b, &m);
            log_printf("[MPU] sin ventana válida: desbordes %lu, lecturas fallidas %lu (última 0x%08lX), "
                       "ventanas descartadas (media lejos de 1 g) %lu, muestras %lu\r\n",
                       (unsigned long)o, (unsigned long)f, (unsigned long)mpu9250_last_err(), (unsigned long)b,
                       (unsigned long)m);
        }

        mpu_vib_t v;
        if (who && tick % 3 == 0 && mpu9250_poll(&v)) {
            status_set_vib((uint16_t)(v.rms_mg + 0.5f));
            vib = v;
            vib_t = HAL_GetTick();
            vib_have = true;
            taskENTER_CRITICAL();
            sens.vib = v;
            sens.mpu_new = true;
            taskEXIT_CRITICAL();
        }

        if (ina && tick % 10 == 0) {
            int16_t ma[3] = {0};
            int32_t bus[3] = {0}, sh[3] = {0};
            bool ok = true;
            for (int ch = 0; ch < 3; ch++) {
                ok &= ina3221_read(ch, &bus[ch], &sh[ch]);
                ma[ch] = (int16_t)(sh[ch] / INA3221_SHUNT_MOHM);   /* uV / mOhm = mA */
            }
            ina_fails = ok ? 0 : ina_fails + 1;
            if (ok) {
                float i = (float)sh[DL_MOTOR_CH] / INA3221_SHUNT_MOHM;   /* mA con decimales */
                i_s1 += i;
                i_s2 += i * i;
                i_n++;
            }
            if (ina_fails >= 10) {                         /* 1 s sin respuesta */
                log_printf("[INA3221] dejó de responder\r\n");
                ina = 0;
                ina_fails = 0;
                ina_warned = false;
            }
            status_set_power(ok, ma, (uint16_t)(bus[DL_MOTOR_CH] < 0 ? 0 : bus[DL_MOTOR_CH]));
            taskENTER_CRITICAL();
            sens.ina_ok = ok;
            memcpy(sens.bus_mv, bus, sizeof(bus));
            memcpy(sens.ma, ma, sizeof(ma));
            sens.crit = ina3221_critical();
            sens.warn = ina3221_warning();
            taskEXIT_CRITICAL();
        }

        if (tick % 100 == 50) {   /* cierre de ventana (desfasado de los reintentos) */
            an_packet_t w = {.magic = AN_MAGIC, .seq = an_seq++, .t_ms = HAL_GetTick(), .score = -1.0f};
            float ae = IPC->ae_score;
            if (IPC->magic == IPC_MAGIC && ae >= 0.0f) {
                w.valid |= AN_OK_AE;
                w.x[AN_AE] = ae;
            }
            if (vib_have && HAL_GetTick() - vib_t < 2000u) {
                w.valid |= AN_OK_VIB;
                w.x[AN_VIB_RMS] = vib.rms_mg;
                w.x[AN_VIB_CREST] = vib.crest;
                w.x[AN_VIB_KURT] = vib.kurt;
            }
            if (i_n) {
                float m = i_s1 / (float)i_n, var = i_s2 / (float)i_n - m * m;
                w.valid |= AN_OK_I;
                w.x[AN_I_MEAN] = m;
                w.x[AN_I_STD] = var > 0.0f ? sqrtf(var) : 0.0f;
            }
            i_s1 = i_s2 = 0.0f;
            i_n = 0;
            if (w.valid == AN_OK_ALL)
                w.score = an_score(w.x);
            w.level = an_level(w.score);
            eth_send_window(&w);
            taskENTER_CRITICAL();
            sens.win = w;
            sens.win_new = true;
            taskEXIT_CRITICAL();
        }
    }
}

static void display_task(void *arg)
{
    (void)arg;
    uart_init();
    push.image = display_fw_image;
    push.size = DISPLAY_FW_SIZE;
    push.crc32 = DISPLAY_FW_CRC32;
    push.send = uart_send;
    fwpush_init(&push, HAL_GetTick());

    uint32_t last_blink = 0, btn_t0 = 0, last_log = 0;
    bool btn_prev = false;
    fwpush_state_t prev_state = push.state;
    uint32_t last_seq = 0;

    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(2));
        uint32_t now = HAL_GetTick();

        while (rx_tail != rx_head) {
            uint8_t b = rx_buf[rx_tail];
            rx_tail = (uint16_t)((rx_tail + 1u) % RX_BUF);
            if (dl_parse_byte(&parser, b) &&
                !fwpush_on_frame(&push, parser.type, parser.payload, parser.len, now) &&
                !fwpush_busy(&push))
                status_on_frame(parser.type, parser.payload, parser.len);
        }

        fwpush_poll(&push, now);
        if (push.state != prev_state) {
            if (push.state == FWPUSH_FAILED)
                log_printf("[M4] pantalla: %s (error %u)\r\n", state_name(push.state), push.last_error);
            else if (push.state == FWPUSH_REBOOT)
                log_printf("[M4] pantalla: %s (transferencia en %lu ms)\r\n", state_name(push.state),
                           (unsigned long)(now - push.start_ms));
            else
                log_printf("[M4] pantalla: %s\r\n", state_name(push.state));
            prev_state = push.state;
        }
        if (push.state == FWPUSH_DATA && now - last_log >= 2000u) {
            last_log = now;
            log_printf("[M4] enviando %u%%\r\n", fwpush_progress(&push));
        }

        /* Enfoque de la pantalla al M7, ángulo del M7 a la pantalla */
        const dl_config_t *cfg = status_config();
        IPC->focus_ddeg = cfg->focus_ddeg;
        IPC->aperture_ddeg = cfg->aperture_ddeg;
        ipc_t a;
        if (!m7_dead && ipc_snapshot(&a) && a.seq != last_seq) {
            last_seq = a.seq;
            status_set_doa(a.doa_valid, (int16_t)(a.doa_deg * 10.0f + 0.5f));
        }

        if (!fwpush_busy(&push) && push.state != FWPUSH_IDLE && push.state != FWPUSH_QUERY)
            status_poll(now);

        /* Botón USER: forzar actualización */
        bool btn = HAL_GPIO_ReadPin(BTN_PORT, BTN_PIN) == GPIO_PIN_SET;
        if (btn && !btn_prev && now - btn_t0 > 300u) {
            btn_t0 = now;
            log_printf("[M4] boton USER: forzando actualizacion\r\n");
            fwpush_force(&push, now);
        }
        btn_prev = btn;

        if (now - last_blink >= (fwpush_busy(&push) ? 100u : 500u)) {
            last_blink = now;
            HAL_GPIO_TogglePin(LD1_PORT, LD1_PIN);
        }
        HAL_GPIO_WritePin(LD2_PORT, LD2_PIN, fwpush_busy(&push) ? GPIO_PIN_SET : GPIO_PIN_RESET);
        HAL_GPIO_WritePin(LD3_PORT, LD3_PIN,
                          (push.state == FWPUSH_FAILED || m7_dead) ? GPIO_PIN_SET : GPIO_PIN_RESET);
    }
}

static void log_task(void *arg)
{
    (void)arg;
    log_printf("\r\n[M4] arranque (FreeRTOS, %lu MHz). Firmware de pantalla incrustado: %lu bytes, CRC %08lX\r\n",
               (unsigned long)(SystemCoreClock / 1000000u),
               (unsigned long)DISPLAY_FW_SIZE, (unsigned long)DISPLAY_FW_CRC32);

    ipc_t a;
    while (!ipc_snapshot(&a))
        vTaskDelay(pdMS_TO_TICKS(50));
    log_printf("[M7] reloj %lu MHz%s | audio %s%s\r\n", (unsigned long)a.m7_mhz,
               a.clk_ok ? "" : " (fallo la configuracion de 400 MHz)",
               a.audio_ok ? "SAI1 a 48 kHz en marcha" : "ERROR al iniciar SAI1/DMA",
               a.m4_forced ? " | el M4 lo encendio el M7 (BCM4 apagado)" : "");

#if !__has_include("if_model.h")
    log_printf("[IF] sin modelo (falta include/if_model.h): solo se mandan las variables por UDP %u\r\n", AN_PORT);
#endif

    uint32_t prev_blocks = a.blocks, prev_outside = a.outside_blocks;
    TickType_t t = xTaskGetTickCount();
    for (;;) {
        vTaskDelayUntil(&t, pdMS_TO_TICKS(1000));

        if (ipc_snapshot(&a) && a.blocks != prev_blocks) {
            uint32_t blocks = a.blocks - prev_blocks, outside = a.outside_blocks - prev_outside;
            prev_blocks = a.blocks;
            prev_outside = a.outside_blocks;
            uint32_t cycles = a.cycles_max;
            IPC->cycles_max = 0;
            char lv[4][8];
            for (int m = 0; m < 4; m++) {
                if (a.silent_mask & (1u << m))
                    snprintf(lv[m], sizeof(lv[m]), "--");
                else
                    snprintf(lv[m], sizeof(lv[m]), "%d", (int)(a.level_db[m] - 0.5f));
            }
            log_printf("[MIC] dBFS m1 %s m2 %s m3 %s m4 %s | haz %d\r\n", lv[0], lv[1], lv[2], lv[3],
                       (int)(a.beam_db - 0.5f));
            log_printf("[DOA] %d grados, conf %d%%, %s | arco %d%% compuerta %d%% | fuera %lu%%%s | CPU M7 %lu%% | perdidos %lu\r\n",
                       (int)(a.doa_deg + 0.5f), (int)(a.conf * 100.0f + 0.5f),
                       !a.doa_valid ? "sin fuente" : (a.outside ? "fuera" : "dentro"),
                       (int)(a.arc_frac * 100.0f + 0.5f), (int)(a.gate * 100.0f + 0.5f),
                       (unsigned long)(100u * outside / blocks),
                       a.interference ? " INTERFERENCIA" : "",
                       (unsigned long)(100ull * cycles / (a.m7_mhz * 1000u * 32u)),
                       (unsigned long)a.overruns);
            uint32_t mel = a.ae_mel_cyc_max, nn = a.ae_nn_cyc_max;
            IPC->ae_mel_cyc_max = IPC->ae_nn_cyc_max = 0;
            log_printf("[AE] log-mel %lu us, red %lu us (CPU M7 +%lu%%) | error %ld e-4, score %ld e-4\r\n",
                       (unsigned long)(mel / a.m7_mhz), (unsigned long)(nn / a.m7_mhz),
                       (unsigned long)(100ull * (mel + nn) / (a.m7_mhz * 1000u * 32u)),
                       (long)(a.ae_err * 1e4f + 0.5f), (long)(a.ae_score * 1e4f + 0.5f));
        }

        taskENTER_CRITICAL();
        typeof(sens) s = sens;
        sens.mpu_new = false;
        sens.win_new = false;
        taskEXIT_CRITICAL();
        if (s.mpu_new)
            log_printf("[MPU] vib %d mg (x %d y %d z %d) | media x %d y %d z %d mg | %lu muestras, desbordes %lu, en cero %lu, resincronizadas %lu, picos %lu\r\n",
                       (int)(s.vib.rms_mg + 0.5f), (int)(s.vib.rms_axis_mg[0] + 0.5f),
                       (int)(s.vib.rms_axis_mg[1] + 0.5f), (int)(s.vib.rms_axis_mg[2] + 0.5f),
                       (int)s.vib.mean_mg[0], (int)s.vib.mean_mg[1], (int)s.vib.mean_mg[2],
                       (unsigned long)s.vib.samples, (unsigned long)s.vib.overflows,
                       (unsigned long)s.vib.zeros, (unsigned long)s.vib.resyncs, (unsigned long)s.vib.spikes);
        log_printf("[INA3221] CH1 (motor) %ld mV %d mA | CH2 %ld mV %d mA | CH3 %ld mV %d mA | CRIT %d WARN %d%s\r\n",
                   (long)s.bus_mv[0], s.ma[0], (long)s.bus_mv[1], s.ma[1], (long)s.bus_mv[2], s.ma[2],
                   s.crit, s.warn, s.ina_ok ? "" : " (sin lectura)");
        {
            static uint32_t pok, perr, pnob;
            uint32_t ok, err, nob;
            eth_stats(&ok, &err, &nob);
            if (eth_link_up())
                log_printf("[ETH] tramas/s enviadas %lu, fallidas %lu, sin memoria %lu\r\n",
                           (unsigned long)(ok - pok), (unsigned long)(err - perr), (unsigned long)(nob - pnob));
            pok = ok, perr = err, pnob = nob;
        }
        if (s.win_new) {
            const an_packet_t *w = &s.win;
            log_printf("[IF] score %ld e-3 nivel %u | AE %ld e-4%s vib %ld mg cresta %ld e-1 curt %ld e-1%s | I %ld +- %ld mA%s\r\n",
                       (long)(w->score * 1e3f), w->level, (long)(w->x[AN_AE] * 1e4f),
                       w->valid & AN_OK_AE ? "" : " (sin dato)", (long)w->x[AN_VIB_RMS],
                       (long)(w->x[AN_VIB_CREST] * 10.0f), (long)(w->x[AN_VIB_KURT] * 10.0f),
                       w->valid & AN_OK_VIB ? "" : " (sin dato)", (long)w->x[AN_I_MEAN],
                       (long)w->x[AN_I_STD], w->valid & AN_OK_I ? "" : " (sin dato)");
        }
    }
}

/* ------------------------------------------------------------- arranque */

int main(void)
{
    /* Dormir hasta que el M7 configure los relojes (libera HSEM 0) */
    __HAL_RCC_HSEM_CLK_ENABLE();
    HAL_HSEM_ActivateNotification(__HAL_HSEM_SEMID_TO_MASK(0));
    HAL_PWREx_ClearPendingEvent();
    HAL_PWREx_EnterSTOPMode(PWR_MAINREGULATOR_ON, PWR_STOPENTRY_WFE, PWR_D2_DOMAIN);
    __HAL_HSEM_CLEAR_FLAG(__HAL_HSEM_SEMID_TO_MASK(0));

    HAL_Init();                         /* calcula SystemCoreClock (200 MHz) */
    gpio_init();
    if (HAL_GPIO_ReadPin(BTN_PORT, BTN_PIN) == GPIO_PIN_SET)
        programmer_mode();

    xTaskCreate(supervisor_task, "super",    256, NULL, 5, NULL);
    xTaskCreate(sensors_task,    "sensores", 512, NULL, 4, NULL);
    xTaskCreate(display_task,    "pantalla", 768, NULL, 3, NULL);
    xTaskCreate(log_task,        "log",      512, NULL, 1, NULL);
    xTaskCreate(eth_task,        "red",      768, NULL, 2, NULL);
    vTaskStartScheduler();
    for (;;) {}
}
