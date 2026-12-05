#ifndef IPC_H
#define IPC_H

/* Memoria compartida M7 <-> M4 en SRAM4 (no cacheable en el M7).
 * seq: el M7 lo pone impar, escribe y lo vuelve par; el M4 relee si cambió. */
#include <stdint.h>

#define IPC_BASE  0x38000000u
#define IPC_MAGIC 0x41554449u               /* "AUDI": M7 listo */

typedef struct {
    uint32_t magic;
    uint32_t heartbeat;      /* el M7 lo incrementa cada 32 ms */
    uint32_t seq;

    /* Arranque del M7 */
    uint32_t m7_mhz;
    uint8_t  clk_ok;         /* 400 MHz configurados */
    uint8_t  audio_ok;       /* SAI y DMA en marcha */
    uint8_t  m4_forced;      /* el M7 tuvo que encender al M4 */

    /* Último bloque de audio (32 ms) */
    float    level_db[4];
    float    beam_db;
    float    doa_deg;
    float    conf;
    uint8_t  doa_valid;
    uint8_t  outside;
    uint8_t  interference;
    uint8_t  silent_mask;    /* bit m: micrófono m constante */

    /* Acumulados desde el arranque */
    uint32_t blocks;
    uint32_t outside_blocks;
    uint32_t overruns;
    uint32_t cycles_max;     /* el M4 lo pone en 0 después de leerlo */

    /* Configuración (la escribe el M4) */
    int16_t  focus_ddeg;
    int16_t  aperture_ddeg;

    /* Autoencoder (ae.c) sobre el haz */
    uint32_t ae_mel_cyc_max; /* log-mel de una trama; el M4 los pone en 0 */
    uint32_t ae_nn_cyc_max;  /* red */
    float    ae_err;         /* último error de reconstrucción */
    float    arc_frac;       /* fracción de la energía grave que viene del arco */
    float    gate;           /* 0.1 cerrada, 1 abierta */
    float    ae_score;       /* media de 32 errores; -1 = aún no */
} ipc_t;

#define IPC ((volatile ipc_t *)IPC_BASE)

/* Muestras crudas del SAI para pc/mic_scope, cada 256 ms (mismo seq que ipc_t) */
#define IPC_SCOPE_BASE (IPC_BASE + 0x1000u)
#define IPC_SCOPE_N    1024

typedef struct {
    uint32_t seq;
    uint32_t block;          /* número de bloque de audio */
    float    doa_deg;
    float    conf;
    uint8_t  doa_valid;
    uint8_t  pad[3];
    uint32_t raw[IPC_SCOPE_N][4];
} ipc_scope_t;

#define IPC_SCOPE ((volatile ipc_scope_t *)IPC_SCOPE_BASE)

/* Haz a 16 kHz para la PC: anillo de bloques de 32 ms, el M7 escribe
 * wr % IPC_BEAM_SLOTS y luego incrementa wr; el M4 los manda por UDP. */
#define IPC_BEAM_BASE  (IPC_BASE + 0x6000u)   /* después de IPC_SCOPE (~16 KB) */
#define IPC_BEAM_SLOTS 8
#define IPC_BEAM_N     512                    /* AU_BLOCK16 */

typedef struct {
    uint32_t wr;
    int16_t  s[IPC_BEAM_SLOTS][IPC_BEAM_N];    /* escala ±1 -> ±32767 */
} ipc_beam_t;

#define IPC_BEAM ((volatile ipc_beam_t *)IPC_BEAM_BASE)

#endif /* IPC_H */
