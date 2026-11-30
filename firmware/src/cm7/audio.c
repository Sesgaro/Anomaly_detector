#include "audio.h"
#include "stm32h7xx_hal.h"
#include "ipc.h"
#include <string.h>

/* Buffers del DMA [mitad][muestra][izq/der], en región no cacheable */
typedef struct {
    uint32_t a[2][AU_BLOCK][2];   /* SD A: mic 1 (izq), mic 2 (der) */
    uint32_t b[2][AU_BLOCK][2];   /* SD B: mic 3 (izq), mic 4 (der) */
} sai_buf_t;

#define SAI_BUF_REGION (64u * 1024u)
static sai_buf_t sai_buf __attribute__((aligned(SAI_BUF_REGION)));

static SAI_HandleTypeDef sai_a, sai_b;
static DMA_HandleTypeDef dma_a, dma_b;
static float hist[4][AU_HIST];

static volatile uint32_t blocks_ready;
static volatile uint8_t  ready_half;
static uint32_t blocks_done, overruns;
static uint32_t scope_div;
static uint64_t outside_hist;              /* 1 bit por bloque: 64 x 32 ms ≈ 2 s */

static void mpu_and_cache_init(void)
{
    MPU_Region_InitTypeDef r = {0};

    _Static_assert(sizeof(sai_buf_t) <= SAI_BUF_REGION, "sai_buf no cabe en la región");
    HAL_MPU_Disable();
    r.Enable = MPU_REGION_ENABLE;
    r.Number = MPU_REGION_NUMBER0;
    r.BaseAddress = (uint32_t)&sai_buf;
    r.Size = MPU_REGION_SIZE_64KB;
    r.SubRegionDisable = 0;
    r.TypeExtField = MPU_TEX_LEVEL1;               /* normal, no cacheable */
    r.AccessPermission = MPU_REGION_FULL_ACCESS;
    r.DisableExec = MPU_INSTRUCTION_ACCESS_DISABLE;
    r.IsShareable = MPU_ACCESS_NOT_SHAREABLE;
    r.IsCacheable = MPU_ACCESS_NOT_CACHEABLE;
    r.IsBufferable = MPU_ACCESS_NOT_BUFFERABLE;
    HAL_MPU_ConfigRegion(&r);

    /* SRAM4 compartida con el M4: sin caché */
    r.Number = MPU_REGION_NUMBER1;
    r.BaseAddress = IPC_BASE;
    r.IsShareable = MPU_ACCESS_SHAREABLE;
    HAL_MPU_ConfigRegion(&r);
    HAL_MPU_Enable(MPU_PRIVILEGED_DEFAULT);

    SCB_EnableICache();
    SCB_EnableDCache();
}

/* SAI1 a 49.152 MHz (PLL3): SCK = 3.072 MHz = 64 x 48 kHz */
static bool sai_clock_init(void)
{
    RCC_PeriphCLKInitTypeDef c = {0};

    c.PeriphClockSelection = RCC_PERIPHCLK_SAI1;
    c.Sai1ClockSelection = RCC_SAI1CLKSOURCE_PLL3;
    c.PLL3.PLL3M = 8;
    c.PLL3.PLL3N = 49;
    c.PLL3.PLL3FRACN = 1245;                       /* 0.152 x 8192 */
    c.PLL3.PLL3P = 8;
    c.PLL3.PLL3Q = 8;
    c.PLL3.PLL3R = 8;
    c.PLL3.PLL3RGE = RCC_PLL3VCIRANGE_3;           /* 8 MHz de entrada */
    c.PLL3.PLL3VCOSEL = RCC_PLL3VCOWIDE;
    return HAL_RCCEx_PeriphCLKConfig(&c) == HAL_OK;
}

