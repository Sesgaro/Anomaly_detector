#ifndef ANOMALY_H
#define ANOMALY_H

/* Isolation Forest sobre 6 variables por ventana de ~1 s (modelo de
 * pc/anomaly/train_if.py en include/if_model.h; sin él an_score() = -1).
 * Cada ventana sale por UDP (AN_PORT). Sin HAL: se prueba en la PC. */
#include <stdint.h>

#define AN_N_FEAT 6
/* Mismo orden que FEATURES en pc/anomaly/record.py */
enum {
    AN_AE,         /* score del autoencoder: media de 32 errores (M7) */
    AN_VIB_RMS,    /* vibración RMS, mg */
    AN_VIB_CREST,  /* pico / RMS */
    AN_VIB_KURT,   /* curtosis */
    AN_I_MEAN,     /* corriente del motor (INA CH1), media, mA */
    AN_I_STD,      /* su desviación estándar, mA */
};
/* bits de an_packet_t.valid */
#define AN_OK_AE   1u
#define AN_OK_VIB  2u
#define AN_OK_I    4u
#define AN_OK_ALL  7u

#define AN_PORT    5006
#define AN_MAGIC   0x46594152u   /* "RAYF" */
#define AN_PERSIST 2             /* ventanas seguidas para subir de nivel */

typedef struct __attribute__((packed)) {
    uint32_t magic;
    uint32_t seq;
    uint32_t t_ms;               /* HAL_GetTick() al cerrar la ventana */
    uint8_t  valid;              /* AN_OK_* */
    uint8_t  level;              /* 0 normal, 1 advertencia, 2 alarma */
    uint8_t  reserved[2];
    float    x[AN_N_FEAT];
    float    score;              /* 0..1; -1 sin modelo o sin datos */
} an_packet_t;                   /* 44 bytes, little-endian */

/* Score del bosque, -1 si no hay modelo */
float an_score(const float x[AN_N_FEAT]);

/* Nivel con persistencia, una vez por ventana */
uint8_t an_level(float score);

/* Máx. diferencia contra sklearn con los vectores de if_model.h; -1 sin modelo */
float an_selftest(void);

#endif /* ANOMALY_H */
