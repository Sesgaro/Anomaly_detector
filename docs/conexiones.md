# Conexiones de la PCB a la NUCLEO-H745ZI-Q

La PCB se conecta por los conectores **ST morpho CN11 y CN12**. Pines y
funciones verificados contra el UM2408 (tabla 19, asignación del morpho), que
está en esta carpeta.

## Asignación de pines

| Pin MCU | Función | Red | Conector | Uso |
|---|---|---|---|---|
| PE5 | SAI1_SCK_A (AF6) | I2S_SCK | CN11-50 | SCK de los 4 micrófonos |
| PE4 | SAI1_FS_A (AF6) | I2S_WS | CN11-48 | WS de los 4 micrófonos |
| PE6 | SAI1_SD_A (AF6) | I2S_SD_A | CN11-62 | Datos mic 1 y mic 2 |
| PE3 | SAI1_SD_B (AF6) | I2S_SD_B | CN11-47 | Datos mic 3 y mic 4 |
| PD5 | USART2_TX (AF7) | UART2_TX | CN11-41 | Hacia RX2 de la TFT35 |
| PD6 | USART2_RX (AF7) | UART2_RX | CN11-43 | Desde TX2 de la TFT35 |
| PD4 | GPIO | TFT_RST | CN11-39 | Reset de la pantalla (opcional, el firmware no lo usa aún) |
| PB8 | I2C1_SCL (AF4) | I2C_SCL | CN12-3 | INA3221, MPU-9250, expansión (J34) |
| PB9 | I2C1_SDA (AF4) | I2C_SDA | CN12-5 | INA3221, MPU-9250, expansión (J34) |
| PF9 | GPIO / EXTI9 | INA_CRIT | CN11-56 | Alerta crítica del INA3221 |
| PF8 | GPIO / EXTI8 | INA_WARN | CN11-54 | Alerta de advertencia del INA3221 |
| PF14 | GPIO / EXTI14 | ACC_INT | CN12-50 | Interrupción del MPU-9250 |
| PA5 | SPI1_SCK (AF5) | SPI_SCK | CN12-11 | Expansión SPI (J35) |
| PA6 | SPI1_MISO (AF5) | SPI_MISO | CN12-13 | Expansión SPI (J35) |
| PD7 | SPI1_MOSI (AF5) | SPI_MOSI | CN11-45 | Expansión SPI (J35) |
| PD14 | GPIO | SPI_CS | CN12-46 | Chip select de la expansión |
| PD1 | UART4_TX (AF8) | UART4_TX | CN11-55 | Expansión UART (J36) |
| PD0 | UART4_RX (AF8) | UART4_RX | CN11-57 | Expansión UART (J36) |
| PE9 | TIM1_CH1 (AF1) | BUZZER_PWM | CN12-52 | Buzzer (J37) |
| E5V | Alimentación | 5V_SYS | CN11-6 | Entrada de 5 V de la Nucleo (vía INA CH2) |
| 3V3 | Alimentación | 3V3_NUC | CN11-16 | Salida de 3.3 V de la Nucleo hacia la barra de 3.3 V (vía INA CH3) |
| GND | — | GND | CN11-8/19/20/22, CN12-54/63 | Plano de tierra |

Revisado:

- Ningún pin choca con Ethernet (PA1, PA2, PA7, PB13, PC1, PC4, PC5, PG11,
  PG13), los LEDs (PB0, PE1, PB14) ni el botón USER (PC13).
- Las interrupciones usan líneas EXTI distintas (8, 9 y 14) y ninguna es la
  13 del botón.
- En el I2C1 el INA3221 (0x40) y el MPU-9250 (0x68; magnetómetro AK8963 en
  0x0C) no comparten dirección.

## Micrófonos INMP441 (SAI1)

Los cuatro comparten SCK y WS. Cada línea de datos lleva dos micrófonos: uno
en el canal izquierdo (`L/R` a GND) y otro en el derecho (`L/R` a 3V3). El
bloque B del SAI1 trabaja **síncrono** con el A: usa su mismo SCK/WS por
dentro, así que los cuatro se muestrean con el mismo reloj (necesario para el
DOA).

| Micrófono | Línea de datos | `L/R` | Canal | Posición en la PCB (cuadrado de 102 mm entre centros) |
|---|---|---|---|---|
| Mic 1 (M1) | SD A (PE6) | GND | izquierdo, slot 0 | adelante izquierda |
| Mic 2 (M2) | SD A (PE6) | 3V3 | derecho, slot 1 | adelante derecha |
| Mic 3 (M3) | SD B (PE3) | GND | izquierdo, slot 0 | atrás izquierda (debajo de mic 1) |
| Mic 4 (M4) | SD B (PE3) | 3V3 | derecho, slot 1 | atrás derecha |