static void gpio_init(void)
{
    GPIO_InitTypeDef g = {0};

    __HAL_RCC_GPIOE_CLK_ENABLE();
    g.Pin = GPIO_PIN_4 | GPIO_PIN_5;            /* FS_A, SCK_A */
    g.Mode = GPIO_MODE_AF_PP;
    g.Pull = GPIO_NOPULL;
    /* velocidad media: con flancos rápidos SCK rebota en el cable */
    g.Speed = GPIO_SPEED_FREQ_MEDIUM;
    g.Alternate = GPIO_AF6_SAI1;
    HAL_GPIO_Init(GPIOE, &g);
    /* SD con pull-down: cada INMP441 suelta la línea fuera de su ranura */
    g.Pin = GPIO_PIN_3 | GPIO_PIN_6;
    g.Pull = GPIO_PULLDOWN;
    HAL_GPIO_Init(GPIOE, &g);
}

static bool dma_init(DMA_HandleTypeDef *d, DMA_Stream_TypeDef *stream, uint32_t request)
{
    d->Instance = stream;
    d->Init.Request = request;
    d->Init.Direction = DMA_PERIPH_TO_MEMORY;
    d->Init.PeriphInc = DMA_PINC_DISABLE;
    d->Init.MemInc = DMA_MINC_ENABLE;
    d->Init.PeriphDataAlignment = DMA_PDATAALIGN_WORD;
    d->Init.MemDataAlignment = DMA_MDATAALIGN_WORD;
    d->Init.Mode = DMA_CIRCULAR;
    d->Init.Priority = DMA_PRIORITY_HIGH;
    d->Init.FIFOMode = DMA_FIFOMODE_DISABLE;
    return HAL_DMA_Init(d) == HAL_OK;
}

static bool sai_init(SAI_HandleTypeDef *h, SAI_Block_TypeDef *inst, bool master)
{
    h->Instance = inst;
    h->Init.AudioMode = master ? SAI_MODEMASTER_RX : SAI_MODESLAVE_RX;
    h->Init.Synchro = master ? SAI_ASYNCHRONOUS : SAI_SYNCHRONOUS;
    h->Init.SynchroExt = SAI_SYNCEXT_DISABLE;
    h->Init.OutputDrive = SAI_OUTPUTDRIVE_DISABLE;
    h->Init.NoDivider = SAI_MASTERDIVIDER_DISABLE;     /* NODIV = 1: SCK = ker / MCKDIV */
    h->Init.FIFOThreshold = SAI_FIFOTHRESHOLD_1QF;
    h->Init.AudioFrequency = SAI_AUDIO_FREQUENCY_MCKDIV;
    h->Init.Mckdiv = master ? 16 : 0;
    h->Init.MckOutput = SAI_MCK_OUTPUT_DISABLE;
    h->Init.MckOverSampling = SAI_MCK_OVERSAMPLING_DISABLE;
    h->Init.MonoStereoMode = SAI_STEREOMODE;
    h->Init.CompandingMode = SAI_NOCOMPANDING;
    h->Init.PdmInit.Activation = DISABLE;
    /* I2S, 2 ranuras de 32 bits, 24 bits a la izquierda */
    return HAL_SAI_InitProtocol(h, SAI_I2S_STANDARD, SAI_PROTOCOL_DATASIZE_32BIT, 2) == HAL_OK;
}

bool audio_init(void)
{
    /* a 64 MHz basta 1 estado de espera de flash */
    if (SystemCoreClock <= 64000000u)
        __HAL_FLASH_SET_LATENCY(FLASH_LATENCY_1);
    mpu_and_cache_init();

    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;    /* contador de ciclos */
    DWT->LAR = 0xC5ACCE55;
    DWT->CYCCNT = 0;
    DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;

    au_dsp_init();
    if (!sai_clock_init())
        return false;
    gpio_init();
    __HAL_RCC_SAI1_CLK_ENABLE();
    __HAL_RCC_DMA1_CLK_ENABLE();

    if (!sai_init(&sai_a, SAI1_Block_A, true) || !sai_init(&sai_b, SAI1_Block_B, false))
        return false;
    if (!dma_init(&dma_a, DMA1_Stream0, DMA_REQUEST_SAI1_A) ||
        !dma_init(&dma_b, DMA1_Stream1, DMA_REQUEST_SAI1_B))
        return false;
    __HAL_LINKDMA(&sai_a, hdmarx, dma_a);
    __HAL_LINKDMA(&sai_b, hdmarx, dma_b);
    HAL_NVIC_SetPriority(DMA1_Stream0_IRQn, 2, 0);
    HAL_NVIC_EnableIRQ(DMA1_Stream0_IRQn);
    HAL_NVIC_SetPriority(DMA1_Stream1_IRQn, 2, 0);
    HAL_NVIC_EnableIRQ(DMA1_Stream1_IRQn);

    /* primero el esclavo: así arrancan en la misma trama */
    if (HAL_SAI_Receive_DMA(&sai_b, (uint8_t *)sai_buf.b, 2 * AU_BLOCK * 2) != HAL_OK)
        return false;
    return HAL_SAI_Receive_DMA(&sai_a, (uint8_t *)sai_buf.a, 2 * AU_BLOCK * 2) == HAL_OK;
}

