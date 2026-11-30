/* el resto compila con -Os; el DSP necesita velocidad */
#pragma GCC optimize("O3")
#include "audio_dsp.h"
#include "arm_math.h"
#include <math.h>
#include <string.h>
#if __has_include("mic_calib.h") && !defined(NO_MIC_CAL)
#include "mic_calib.h"   /* de pc/calib/calibrar_mics.py */
#endif

#define C_SOUND   343.0f
#define BAND_LO   200.0f
#define BAND_HI   2500.0f
#define NB_MAX    100
#define FIR_TAPS  159
#define FIR_FC    7000.0f
#define NLAGS     (2 * AU_MAXLAG + 1)

/* Posiciones de la PCB: cuadrado de 102.1 mm; 1 adelante-izq, 3 atrás-izq */
#define MIC_A 0.05105f
static const float mic_x[4] = { -MIC_A, MIC_A, -MIC_A,  MIC_A };
static const float mic_y[4] = {  MIC_A, MIC_A, -MIC_A, -MIC_A };
static const uint8_t pairs[6][2] = { {0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3} };

static arm_rfft_fast_instance_f32 fft;
static float win[AU_HIST];
static float fbuf[AU_NFFT], fout[AU_NFFT];
static int   b0, nb;                    /* primer bin y número de bins de la banda */
static float spec[4][2 * NB_MAX];
static float gcc[6][NLAGS];
/* cos/sen por bin y retardo: el GCC solo se evalúa en ±AU_MAXLAG, sin IFFT */
static float lag_cos[NB_MAX][AU_MAXLAG + 1], lag_sin[NB_MAX][AU_MAXLAG + 1];
static float lag_tab[360][6];

static arm_fir_decimate_instance_f32 dec;
static float fir_c[FIR_TAPS];
static float fir_state[FIR_TAPS + AU_BLOCK - 1];
static float beam16[AU_BLOCK16];
static int   bf_delay[4];

/* Máscara por dirección (procesamiento_audio.md §3.7): STFT 1024/512 con raíz de
 * Hann. De MK_LO a MK_SPLIT cada bin prueba MK_NDIR direcciones con los 6 pares
 * (SRP-PHAT por bin, resiste el aliasing espacial); fuera manda la compuerta. */
#define MK_N     1024
#define MK_HOP   512
#define MK_LO    140.0f       /* Hz: debajo la fase es ruido */
#define MK_SPLIT 4000.0f      /* Hz: arriba decide la compuerta (por bin fallaba) */
#define MK_NDIR  36           /* direcciones de prueba, cada 10° */
#define MK_NBMAX 132          /* bins hasta 6 kHz */
#define MK_FLOOR 0.1f         /* -20 dB fuera del arco */
static arm_rfft_fast_instance_f32 mfft;
static float mwin[MK_N];
static float beam_hist[MK_HOP + AU_BLOCK];  /* 512 del bloque anterior + el actual */
static float beam_out[AU_BLOCK], ola[MK_HOP];
static float mX[5][MK_N], mtmp[MK_N];
static float msm[MK_N / 2 + 1];             /* máscara suavizada en el tiempo */
static float gate = 1.0f;
static int   mk_lo, mk_hi;
static uint32_t mk_inc[6][MK_NDIR];         /* fase esperada por bin (2^32 = vuelta) */
static float lut_c[1024], lut_s[1024];
static float mkG[MK_NBMAX][12];             /* Gij normalizado por bin y par */
static float bf_focus = -1.0f;

static float rms_db(const float *x, int n)
{
    float mean, var;
    arm_mean_f32(x, (uint32_t)n, &mean);
    var = 0.0f;
    for (int i = 0; i < n; i++)
        var += (x[i] - mean) * (x[i] - mean);
    return 10.0f * log10f(var / (float)n + 1e-20f);
}

