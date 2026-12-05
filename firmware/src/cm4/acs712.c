#include "acs712.h"
#include "stm32h7xx_hal.h"

#define VDDA_MV 3300.0f
#define FULL    65535.0f

static ADC_HandleTypeDef hadc;
static float zero;   /* mV del sensor (antes del divisor) en 0 A */
static float avg;    /* promedio lento de la lectura, para corregir el cero */

static bool sample_mv(float *mv)
{
    if (HAL_ADC_Start(&hadc) != HAL_OK || HAL_ADC_PollForConversion(&hadc, 5) != HAL_OK)
        return false;
    float pin = HAL_ADC_GetValue(&hadc) * (VDDA_MV / FULL);
    *mv = pin / ACS712_DIV;
    return pin > 100.0f && pin < VDDA_MV - 100.0f;   /* en un riel: pin al aire o en corto */
}

bool acs712_init(float *zero_mv)
{
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_ADC12_CLK_ENABLE();
    GPIO_InitTypeDef g = {.Pin = GPIO_PIN_6, .Mode = GPIO_MODE_ANALOG, .Pull = GPIO_NOPULL};
    HAL_GPIO_Init(GPIOA, &g);

    if (hadc.State != HAL_ADC_STATE_RESET)
        HAL_ADC_DeInit(&hadc);
    hadc.Instance = ADC1;
    hadc.Init.ClockPrescaler = ADC_CLOCK_SYNC_PCLK_DIV4;   /* reloj del bus: no toca el RCC que configuró el M7 */
    hadc.Init.Resolution = ADC_RESOLUTION_16B;
    hadc.Init.ScanConvMode = ADC_SCAN_DISABLE;
    hadc.Init.EOCSelection = ADC_EOC_SINGLE_CONV;
    hadc.Init.ContinuousConvMode = DISABLE;
    hadc.Init.NbrOfConversion = 1;
    hadc.Init.ExternalTrigConv = ADC_SOFTWARE_START;
    hadc.Init.ConversionDataManagement = ADC_CONVERSIONDATA_DR;
    hadc.Init.Overrun = ADC_OVR_DATA_OVERWRITTEN;
    hadc.Init.OversamplingMode = ENABLE;                    /* 256 muestras por lectura: baja el ruido del sensor */
    hadc.Init.Oversampling.Ratio = 256;
    hadc.Init.Oversampling.RightBitShift = ADC_RIGHTBITSHIFT_8;
    hadc.Init.Oversampling.TriggeredMode = ADC_TRIGGEREDMODE_SINGLE_TRIGGER;
    hadc.Init.Oversampling.OversamplingStopReset = ADC_REGOVERSAMPLING_CONTINUED_MODE;
    if (HAL_ADC_Init(&hadc) != HAL_OK ||
        HAL_ADCEx_Calibration_Start(&hadc, ADC_CALIB_OFFSET_LINEARITY, ADC_SINGLE_ENDED) != HAL_OK)
        return false;
    ADC_ChannelConfTypeDef c = {0};
    c.Channel = ADC_CHANNEL_3;                              /* PA6 */
    c.Rank = ADC_REGULAR_RANK_1;
    c.SamplingTime = ADC_SAMPLETIME_64CYCLES_5;
    c.SingleDiff = ADC_SINGLE_ENDED;
    c.OffsetNumber = ADC_OFFSET_NONE;
    if (HAL_ADC_ConfigChannel(&hadc, &c) != HAL_OK)
        return false;

    float sum = 0, mv;
    for (int i = 0; i < 64; i++) {
        if (!sample_mv(&mv)) {
            *zero_mv = mv;   /* para el log: pin en un riel */
            return false;
        }
        sum += mv;
    }
    zero = sum / 64.0f;
    avg = 0;
    *zero_mv = zero;
    return zero > 2000.0f && zero < 3000.0f;               /* VCC/2 con 4-6 V: si no, no es el ACS712 */
}

bool acs712_read(float *ma)
{
    float mv;
    if (!sample_mv(&mv))
        return false;
    /* La corriente del motor nunca es negativa: si el promedio (~1 s, para no seguir el ruido)
     * baja del cero, el cero se corrió (el sensor se calienta tras encender, ~4 mV) y se baja. */
    avg = avg ? avg + (mv - avg) * 0.01f : mv;
    if (avg < zero)
        zero = avg;
    float i = (mv - zero) * (1000.0f / ACS712_MV_PER_A);
    *ma = i > 0 ? i : 0;
    return true;
}

float acs712_zero(void) { return zero; }
