#include "mpu9250.h"
#include "ina3221.h"          /* hi2c1, compartido */
#include <math.h>

#define ADDR            (0x68 << 1)
#define REG_SMPLRT_DIV  0x19
#define REG_CONFIG      0x1A
#define REG_ACCEL_CFG   0x1C
#define REG_ACCEL_CFG2  0x1D
#define REG_FIFO_EN     0x23
#define REG_USER_CTRL   0x6A
#define REG_PWR_MGMT_1  0x6B
#define REG_PWR_MGMT_2  0x6C
#define REG_FIFO_COUNT  0x72
#define REG_FIFO_RW     0x74
#define REG_WHO_AM_I    0x75

#define LSB_PER_G       8192.0f     /* ±4 g */
#define FIFO_SIZE       512
#define WINDOW          1000        /* muestras por ventana: 1 s a 1 kHz */
#define SAMPLE          8           /* bytes por muestra en la FIFO: ax ay az temp */
#define MAX_READ        48          /* muestras por lectura (384 bytes, ~10 ms a 400 kHz) */

static bool found;
static uint32_t overflows, rd_fails, last_err, bad_windows, zeros, resyncs, spikes;
static int32_t tref;        /* temperatura cruda: marca de alineación de la FIFO */
static bool have_tref;
/* dos muestras anteriores, para mpu_despike */
static int32_t prev[2][3];
static int nprev;
/* Sumas de (muestra - media anterior) en double: así la gravedad no se come la precisión */
static double s1[3], s2[3], s3[3], s4[3], shift[3];
static float dmin[3], dmax[3];
static uint32_t n;

static bool wr(uint8_t reg, uint8_t v)
{
    return HAL_I2C_Mem_Write(&hi2c1, ADDR, reg, 1, &v, 1, 10) == HAL_OK;
}

static bool rd(uint8_t reg, uint8_t *b, uint16_t len)
{
    return HAL_I2C_Mem_Read(&hi2c1, ADDR, reg, 1, b, len, 50) == HAL_OK;
}

static bool fifo_reset(void)
{
    have_tref = false;
    nprev = 0;
    return wr(REG_USER_CTRL, 0x04) && wr(REG_USER_CTRL, 0x40);   /* FIFO_RST, luego FIFO_EN */
}

int mpu9250_fail_step;

uint8_t mpu9250_init(void)
{
    uint8_t who = 0;
    static const uint8_t cfg[][2] = {
        {REG_PWR_MGMT_1, 0x01},                    /* reloj del PLL */
        {REG_PWR_MGMT_2, 0x07},                    /* solo acelerómetro */
        {REG_CONFIG, 0x41},                        /* FIFO sin sobrescribir; DLPF 1 (con 0 va a 8 kHz) */
        {REG_SMPLRT_DIV, 0},                       /* 1 kHz */
        {REG_ACCEL_CFG, 0x08},                     /* ±4 g */
        {REG_ACCEL_CFG2, 0x00},                    /* filtro de 460 Hz, 1 kHz */
        {REG_FIFO_EN, 0x88},                       /* acelerómetro + temperatura */
    };

    found = false;
    mpu9250_fail_step = 1;
    if (hi2c1.State != HAL_I2C_STATE_READY)
        return 0;
    mpu9250_fail_step = 2;
    if (!wr(REG_PWR_MGMT_1, 0x80))                 /* reset */
        return 0;
    HAL_Delay(100);
    mpu9250_fail_step = 3;
    if (!rd(REG_WHO_AM_I, &who, 1) || who == 0x00 || who == 0xFF)
        return 0;
    for (unsigned i = 0; i < sizeof cfg / sizeof cfg[0]; i++) {
        mpu9250_fail_step = 4 + i;
        if (!wr(cfg[i][0], cfg[i][1]))
            return 0;
    }
    mpu9250_fail_step = 4 + sizeof cfg / sizeof cfg[0];
    HAL_Delay(10);                                 /* tras cambiar de reloj no contesta un momento */
    if (!fifo_reset())
        return 0;
    mpu9250_fail_step = 0;
    found = true;
    return who;
}