void au_dsp_init(void)
{
    arm_rfft_fast_init_f32(&fft, AU_NFFT);
    for (int i = 0; i < AU_HIST; i++)
        win[i] = 0.5f - 0.5f * cosf(2.0f * PI * (float)i / AU_HIST);

    b0 = (int)ceilf(BAND_LO * AU_NFFT / AU_FS);
    nb = (int)floorf(BAND_HI * AU_NFFT / AU_FS) - b0 + 1;

    for (int a = 0; a < 360; a++) {
        float ux = -cosf(a * PI / 180.0f), uy = sinf(a * PI / 180.0f);
        for (int p = 0; p < 6; p++) {
            float dx = mic_x[pairs[p][0]] - mic_x[pairs[p][1]];
            float dy = mic_y[pairs[p][0]] - mic_y[pairs[p][1]];
            lag_tab[a][p] = -(ux * dx + uy * dy) * AU_FS / C_SOUND;
        }
    }

    for (int k = 0; k < nb; k++)
        for (int l = 0; l <= AU_MAXLAG; l++) {
            float w = 2.0f * PI * (float)((b0 + k) * l) / AU_NFFT;
            lag_cos[k][l] = cosf(w);
            lag_sin[k][l] = sinf(w);
        }

    /* FIR antialias (sinc con ventana de Hamming), ganancia 1 en continua */
    float sum = 0.0f;
    for (int i = 0; i < FIR_TAPS; i++) {
        float t = i - (FIR_TAPS - 1) / 2.0f;
        float wc = 2.0f * FIR_FC / AU_FS;
        float h = (t == 0.0f) ? wc : sinf(PI * wc * t) / (PI * t);
        fir_c[i] = h * (0.54f - 0.46f * cosf(2.0f * PI * i / (FIR_TAPS - 1)));
        sum += fir_c[i];
    }
    for (int i = 0; i < FIR_TAPS; i++)
        fir_c[i] /= sum;
    arm_fir_decimate_init_f32(&dec, FIR_TAPS, AU_DECIM, fir_c, fir_state, AU_BLOCK);

    arm_rfft_fast_init_f32(&mfft, MK_N);
    for (int i = 0; i < MK_N; i++)
        mwin[i] = sqrtf(0.5f - 0.5f * cosf(2.0f * PI * (float)i / MK_N));
    for (int k = 0; k <= MK_N / 2; k++)
        msm[k] = 1.0f;
    mk_lo = (int)ceilf(MK_LO * MK_N / AU_FS);
    mk_hi = (int)floorf(MK_SPLIT * MK_N / AU_FS);
    for (int i = 0; i < 1024; i++) {
        lut_c[i] = cosf(2.0f * PI * i / 1024.0f);
        lut_s[i] = sinf(2.0f * PI * i / 1024.0f);
    }
    for (int a = 0; a < MK_NDIR; a++) {
        double t = a * (360.0 / MK_NDIR) * 3.14159265358979 / 180.0, ux = -cos(t), uy = sin(t);
        for (int p = 0; p < 6; p++) {
            int i = pairs[p][0], j = pairs[p][1];
            /* fase(Xi Xj*) = w (adv_i - adv_j); en muestras: d = (pi - pj).u / c * fs */
            double d = ((mic_x[i] - mic_x[j]) * ux + (mic_y[i] - mic_y[j]) * uy) / C_SOUND * AU_FS;
            mk_inc[p][a] = (uint32_t)(int64_t)llround(d / MK_N * 4294967296.0);
        }
    }
}

static float ang_dist(float a, float b)
{
    float d = fabsf(a - b);
    return d > 180.0f ? 360.0f - d : d;
}

