#ifndef INA3221_H
#define INA3221_H

#include "stm32h7xx_hal.h"
#include <stdbool.h>
#include <stdint.h>

/* Shunt de los módulos INA3221 comunes (R100). Cambiar si el módulo es otro. */
#define INA3221_SHUNT_MOHM 100

bool i2c1_init(void);   /* recupera el bus y reinicia el I2C1 */
/* Inicia el bus y busca el INA (0x40–0x43); 0 si no responde */
uint16_t ina3221_init(uint16_t *manuf_id, uint16_t *die_id);

/* I2C1 a 400 kHz, compartido con el MPU */
extern I2C_HandleTypeDef hi2c1;

/* ch = 0..2 */
bool ina3221_read(int ch, int32_t *bus_mv, int32_t *shunt_uv);
bool ina3221_critical(void);
bool ina3221_warning(void);

/* Nivel de SCL (PB8) y SDA (PB9) en reposo; false si alguna está en bajo */
bool i2c1_lines(bool *scl, bool *sda);

#endif /* INA3221_H */
