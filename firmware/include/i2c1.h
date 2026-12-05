#ifndef I2C1_H
#define I2C1_H

#include "stm32h7xx_hal.h"
#include <stdbool.h>

/* I2C1 a 400 kHz (PB8 SCL, PB9 SDA): MPU-9250 y expansión J34 */
extern I2C_HandleTypeDef hi2c1;

bool i2c1_init(void);   /* recupera el bus y reinicia el I2C1 */

/* Nivel de SCL (PB8) y SDA (PB9) en reposo; false si alguna está en bajo */
bool i2c1_lines(bool *scl, bool *sda);

#endif /* I2C1_H */