static void mask_block(float hist[4][AU_HIST], float focus, float aperture, int block_in, au_result_t *r)
{
    float frac_sum = 0.0f;
    uint8_t in_dir[MK_NDIR];
    int a_near = (int)lroundf(focus / (360.0f / MK_NDIR)) % MK_NDIR;
    for (int a = 0; a < MK_NDIR; a++)   /* al menos la dirección más cercana al enfoque */
        in_dir[a] = a == a_near || ang_dist(a * (360.0f / MK_NDIR), focus) <= aperture / 2.0f;
    for (int h = 0; h < AU_BLOCK / MK_HOP; h++) {
        int off = h * MK_HOP;
        for (int m = 0; m < 5; m++) {
            const float *src = m < 4 ? &hist[m][off] : &beam_hist[off];
            arm_mult_f32(src, mwin, mtmp, MK_N);
            arm_rfft_fast_f32(&mfft, mtmp, mX[m], 0);
        }
        /* SRP-PHAT por bin: P(a) = suma de Re(Gij e^{-j fase esperada}) */
        float *B = mX[4], e_in = 0.0f, e_tot = 0.0f;
        for (int k = mk_lo; k <= mk_hi; k++) {
            float *G = mkG[k - mk_lo];
            for (int p = 0; p < 6; p++) {
                const float *xi = &mX[pairs[p][0]][2 * k], *xj = &mX[pairs[p][1]][2 * k];
                float gr = xi[0] * xj[0] + xi[1] * xj[1], gi = xi[1] * xj[0] - xi[0] * xj[1];
                float n = 1.0f / (sqrtf(gr * gr + gi * gi) + 1e-20f);   /* PHAT: solo la fase */
                gr *= n;
                gi *= n;
#ifdef MIC_CAL_K0
                if (k >= MIC_CAL_K0 && k <= MIC_CAL_K1) {       /* calibración: gira por e^{-jc} */
                    float cc = MIC_CAL[k - MIC_CAL_K0][2 * p], cs = MIC_CAL[k - MIC_CAL_K0][2 * p + 1];
                    float r = gr * cc + gi * cs;
                    gi = gi * cc - gr * cs;
                    gr = r;
                }
#endif
                G[2 * p] = gr;
                G[2 * p + 1] = gi;
            }
            float bi = -1e9f, bo = -1e9f;
            for (int a = 0; a < MK_NDIR; a++) {
                float P = 0.0f;
                for (int p = 0; p < 6; p++) {
                    uint32_t ph = (mk_inc[p][a] * (uint32_t)k) >> 22;
                    P += G[2 * p] * lut_c[ph] + G[2 * p + 1] * lut_s[ph];
                }
                if (in_dir[a]) { if (P > bi) bi = P; }
                else if (P > bo) bo = P;
            }
            float e = B[2 * k] * B[2 * k] + B[2 * k + 1] * B[2 * k + 1];
            int in = bi > bo;                        /* gana una dirección del arco */
            e_tot += e;
            if (in)
                e_in += e;
            msm[k] = 0.5f * msm[k] + 0.5f * (in ? 1.0f : MK_FLOOR);
        }
        float e_all = 0.0f;
        for (int k = 1; k < MK_N / 2; k++)
            e_all += B[2 * k] * B[2 * k] + B[2 * k + 1] * B[2 * k + 1];
        float frac = e_tot > 0.0f ? e_in / e_tot : 0.0f;
        frac_sum += frac;
        /* Compuerta: abre si la fuente está en el arco o si casi todo lo grave viene
         * de ahí (solo si pesa); abre rápido y cierra despacio */
        int low_ok = e_tot >= 0.1f * e_all;
        float target = (block_in || (low_ok && frac >= 0.5f)) ? 1.0f : MK_FLOOR;
        gate = target > gate ? 0.5f * gate + 0.5f * target : 0.8f * gate + 0.2f * target;

        B[0] *= gate;                                       /* continua */
        B[1] *= gate;                                       /* Nyquist (formato de CMSIS) */
        for (int k = 1; k < MK_N / 2; k++) {
            float g = (k >= mk_lo && k <= mk_hi) ? msm[k] : gate;
            B[2 * k] *= g;
            B[2 * k + 1] *= g;
        }
        arm_rfft_fast_f32(&mfft, B, mtmp, 1);
        for (int i = 0; i < MK_HOP; i++) {
            beam_out[off + i] = ola[i] + mtmp[i] * mwin[i];
            ola[i] = mtmp[MK_HOP + i] * mwin[MK_HOP + i];
        }
    }
    r->arc_frac = frac_sum / (AU_BLOCK / MK_HOP);
    r->gate = gate;
}

