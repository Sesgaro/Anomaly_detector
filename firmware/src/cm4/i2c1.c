#include "i2c1.h"

I2C_HandleTypeDef hi2c1;                    /* MPU-9250 y expansión J34 */

static void wait_us(void)
{
    for (volatile int i = 0; i < 300; i++) {}       /* ~5 us a 200 MHz */
}

/* Un esclavo cortado a media lectura sostiene SDA: 9 pulsos de SCL y STOP */
static void bus_recover(void)
{
    GPIO_InitTypeDef g = {0};
    g.Pin = GPIO_PIN_8 | GPIO_PIN_9;
    g.Mode = GPIO_MODE_OUTPUT_OD;
    g.Pull = GPIO_PULLUP;
    g.Speed = GPIO_SPEED_FREQ_LOW;
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_8 | GPIO_PIN_9, GPIO_PIN_SET);
    HAL_GPIO_Init(GPIOB, &g);
    wait_us();
    for (int i = 0; i < 9 && HAL_GPIO_ReadPin(GPIOB, GPIO_PIN_9) == GPIO_PIN_RESET; i++) {
        HAL_GPIO_WritePin(GPIOB, GPIO_PIN_8, GPIO_PIN_RESET);
        wait_us();
        HAL_GPIO_WritePin(GPIOB, GPIO_PIN_8, GPIO_PIN_SET);
        wait_us();
    }
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_9, GPIO_PIN_RESET);    /* STOP */
    wait_us();
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_9, GPIO_PIN_SET);
    wait_us();
}

bool i2c1_lines(bool *scl, bool *sda)
{
    *scl = HAL_GPIO_ReadPin(GPIOB, GPIO_PIN_8) == GPIO_PIN_SET;
    *sda = HAL_GPIO_ReadPin(GPIOB, GPIO_PIN_9) == GPIO_PIN_SET;
    return *scl && *sda;
}

/* Recupera el bus y reinicia el I2C1 (también tras cada fallo del MPU) */
bool i2c1_init(void)
{
    GPIO_InitTypeDef g = {0};

    __HAL_RCC_GPIOB_CLK_ENABLE();
    __HAL_RCC_I2C1_CLK_ENABLE();

    if (hi2c1.State != HAL_I2C_STATE_RESET)
        HAL_I2C_DeInit(&hi2c1);
    bus_recover();

    g.Pin = GPIO_PIN_8 | GPIO_PIN_9;           /* PB8 SCL, PB9 SDA (CN12-3, CN12-5) */
    g.Mode = GPIO_MODE_AF_OD;
    g.Pull = GPIO_PULLUP;
    g.Speed = GPIO_SPEED_FREQ_LOW;
    g.Alternate = GPIO_AF4_I2C1;
    HAL_GPIO_Init(GPIOB, &g);

    hi2c1.Instance = I2C1;
    /* 400 kHz con HSI de 64 MHz (100 kHz: 0x10707DBC) */
    hi2c1.Init.Timing = 0x10321A2C;
    hi2c1.Init.AddressingMode = I2C_ADDRESSINGMODE_7BIT;
    hi2c1.Init.DualAddressMode = I2C_DUALADDRESS_DISABLE;
    hi2c1.Init.GeneralCallMode = I2C_GENERALCALL_DISABLE;
    hi2c1.Init.NoStretchMode = I2C_NOSTRETCH_DISABLE;
    if (HAL_I2C_Init(&hi2c1) != HAL_OK)
        return false;
    /* filtro digital (~230 ns): el reloj de los micrófonos se acopla al bus */
    return HAL_I2CEx_ConfigDigitalFilter(&hi2c1, 15) == HAL_OK;
}
