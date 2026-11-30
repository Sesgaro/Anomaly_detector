#pragma GCC optimize("O3")
#include "ae.h"
#include "ae_model.h"
#include "arm_math.h"
#include "stm32h7xx.h"
#include <string.h>

#define MAX_DIM 320
_Static_assert(AE_DIM <= MAX_DIM, "subir MAX_DIM");

uint32_t ae_cyc_mel, ae_cyc_nn;

static arm_rfft_fast_instance_f32 fft;
static float win[AE_N_FFT], buf[AE_N_FFT], spec[AE_N_FFT];
static float frames[AE_FRAMES][AE_N_MELS];
static int head, filled;
static float act[2][MAX_DIM];

void ae_init(void)
{
    arm_rfft_fast_init_f32(&fft, AE_N_FFT);
    for (int i = 0; i < AE_N_FFT; i++)                  /* Hann periódica, como en el notebook */
        win[i] = 0.5f - 0.5f * cosf(2.0f * PI * i / AE_N_FFT);
    head = filled = 0;
}

static void logmel(const float *x, float *out)
{
    arm_mult_f32(x, win, buf, AE_N_FFT);
    arm_rfft_fast_f32(&fft, buf, spec, 0);
    /* spec: [0] = DC, [1] = Nyquist (reales), luego pares re/im */
    buf[0] = spec[0] * spec[0];
    buf[AE_N_FFT / 2] = spec[1] * spec[1];
    arm_cmplx_mag_squared_f32(spec + 2, buf + 1, AE_N_FFT / 2 - 1);
    const float *w = AE_MEL_WEIGHT;
    for (int b = 0; b < AE_N_MELS; b++) {
        const float *p = buf + AE_MEL_START[b];
        float acc = 0;
        for (int j = 0; j < AE_MEL_COUNT[b]; j++)
            acc += w[j] * p[j];
        w += AE_MEL_COUNT[b];
        out[b] = 10.0f * log10f(acc + 1e-10f);
    }
}

static float infer(void)
{
    float *x = act[0];
    for (int f = 0; f < AE_FRAMES; f++) {               /* la trama más vieja primero */
        const float *fr = frames[(head + f) % AE_FRAMES];
        for (int b = 0; b < AE_N_MELS; b++) {
            int i = f * AE_N_MELS + b;
            x[i] = (fr[b] - AE_MEAN[i]) / AE_STD[i];
        }
    }
    float *in = act[0], *out = act[1];
    for (int k = 0; k < AE_N_LAYERS; k++) {
        arm_matrix_instance_f32 m = { AE_LAYER_DIM[k + 1], AE_LAYER_DIM[k], (float *)AE_W[k] };
        arm_mat_vec_mult_f32(&m, in, out);
        arm_add_f32(out, AE_B[k], out, AE_LAYER_DIM[k + 1]);
        if (k < AE_N_LAYERS - 1)
            for (int i = 0; i < AE_LAYER_DIM[k + 1]; i++)
                out[i] = out[i] > 0 ? out[i] : 0;
        float *t = in; in = out; out = t;
    }
    /* in = reconstrucción; la entrada normalizada se recalcula (act[0] se pisó) */
    float err = 0;
    for (int f = 0; f < AE_FRAMES; f++) {
        const float *fr = frames[(head + f) % AE_FRAMES];
        for (int b = 0; b < AE_N_MELS; b++) {
            int i = f * AE_N_MELS + b;
            float d = in[i] - (fr[b] - AE_MEAN[i]) / AE_STD[i];
            err += d * d;
        }
    }
    return err / AE_DIM;
}

float ae_push(const float *frame)
{
    uint32_t t0 = DWT->CYCCNT;
    logmel(frame, frames[head]);
    head = (head + 1) % AE_FRAMES;
    if (filled < AE_FRAMES)
        filled++;
    uint32_t t1 = DWT->CYCCNT;
    ae_cyc_mel = t1 - t0;
    if (filled < AE_FRAMES)
        return -1;
    float e = infer();
    ae_cyc_nn = DWT->CYCCNT - t1;
    return e;
}

float ae_push_hop(const float *hop)
{
    static float w[AE_N_FFT];
    memmove(w, w + AE_HOP, (AE_N_FFT - AE_HOP) * sizeof(float));
    memcpy(w + AE_N_FFT - AE_HOP, hop, AE_HOP * sizeof(float));
    return ae_push(w);
}