static void doa(float hist[4][AU_HIST], au_result_t *r)
{
    for (int m = 0; m < 4; m++) {
        arm_mult_f32(hist[m], win, fbuf, AU_HIST);
        arm_rfft_fast_f32(&fft, fbuf, fout, 0);
        memcpy(spec[m], &fout[2 * b0], 2 * nb * sizeof(float));
    }

    for (int p = 0; p < 6; p++) {
        const float *A = spec[pairs[p][0]], *B = spec[pairs[p][1]];
        float pos[AU_MAXLAG + 1] = {0}, neg[AU_MAXLAG + 1] = {0};
        for (int k = 0; k < nb; k++) {
            float re = A[2 * k] * B[2 * k] + A[2 * k + 1] * B[2 * k + 1];
            float im = A[2 * k + 1] * B[2 * k] - A[2 * k] * B[2 * k + 1];
            float mag = sqrtf(re * re + im * im);
            if (mag < 1e-20f)
                continue;
            re /= mag;                          /* PHAT: solo la fase */
            im /= mag;
            /* Re(Z e^{+jw}) para retardo +l y Re(Z e^{-jw}) para -l */
            for (int l = 0; l <= AU_MAXLAG; l++) {
                float c = re * lag_cos[k][l], s = im * lag_sin[k][l];
                pos[l] += c - s;
                neg[l] += c + s;
            }
        }
        /* Normalizado: 1 = las dos señales coinciden en todo la banda */
        for (int l = 0; l <= AU_MAXLAG; l++) {
            gcc[p][AU_MAXLAG + l] = pos[l] / nb;
            gcc[p][AU_MAXLAG - l] = neg[l] / nb;
        }
    }

    /* SRP: suma de cada par en el retardo esperado de cada ángulo */
    float best = -1e9f, P[360];
    int ib = 0;
    for (int a = 0; a < 360; a++) {
        float s = 0.0f;
        for (int p = 0; p < 6; p++) {
            float x = lag_tab[a][p] + AU_MAXLAG;
            int i0 = (int)floorf(x);
            if (i0 >= 0 && i0 < NLAGS - 1) {
                float f = x - i0;
                s += gcc[p][i0] * (1.0f - f) + gcc[p][i0 + 1] * f;
            }
        }
        P[a] = s;
        if (s > best) { best = s; ib = a; }
    }

    /* Interpolación parabólica alrededor del pico */
    float pa = P[(ib + 359) % 360], pb = P[(ib + 1) % 360], delta = 0.0f;
    float den = pa - 2.0f * best + pb;
    if (den < 0.0f)
        delta = 0.5f * (pa - pb) / den;
    r->doa_deg = fmodf(ib + delta + 360.0f, 360.0f);
    r->conf = best / 6;
}

static void beamform(float hist[4][AU_HIST], float focus_deg)
{
    if (focus_deg != bf_focus) {
        float ux = -cosf(focus_deg * PI / 180.0f), uy = sinf(focus_deg * PI / 180.0f);
        float adv[4], mn = 1e9f;
        for (int m = 0; m < 4; m++) {
            adv[m] = (mic_x[m] * ux + mic_y[m] * uy) / C_SOUND;
            if (adv[m] < mn) mn = adv[m];
        }
        for (int m = 0; m < 4; m++)
            bf_delay[m] = (int)lroundf((adv[m] - mn) * AU_FS);
        bf_focus = focus_deg;
    }
    const int start = AU_HIST - AU_BLOCK;
    memcpy(beam_hist, &beam_hist[AU_BLOCK], MK_HOP * sizeof(float));   /* cola del bloque anterior */
    for (int i = 0; i < AU_BLOCK; i++) {
        float s = 0.0f;
        for (int m = 0; m < 4; m++)
            s += hist[m][start + i - bf_delay[m]];
        beam_hist[MK_HOP + i] = 0.25f * s;
    }
}

void au_dsp_block(float hist[4][AU_HIST], float focus_deg, float aperture_deg, au_result_t *r)
{
    float level = 0.0f;

    for (int m = 0; m < 4; m++) {
        r->level_db[m] = rms_db(&hist[m][AU_HIST - AU_BLOCK], AU_BLOCK);
        level += r->level_db[m] / 4;
    }

    doa(hist, r);
    r->doa_valid = r->conf >= AU_CONF_MIN && level >= AU_LEVEL_MIN_DB;

    float diff = fabsf(r->doa_deg - focus_deg);
    if (diff > 180.0f)
        diff = 360.0f - diff;
    r->outside = r->doa_valid && diff > aperture_deg / 2.0f;

    beamform(hist, focus_deg);
    mask_block(hist, focus_deg, aperture_deg, r->doa_valid && !r->outside, r);
    arm_fir_decimate_f32(&dec, beam_out, beam16, AU_BLOCK);
    r->beam_db = rms_db(beam16, AU_BLOCK16);
}

const float *au_dsp_beam16k(void)
{
    return beam16;
}
