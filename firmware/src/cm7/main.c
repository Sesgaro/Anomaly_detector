/* M7: configura relojes, despierta al M4 y procesa el audio; publica en common/ipc.h */
#include "stm32h7xx_hal.h"
#include "audio.h"
#include "audio_dsp.h"
#include "ae.h"
#include "ipc.h"
#include <string.h>

_Static_assert(IPC_BEAM_N == AU_BLOCK16, "el anillo del haz guarda un bloque de 16 kHz por ranura");
_Static_assert(0x1000u + sizeof(ipc_scope_t) <= 0x6000u, "IPC_SCOPE pisa el anillo del haz");
_Static_assert(0x6000u + sizeof(ipc_beam_t) <= 0x10000u, "el anillo del haz no cabe en SRAM4 (64 KB)");

#define M4_STOP_TIMEOUT_MS 50u

/* 400 MHz desde el HSI. Solo SMPS directo: otra alimentación bloquea la placa.
 * AXI/AHB 200 MHz, APB 100 MHz, M4 a 200 MHz. */
static bool clock_init(void)
{
    RCC_OscInitTypeDef o = {0};
    RCC_ClkInitTypeDef c = {0};
    RCC_PeriphCLKInitTypeDef p = {0};

    if (HAL_PWREx_ConfigSupply(PWR_DIRECT_SMPS_SUPPLY) != HAL_OK)
        return false;
    __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);
    while (!__HAL_PWR_GET_FLAG(PWR_FLAG_VOSRDY)) {}

    o.OscillatorType = RCC_OSCILLATORTYPE_HSI;
    o.HSIState = RCC_HSI_DIV1;
    o.HSICalibrationValue = RCC_HSICALIBRATION_DEFAULT;
    o.PLL.PLLState = RCC_PLL_ON;
    o.PLL.PLLSource = RCC_PLLSOURCE_HSI;
    o.PLL.PLLM = 4;                         /* 16 MHz */
    o.PLL.PLLN = 50;                        /* VCO 800 MHz */
    o.PLL.PLLP = 2;                         /* 400 MHz */
    o.PLL.PLLQ = 4;
    o.PLL.PLLR = 2;
    o.PLL.PLLRGE = RCC_PLL1VCIRANGE_3;
    o.PLL.PLLVCOSEL = RCC_PLL1VCOWIDE;
    if (HAL_RCC_OscConfig(&o) != HAL_OK)
        return false;

    c.ClockType = RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_D1PCLK1 |
                  RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2 | RCC_CLOCKTYPE_D3PCLK1;
    c.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
    c.SYSCLKDivider = RCC_SYSCLK_DIV1;
    c.AHBCLKDivider = RCC_HCLK_DIV2;
    c.APB3CLKDivider = RCC_APB3_DIV2;
    c.APB1CLKDivider = RCC_APB1_DIV2;
    c.APB2CLKDivider = RCC_APB2_DIV2;
    c.APB4CLKDivider = RCC_APB4_DIV2;
    if (HAL_RCC_ClockConfig(&c, FLASH_LATENCY_2) != HAL_OK)
        return false;

    /* I2C1 en el HSI (temporización para 64 MHz) */
    p.PeriphClockSelection = RCC_PERIPHCLK_I2C123;
    p.I2c123ClockSelection = RCC_I2C123CLKSOURCE_HSI;
    return HAL_RCCEx_PeriphCLKConfig(&p) == HAL_OK;
}

static bool m4_stopped(uint32_t timeout_ms)
{
    uint32_t t0 = HAL_GetTick();
    while (__HAL_RCC_GET_FLAG(RCC_FLAG_D2CKRDY) != RESET)
        if (HAL_GetTick() - t0 >= timeout_ms)
            return false;
    return true;
}

void SysTick_Handler(void)
{
    HAL_IncTick();
}

/* Enfoque y apertura (del M4), con valores por defecto */
static void read_config(float *focus, float *aperture)
{
    int f = IPC->focus_ddeg, a = IPC->aperture_ddeg;
    *focus = (f >= 0 && f <= 3600) ? f / 10.0f : 90.0f;
    *aperture = (a > 0 && a <= 3600) ? a / 10.0f : 60.0f;
}