bool mpu9250_poll(mpu_vib_t *out)
{
    uint8_t b[MAX_READ * SAMPLE];

    if (!found)
        return false;
    if (!rd(REG_FIFO_COUNT, b, 2)) {
        rd_fails++;
        last_err = hi2c1.ErrorCode | 0x8000u;
        i2c1_init();
        fifo_reset();
        return false;
    }
    uint16_t count = (uint16_t)(((b[0] & 0x1F) << 8) | b[1]);
    if (count > FIFO_SIZE - SAMPLE) {                   /* llena: se reinicia */
        overflows++;
        fifo_reset();
        return false;
    }
    uint16_t k = count / SAMPLE;
    if (k > MAX_READ)
        k = MAX_READ;
    if (k == 0)
        return false;
    if (!rd(REG_FIFO_RW, b, (uint16_t)(k * SAMPLE))) {   /* a medias: FIFO desfasada */
        rd_fails++;
        last_err = hi2c1.ErrorCode | (uint32_t)k << 16;
        i2c1_init();
        fifo_reset();
        return false;
    }

    for (uint16_t i = 0; i < k; i++) {
        const uint8_t *q = &b[SAMPLE * i];
        int32_t ax_ = (int16_t)(q[0] << 8 | q[1]), ay_ = (int16_t)(q[2] << 8 | q[3]), az_ = (int16_t)(q[4] << 8 | q[5]);
        /* < 0.2 g es imposible (siempre hay gravedad): bytes corruptos */
        const int32_t g02 = (int32_t)(0.2f * LSB_PER_G);
        if (ax_ * ax_ + ay_ * ay_ + az_ * az_ < g02 * g02) {
            zeros++;
            continue;
        }
        /* FIFO corrida por un pulso de reloj de más (ruido): la temperatura deja de
         * cuadrar o la gravedad cae en otro eje. Se reinicia y se tira el resto */
        int32_t t = (int16_t)(q[6] << 8 | q[7]);
        bool shifted = have_tref && (t - tref > 300 || tref - t > 300);   /* ~0.9 °C */
        double g2 = shift[0] * shift[0] + shift[1] * shift[1] + shift[2] * shift[2];
        if (!shifted && g2 > 700.0 * 700.0)   /* proyección sobre la gravedad de la ventana anterior < 0.5 g */
            shifted = (ax_ * shift[0] + ay_ * shift[1] + az_ * shift[2]) * (1000.0 / LSB_PER_G) / sqrt(g2) < 500.0;
        if (shifted) {
            resyncs++;
            fifo_reset();
            break;
        }
        tref = have_tref ? tref + (t - tref) / 8 : t;
        have_tref = true;
        int32_t cur[3] = {ax_, ay_, az_};
        if (nprev < 2) {                            /* todavía sin dos vecinas */
            for (int ax = 0; ax < 3; ax++) {
                prev[0][ax] = prev[1][ax];
                prev[1][ax] = cur[ax];
            }
            nprev++;
            continue;
        }
        int32_t mid[3];
        for (int ax = 0; ax < 3; ax++) {
            mid[ax] = mpu_despike(prev[0][ax], prev[1][ax], cur[ax]);
            spikes += mid[ax] != prev[1][ax];
            prev[0][ax] = mid[ax];
            prev[1][ax] = cur[ax];
        }
        for (int ax = 0; ax < 3; ax++) {
            double d = mid[ax] * (1000.0 / LSB_PER_G) - shift[ax], d2 = d * d;
            s1[ax] += d;
            s2[ax] += d2;
            s3[ax] += d2 * d;
            s4[ax] += d2 * d2;
            if (n == 0 || d < dmin[ax]) dmin[ax] = (float)d;
            if (n == 0 || d > dmax[ax]) dmax[ax] = (float)d;
        }
        n++;
    }
    if (n < WINDOW)
        return false;

    /* RMS de la parte alterna (sin la gravedad) */
    float tot = 0.0f, vmax = -1.0f;
    for (int ax = 0; ax < 3; ax++) {
        double m = s1[ax] / n, e2 = s2[ax] / n, e3 = s3[ax] / n, e4 = s4[ax] / n;
        double var = e2 - m * m;
        double m4 = e4 - 4 * m * e3 + 6 * m * m * e2 - 3 * m * m * m * m;  /* 4.º momento central */
        if (var < 0) var = 0;
        out->mean_mg[ax] = (float)(shift[ax] + m);
        out->rms_axis_mg[ax] = sqrtf((float)var);
        tot += (float)var;
        if (var > vmax) {  /* cresta y curtosis del eje con más vibración */
            vmax = (float)var;
            float pk = fmaxf((float)(dmax[ax] - m), (float)(m - dmin[ax]));
            out->crest = var > 0 ? pk / sqrtf((float)var) : 0.0f;
            out->kurt = var > 0 ? (float)(m4 / (var * var)) : 0.0f;
        }
        shift[ax] += m;
        s1[ax] = s2[ax] = s3[ax] = s4[ax] = 0.0;
    }
    out->rms_mg = sqrtf(tot);
    out->samples = n;
    out->overflows = overflows;
    out->zeros = zeros;
    out->resyncs = resyncs;
    out->spikes = spikes;
    zeros = resyncs = spikes = 0;
    n = 0;
    /* si la media no mide ~1 g, la ventana viene corrupta */
    float g = sqrtf(out->mean_mg[0] * out->mean_mg[0] + out->mean_mg[1] * out->mean_mg[1] +
                    out->mean_mg[2] * out->mean_mg[2]);
    if (g < 700.0f || g > 1300.0f) {
        bad_windows++;
        return false;
    }
    return true;
}

uint32_t mpu9250_last_err(void) { return last_err; }

void mpu9250_stats(uint32_t *ovf, uint32_t *fails, uint32_t *bad, uint32_t *samples)
{
    *ovf = overflows;
    *fails = rd_fails;
    *bad = bad_windows;
    *samples = n;
}