- Formato: 48 kHz, ranuras de 32 bits → SCK = 64 × 48 kHz = 3.072 MHz (reloj
  del SAI desde PLL3 a 49.152 MHz).
- Una resistencia de 100 kΩ de cada línea SD a GND: cada micrófono deja la
  línea en alta impedancia fuera de su ranura.
- No hace falta MCLK: el INMP441 no lo usa.

## INA3221 (I2C1, dirección 0x40)

| Canal | Mide | Índice en el firmware |
|---|---|---|
| CH1 | Línea de 12 V del **motor** (IN+ del lado de la fuente, IN− del lado del motor, conexión Kelvin) | `DL_MOTOR_CH = 0` |
| CH2 | Entrada de 5 V de la Nucleo (5V_EXT) | 1 |
| CH3 | Barra de 3.3 V (salida 3V3 de la Nucleo) | 2 |

- Alertas open-drain, activas en bajo: CRITICAL en PF9 y WARNING en PF8, con
  pull-up de 10 kΩ a 3V3.
- Shunts de 0.1 Ω (`INA3221_SHUNT_MOHM`): máximo 1.6 A por canal (163.8 mV).

## MPU-9250/6500 (I2C1, dirección 0x68)

- Comparte el bus con el INA3221; `INT` (data ready) en PF14 (el firmware aún
  no lo usa: vacía la FIFO del sensor cada 30 ms).
- Firmware (`firmware/src/cm4/mpu9250.c`): solo acelerómetro, ±4 g, 1 kHz,
  filtro interno de 460 Hz; cada segundo calcula el RMS de la parte alterna
  (sin la gravedad), que es la vibración que va a la pantalla.
- El I2C1 corre a **400 kHz**: pide pull-ups de ~4.7 kΩ en SCL y SDA (o las de
  10 kΩ de dos módulos en paralelo). Con 10 kΩ solas el flanco de subida puede
  quedar lento; si el bus falla, volver a 100 kHz en `ina3221.c`.
- A 400 kHz alcanza ~1 kHz leyendo muestra por muestra; para 2–4 kHz hay que
  leer la FIFO en ráfagas. Si hiciera falta más, el SPI1 de expansión
  (PA5/PA6/PD7/PD14) admite hasta 20 MHz.

## Ethernet (RJ45 de la Nucleo)

- PHY LAN8742 de la placa por RMII (pines de la tabla de abajo, no usarlos
  para otra cosa). Firmware en `firmware/src/cm4/eth.c`.
- IP fija **192.168.77.2/24**, MAC 02:80:E1:52:4D:01. Cable directo a la PC;
  la PC necesita una IP en la misma red (por ejemplo 192.168.77.1/24).
- Cada estado de la pantalla (~10 Hz) sale por UDP al puerto 5005 de la
  difusión, con la trama STATUS de `common/display_link.h`. Responde ping.
  En la PC: `python3 pc/eth_monitor/eth_monitor.py`.

## Alimentación por 5V_EXT (E5V)

Según el UM2408 (secciones 7.4.3 y 7.4.6):

- Jumper **JP2 en los pines 5–6 (EXT)**. Con JP2 en 1–2 (STLK) la placa solo enciende
  cuando el ST-LINK termina de conectarse por USB con la PC.
- Entrada de 4.75 a 5.25 V, 500 mA máximo. El shunt de CH2 baja ~50 mV a
  0.5 A, así que la fuente debe dar 5.0 V o un poco más.
- Para programar o depurar: **primero** encender la fuente externa (el LED
  verde LD5 se enciende) y **después** conectar el USB del ST-Link (CN1).
- La salida de 3.3 V de la Nucleo alcanza de sobra para los 4 INMP441, el MPU
  y el INA (~10 mA); no colgarle cargas grandes.

## Pines del Nucleo que no se deben usar

| Pin | Motivo |
|---|---|
| PA1, PA2, PA7, PB13, PC1, PC4, PC5, PG11, PG13 | Ethernet RMII |
| PB0, PE1, PB14 | LEDs LD1, LD2, LD3 |
| PC13 | Botón USER (EXTI13) |
| PA13, PA14 | SWD del ST-Link |
| PB3 | SWO del ST-Link |
| PD8, PD9 | USART3 (ST-Link): sin uso; el log sale por Ethernet (UDP 5008) |

## Nota para el firmware

`SystemClock_Config` (en `firmware/src/cm7/main.c`, `clock_init`) debe llamar
a `HAL_PWREx_ConfigSupply(PWR_DIRECT_SMPS_SUPPLY)` (configuración de fábrica de
la placa). Con otra configuración la placa queda bloqueada y hay que
recuperarla con BOOT0: puente entre los pines 5 (3V3) y 7 (BOOT0) de CN11,
borrar la flash con STM32CubeProgrammer y quitar el puente (UM2408, sección
7.4.8).