void DMA1_Stream0_IRQHandler(void) { HAL_DMA_IRQHandler(&dma_a); }
void DMA1_Stream1_IRQHandler(void) { HAL_DMA_IRQHandler(&dma_b); }

/* El bloque A marca el ritmo; el B va en la misma trama */
void HAL_SAI_RxHalfCpltCallback(SAI_HandleTypeDef *h)
{
    if (h == &sai_a) {
        ready_half = 0;
        blocks_ready++;
    }
}

void HAL_SAI_RxCpltCallback(SAI_HandleTypeDef *h)
{
    if (h == &sai_a) {
        ready_half = 1;
        blocks_ready++;
    }
}

static void take(const uint32_t (*src)[2], int slot, float *dst, bool *silent)
{
    const float k = 1.0f / 2147483648.0f;
    uint32_t first = src[0][slot] & 0xFFFFFF00u, diff = 0;
    for (int i = 0; i < AU_BLOCK; i++) {
        uint32_t w = src[i][slot] & 0xFFFFFF00u;   /* 24 bits útiles */
        diff |= w ^ first;
        dst[i] = (float)(int32_t)w * k;
    }
    *silent = diff == 0;
}

bool audio_poll(float focus_deg, float aperture_deg, audio_block_t *out)
{
    uint32_t ready = blocks_ready;
    if (ready == blocks_done)
        return false;
    if (ready - blocks_done > 1)
        overruns += ready - blocks_done - 1;
    blocks_done = ready;
    uint8_t half = ready_half;

    uint32_t t0 = DWT->CYCCNT;
    for (int m = 0; m < 4; m++)
        memmove(hist[m], &hist[m][AU_BLOCK], (AU_HIST - AU_BLOCK) * sizeof(float));
    float *dst = &hist[0][AU_HIST - AU_BLOCK];
    take(sai_buf.a[half], 0, dst, &out->silent[0]);
    take(sai_buf.a[half], 1, dst + AU_HIST, &out->silent[1]);
    take(sai_buf.b[half], 0, dst + 2 * AU_HIST, &out->silent[2]);
    take(sai_buf.b[half], 1, dst + 3 * AU_HIST, &out->silent[3]);

    au_dsp_block(hist, focus_deg, aperture_deg, &out->dsp);
    outside_hist = (outside_hist << 1) | out->dsp.outside;
    out->interference = __builtin_popcountll(outside_hist) > 32;

    if (++scope_div >= 4) {                    /* osciloscopio de la PC, cada 128 ms */
        scope_div = 0;
        volatile ipc_scope_t *sc = IPC_SCOPE;
        const int off = AU_BLOCK - IPC_SCOPE_N;
        sc->seq++;
        __DMB();
        for (int i = 0; i < IPC_SCOPE_N; i++) {
            sc->raw[i][0] = sai_buf.a[half][off + i][0];
            sc->raw[i][1] = sai_buf.a[half][off + i][1];
            sc->raw[i][2] = sai_buf.b[half][off + i][0];
            sc->raw[i][3] = sai_buf.b[half][off + i][1];
        }
        sc->block = ready;
        sc->doa_deg = out->dsp.doa_deg;
        sc->conf = out->dsp.conf;
        sc->doa_valid = out->dsp.doa_valid;
        __DMB();
        sc->seq++;
    }
    out->cycles = DWT->CYCCNT - t0;
    out->overruns = overruns;
    return true;
}
