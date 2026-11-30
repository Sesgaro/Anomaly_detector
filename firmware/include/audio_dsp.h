#ifndef AUDIO_DSP_H
#define AUDIO_DSP_H

/* DSP por bloque de 32 ms, sin HAL (docs/procesamiento_audio.md) */
#include <stdbool.h>
#include <stdint.h>

#define AU_FS        48000      /* Hz */
#define AU_BLOCK     1536       /* muestras por bloque (32 ms) */
#define AU_HIST      2048       /* historia por canal: ventana del DOA */
#define AU_NFFT      2048       /* FFT del DOA (= ventana) */
#define AU_MAXLAG    24         /* retardo máx. (diagonal 14.4 cm = 20.2) */
#define AU_DECIM     3          /* 48 kHz -> 16 kHz */
#define AU_BLOCK16   (AU_BLOCK / AU_DECIM)

/* Umbrales de la compuerta */
#define AU_CONF_MIN      0.30f  /* coherencia mínima de SRP-PHAT */
#define AU_LEVEL_MIN_DB  -70.0f /* dBFS mínimo para fiarse del ángulo */

typedef struct {
    float level_db[4];   /* dBFS por micrófono */
    float beam_db;       /* nivel del haz */
    bool  doa_valid;     /* fuente dominante clara */
    float doa_deg;       /* 0..360 */
    float conf;          /* pico de SRP-PHAT / pares (0..1) */
    bool  outside;       /* fuente fuera del arco */
    float arc_frac;      /* fracción de la energía grave que viene del arco */
    float gate;          /* 0.1 cerrada, 1 abierta */
} au_result_t;

void au_dsp_init(void);

/* hist[m]: AU_HIST muestras (±1), las AU_BLOCK finales son el bloque actual */
void au_dsp_block(float hist[4][AU_HIST], float focus_deg, float aperture_deg, au_result_t *r);

/* Haz del último bloque, con máscara, a 16 kHz (AU_BLOCK16 muestras) */
const float *au_dsp_beam16k(void);

#endif /* AUDIO_DSP_H */
