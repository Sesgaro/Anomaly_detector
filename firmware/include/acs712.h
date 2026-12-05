#ifndef ACS712_H
#define ACS712_H

/* ACS712: corriente del motor, analógico. OUT -> divisor 10k/21.3k -> PA6
 * (ADC1_INP3, pin MISO del conector SPI J35). Alimentado a 5 V; en 0 A da
 * VCC/2 = 2.5 V, que el divisor (x2/3) deja en ~1.67 V. */
#include <stdbool.h>

#define ACS712_MV_PER_A 185.0f          /* ACS712-05B; -20A: 100, -30A: 66 */
#define ACS712_DIV      (21.3f / 31.3f) /* R abajo (medirlas y ajustar) / (R arriba + R abajo) */

/* Arranca el ADC y toma el cero (motor quieto). false si no hay sensor */
bool acs712_init(float *zero_mv);
/* Corriente en mA (>= 0), promedio de 256 conversiones (~0.75 ms). false si se desconectó */
bool acs712_read(float *ma);
/* Cero actual en mV (baja solo si el sensor se corre: la corriente nunca es negativa) */
float acs712_zero(void);

#endif /* ACS712_H */
