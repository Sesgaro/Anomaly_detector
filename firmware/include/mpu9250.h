#ifndef MPU9250_H
#define MPU9250_H

#include <stdbool.h>
#include <stdint.h>

#define MPU_SPIKE_LSB 2048   /* 250 mg a ±4 g */
static inline int32_t mpu_despike(int32_t a, int32_t b, int32_t c)
{
    int32_t ab = b - a, cb = b - c, ac = a - c;
    if (ab < 0) ab = -ab;
    if (cb < 0) cb = -cb;
    if (ac < 0) ac = -ac;
    return (ab > MPU_SPIKE_LSB && cb > MPU_SPIKE_LSB && ac < MPU_SPIKE_LSB / 2) ? (a + c) / 2 : b;
}

typedef struct {
    float    rms_mg;          /* RMS alterno, 3 ejes */
    float    rms_axis_mg[3];
    float    mean_mg[3];      /* la gravedad */
    float    crest;           /* pico / RMS del eje que más vibra */
    float    kurt;            /* curtosis de ese eje */
    uint32_t samples;
    uint32_t overflows;       /* FIFO llena */
    uint32_t zeros;           /* muestras < 0.2 g tiradas */
    uint32_t resyncs;         /* FIFO desfasada y reiniciada */
    uint32_t spikes;          /* picos corregidos */
} mpu_vib_t;

/* WHO_AM_I (0x71 MPU-9250, 0x70 MPU-6500) o 0 */
uint8_t mpu9250_init(void);
void mpu9250_stats(uint32_t *ovf, uint32_t *fails, uint32_t *bad, uint32_t *samples);   /* para el log */
uint32_t mpu9250_last_err(void);   /* error I2C | muestras << 16 */
extern int mpu9250_fail_step;   /* 1 bus, 2 reset, 3 WHO_AM_I, 4-10 config, 11 FIFO */

bool mpu9250_poll(mpu_vib_t *out);

#endif /* MPU9250_H */