static void publish(const audio_block_t *b)
{
    volatile ipc_t *s = IPC;
    s->seq++;                                   /* impar: escribiendo */
    __DMB();
    for (int m = 0; m < 4; m++)
        s->level_db[m] = b->dsp.level_db[m];
    s->beam_db = b->dsp.beam_db;
    s->doa_deg = b->dsp.doa_deg;
    s->conf = b->dsp.conf;
    s->doa_valid = b->dsp.doa_valid;
    s->outside = b->dsp.outside;
    s->interference = b->interference;
    s->arc_frac = b->dsp.arc_frac;
    s->gate = b->dsp.gate;
    s->silent_mask = (uint8_t)(b->silent[0] | b->silent[1] << 1 | b->silent[2] << 2 | b->silent[3] << 3);
    s->blocks++;
    s->outside_blocks += b->dsp.outside;
    s->overruns = b->overruns;
    if (b->cycles > s->cycles_max)
        s->cycles_max = b->cycles;
    __DMB();
    s->seq++;                                   /* par: listo */
}

int main(void)
{
    /* Si el M4 arrancó solo, espera dormido a los relojes (patrón de CubeMX) */
    int32_t t = 0xFFFF;
    while (__HAL_RCC_GET_FLAG(RCC_FLAG_D2CKRDY) != RESET && --t > 0) {}
    bool m4_waiting = t > 0;

    HAL_Init();
    bool clk_ok = clock_init();
    memset((void *)IPC, 0, sizeof(ipc_t));      /* antes de despertar al M4 */
    IPC_SCOPE->seq = 0;
    IPC_BEAM->wr = 0;

    /* Si el M4 no arrancó solo, se enciende ahora y se espera a que duerma */
    bool forced = false;
    if (!m4_waiting) {
        HAL_RCCEx_EnableBootCore(RCC_BOOT_C2);
        forced = true;
        m4_stopped(M4_STOP_TIMEOUT_MS);
    }
    __HAL_RCC_HSEM_CLK_ENABLE();
    HAL_HSEM_FastTake(0);
    HAL_HSEM_Release(0, 0);                     /* despierta al M4 */

    bool audio_ok = audio_init();               /* también MPU y cachés */
    IPC->m7_mhz = SystemCoreClock / 1000000u;
    IPC->clk_ok = clk_ok;
    IPC->audio_ok = audio_ok;
    IPC->m4_forced = forced;
    ae_init();
    IPC->ae_score = -1.0f;
    __DMB();
    IPC->magic = IPC_MAGIC;

    uint32_t last_hb = HAL_GetTick();
    audio_block_t ab;
    for (;;) {
        float focus, aperture;
        read_config(&focus, &aperture);

        if (audio_ok && audio_poll(focus, aperture, &ab)) {
            publish(&ab);
            const float *beam = au_dsp_beam16k();
            volatile int16_t *dst = IPC_BEAM->s[IPC_BEAM->wr % IPC_BEAM_SLOTS];
            /* El AE ve el haz cuantizado a 16 bits, igual que los clips WAV con que se entrenó:
             * en float las bandas vacías caen bajo el piso de cuantización y el error se dispara ×8 */
            static float q[IPC_BEAM_N];
            for (int i = 0; i < IPC_BEAM_N; i++) {
                float v = beam[i] * 32767.0f;
                dst[i] = (int16_t)(v > 32767.0f ? 32767 : v < -32768.0f ? -32768 : v);
                q[i] = dst[i] * (1.0f / 32768.0f);
            }
            __DMB();
            IPC_BEAM->wr++;
            float e = ae_push_hop(q);            /* autoencoder sobre el haz */
            if (ae_cyc_mel > IPC->ae_mel_cyc_max) IPC->ae_mel_cyc_max = ae_cyc_mel;
            if (ae_cyc_nn > IPC->ae_nn_cyc_max) IPC->ae_nn_cyc_max = ae_cyc_nn;
            if (e >= 0) {
                IPC->ae_err = e;
                static float hist[32];
                static uint32_t nh;
                hist[nh++ % 32] = e;
                float sum = 0;
                uint32_t k = nh < 32 ? nh : 32;
                for (uint32_t i = 0; i < k; i++)
                    sum += hist[i];
                IPC->ae_score = sum / (float)k;  /* 32 bits: se lee sin seq */
            }
            IPC->heartbeat++;
        } else if (!audio_ok && HAL_GetTick() - last_hb >= 32u) {
            last_hb = HAL_GetTick();
            IPC->heartbeat++;                   /* vivo aunque no haya audio */
        }
    }
}
