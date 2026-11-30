#ifndef AUDIO_H
#define AUDIO_H

/* Captura de los 4 INMP441 (SAI1 A+B, 48 kHz, DMA) y proceso por bloque de 32 ms */
#include "audio_dsp.h"
#include <stdbool.h>
#include <stdint.h>

typedef struct {
    au_result_t dsp;
    bool     silent[4];     /* valor constante todo el bloque */
    bool     interference;  /* > 50 % de los últimos ~2 s fuera del arco */
    uint32_t cycles;        /* ciclos de CPU del bloque */
    uint32_t overruns;      /* bloques perdidos */
} audio_block_t;

/* PLL3, SAI1, DMA, MPU y cachés; arranca la captura */
bool audio_init(void);

/* Procesa el bloque más reciente si hay uno nuevo. */
bool audio_poll(float focus_deg, float aperture_deg, audio_block_t *out);

#endif /* AUDIO_H */
