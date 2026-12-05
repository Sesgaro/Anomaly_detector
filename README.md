# Anomaly_detector

Detector de anomalías acústicas y de vibración embebido en una **STM32H745ZIT6**
(doble núcleo Cortex-M7 + Cortex-M4), con estimación de **dirección de llegada
(DOA)** del sonido. La STM32 clasifica el estado de una máquina (un motor
controlado por PID desde una PC) y envía **alertas por Ethernet** según el
nivel de anomalía detectado.

---

## 1. Visión general

- Un arreglo de micrófonos **INMP441 (I2S)** escucha la máquina.
- El **M7** estima de dónde viene el sonido (DOA), enfoca el arreglo hacia esa
  dirección (beamforming) y pasa la señal por un **autoencoder** entrenado solo
  con sonido *normal*. Si el autoencoder no logra reconstruir bien la señal, el
  error de reconstrucción sube y eso indica una anomalía.
- El **M4** lee una IMU **MPU-9250/6500** por I2C (vibración) y un monitor de
  corriente **INA3221** por I2C (picos de corriente del motor cuando oscila),
  combina esa información con el puntaje acústico, vigila el estado del sistema
  (fail-safe) y envía las alertas a la PC por **Ethernet (LwIP)**.
- Una **pantalla táctil BTT TFT35 B1 V3** muestra el estado (nivel de alerta,
  ángulo DOA, corriente, vibración) y permite **ajustar los umbrales de las
  alarmas** sin usar la PC.
- Todo va montado en una **PCB propia diseñada en KiCad** (carpeta
  `hardware/`): un *shield* (placa portadora) sobre el que se monta la
  NUCLEO-H745ZI-Q; la H745 no va soldada en la PCB. El motor es una máquina
  aparte, con su propia fuente de 12 V, su driver (puente H) y su encoder; la
  PCB solo comparte esa línea de 12 V para medir la corriente.
- La **PC** controla un motor con un **PID de posición angular**. Para validar
  el detector, las ganancias o el código del PID se pueden cambiar **en
  caliente** y así provocar a propósito oscilaciones, vibraciones y fallas.

## 2. Roles: PC y STM32

| | PC | STM32H745ZIT6 |
|---|---|---|
| Función principal | Planta de pruebas y monitoreo | Detección de anomalías en tiempo real |
| Motor | Control PID de posición angular (con hot-swap) | — |
| Sensado | Encoder del motor (para el PID) | Micrófonos INMP441, IMU MPU-9250/6500, corriente INA3221 |
| Procesamiento | Entrenamiento del autoencoder, prototipos DSP en Python, registro de datos | DOA, beamforming, inferencia del autoencoder, fusión con la IMU y la corriente |
| Comunicación | Recibe alertas y telemetría; envía configuración | Envía alertas y telemetría por Ethernet |
| Interfaz local | — | Pantalla táctil TFT35: estado y ajuste de umbrales |

## 3. Flujo de señal

```
INMP441 x4 ────I2S/SAI──► M7: DMA + buffers ──► DOA (SRP-PHAT)
                                                   │ ángulo
                                                   ▼
                                       Beamforming (delay-and-sum)
                                                   │
                                                   ▼
                                  Features (log-mel) ─► Autoencoder
                                                   │ error de reconstrucción
                                                   ▼
                                   ── SRAM4 + HSEM (IPC) ──
                                                   │
MPU-9250/6500 ──I2C──► M4: features de vibración ──┤
INA3221 ──I2C──► M4: features de corriente ────────┤
INA3221 pin CRITICAL ──EXTI──► FALLA inmediata ────┤
                                                   ▼
                              M4: fusión ─► nivel de alerta
                                   ▲            │
       Pantalla TFT35 ◄──UART──────┘ umbrales   │ estado
       (estado + ajuste) ◄──────────────────────┤
                                                ▼
                                Ethernet (LwIP, UDP/TCP)
                                                │
                                                ▼
                        PC: monitor de alertas + registro
                                                │
                                                ▼
                        PID de posición angular ──► Motor
                        (hot-swap de ganancias/código)
                                                │
                                                └─► vibración, ruido y corriente ─► sensores
```

### Niveles de alerta

| Nivel | Significado | Acción sugerida en la PC |
|---|---|---|
| `NORMAL` | Error de reconstrucción, vibración y corriente dentro del rango normal | Ninguna |
| `ADVERTENCIA` | Se superó el umbral bajo o hay una tendencia creciente | Registrar y notificar |
| `ANOMALIA` | Se superó el umbral alto de forma sostenida | Notificar y opcionalmente reducir la referencia |
| `FALLA` | Falla grave: pico de corriente peligroso, falla del proceso o del propio detector (fail-safe) | Detener el motor |

Los umbrales se calibran con datos del motor funcionando con un PID bien
sintonizado (por ejemplo, percentiles del error de reconstrucción en operación
normal). Después se pueden ajustar desde la pantalla táctil o desde la PC; los
valores se guardan en la flash de la STM32.

## 4. Hardware e interfaces

El cableado de cada sensor a los conectores Zio (CN7–CN10) de la Nucleo está en
[docs/conexiones.md](docs/conexiones.md). Los parámetros de la cadena de audio
(muestreo, tramas, filtrado por ángulo) y el presupuesto de RAM, flash y CPU
están en [docs/procesamiento_audio.md](docs/procesamiento_audio.md).

### Micrófonos: INMP441 (MEMS, salida I2S digital)

- Salida I2S de 24 bits en una ranura de 32 bits. El pin `L/R` define si el
  micrófono transmite en el canal izquierdo o en el derecho.
- **4 micrófonos** en un cuadrado de 12 cm: dos líneas de datos, cada una
  con dos micrófonos (uno con `L/R=GND`, izquierdo, y otro con `L/R=VDD`,
  derecho), en dos bloques SAI (`SAI1_A` maestro y `SAI1_B` en modo
  síncrono) con el **mismo BCLK/WS**. Para el DOA es crítico que todos los
  canales se muestreen con el mismo reloj, sin desfase entre bloques.
- Frecuencia de muestreo prevista: 48 kHz (configurable a 16 kHz para el
  autoencoder).
- La separación entre micrófonos limita el retardo máximo y la ambigüedad
  espacial: `τ_max = d / c`. Con d = 10 cm, τ_max ≈ 0.29 ms ≈ 14 muestras a
  48 kHz. Para evitar aliasing espacial a la frecuencia f se requiere d < c / (2f).

### IMU: MPU-9250 / MPU-6500 (I2C)

- Giroscopio y acelerómetro de 3 ejes; el MPU-9250 añade un magnetómetro
  (AK8963).
- En la PCB comparte el I2C1 con el INA3221 (direcciones 0x68 y 0x40). A
  400 kHz, leer los 6 ejes toma ~0.35 ms: alcanza ~1 kHz leyendo muestra por
  muestra; para 2–4 kHz hay que leer su FIFO en ráfagas. Si hiciera falta más,
  el SPI1 de expansión (PA5/PA6/PD7/PD14) admite hasta 20 MHz.
- El pin `INT` (PF14) avisa que hay datos nuevos.
- Nota: el MPU-9250 está descontinuado; el MPU-6500 es compatible a nivel de
  registros para el acelerómetro y el giroscopio.

### Monitor de corriente: INA3221 (I2C)

- Tres canales de corriente y voltaje con resistencia shunt (rango del shunt:
  ±163.8 mV; voltaje de bus de 0 a 26 V). El canal 1 mide la línea de **12 V
  del motor**, que pasa por la PCB (entrada de la fuente → shunt → salida al
  motor); el canal 2 mide la entrada de 5 V de la Nucleo (5V_EXT) y el canal 3
  la barra de 3.3 V.
- La resistencia shunt se elige según la corriente máxima del motor:
  `R = 0.163 V / I_max` (por ejemplo, 0.05 Ω da hasta ~3.2 A). En un sistema
  de 12 V el voltaje de bus queda dentro del rango del INA3221 (26 V máx.); hay
  que dimensionar la potencia del shunt (`P = I_max² · R`, p. ej. 0.5 W para
  3.2 A con 0.05 Ω) y medir con conexión Kelvin. La corriente de arranque o de
  bloqueo del motor debe quedar por debajo de `I_max`.
- Pines de alerta por hardware (open-drain), conectados a EXTI del M4:
  - **`CRITICAL`**: se compara en cada conversión con un límite por canal, así
    que detecta **picos de corriente** sin esperar a que el software lea el
    I2C. Va directo a `FALLA`.
  - **`WARNING`**: compara contra el promedio y sirve para detectar una
    sobrecorriente sostenida (`ADVERTENCIA`).
- El M4 lee periódicamente las corrientes por I2C para calcular features
  (RMS, picos, rizado). Así, cuando el PID hace oscilar el motor, se ven los
  picos de corriente correlacionados con la vibración.

### Pantalla: BTT TFT35 B1 V3 (BIGTREETECH)

Pantalla táctil de 3.5" reutilizada de una impresora 3D. Tiene **su propio
microcontrolador**, así que se le carga un **firmware propio** (carpeta
`display/`, PlatformIO) y se conecta a la STM32H745 por UART.

| Recurso | Detalle |
|---|---|
| MCU | STM32F207VCT6 (Cortex-M3, 120 MHz, 256 KB de flash, 128 KB de RAM); hay lotes con GD32F205 |
| Reloj | HSE de 8 MHz |
| LCD | 480×320, controlador ILI9488 / ST7796S / NT35310 (se detecta al arrancar), bus **FSMC de 16 bits** (NE1 = CS, A23 = RS, base `0x60FFFFFE`) |
| Táctil | XPT2046 por SPI por software: SCK PE5, MOSI PE3, MISO PE4, CS PE6, PEN PC13 |
| Retroiluminación | PD12 (TIM4_CH1, PWM) |
| Buzzer | PD13 |
| UART hacia la STM32H745 | USART2 (conector RS232/TFT: TX PA2, RX PA3, 5 V, GND) |
| Depuración | Conector SWD (3.3V, DIO, GND, CLK, RST) para ST-Link |
| Conectores EXP1/EXP2 | Se usan solo en el modo de impresora original; el pinout tentativo está en [docs/display.md](docs/display.md) |
| Memoria | Bootloader de BTT en `0x08000000`; la aplicación arranca en **`0x08008000`** (se actualiza desde la microSD) |

Protocolo UART propuesto (tramas binarias con encabezado, longitud y CRC):

- STM32H745 → pantalla: nivel de alerta, ángulo DOA, puntajes, corriente y
  vibración.
- Pantalla → STM32H745: nuevos umbrales, ángulo de enfoque y apertura, y
  reconocimiento de alarmas.

### Ethernet (LwIP)

- Usa el MAC interno del H745 con el PHY LAN8742 de la NUCLEO-H745ZI-Q (RMII).
- Pila LwIP en el M4. Los descriptores DMA y los buffers de ETH van en la
  SRAM del dominio D2, con la MPU configurada (no cacheable) para evitar
  problemas de coherencia.
- Protocolo propuesto:
  - **UDP** STM32 → PC: alertas y telemetría (nivel, puntaje acústico, puntaje
    de vibración, ángulo DOA, marca de tiempo).
  - **TCP** PC → STM32: configuración (umbrales, ángulo de enfoque
    elegido por el usuario, modo de captura de datos crudos).
- CAN queda como opción a futuro; no es el bus principal.

## 5. Reparto de tareas M7 / M4

| Núcleo | Tareas |
|---|---|
| **Cortex-M7** (480 MHz, FPU DP, caché) | Captura I2S/SAI por DMA (doble buffer); DOA con SRP-PHAT y 4 micrófonos (enfoque en un punto fijo elegido por el usuario, con apertura del arco ajustable); beamforming delay-and-sum; extracción de features (FFT/log-mel con CMSIS-DSP); inferencia del autoencoder; cálculo del error de reconstrucción |
| **Cortex-M4** (240 MHz) | Lectura de la IMU por I2C (FIFO); lectura del INA3221 por I2C y atención a sus pines `CRITICAL`/`WARNING`; features de vibración y de corriente; fusión de los puntajes y máquina de estados de los niveles de alerta; fail-safe (watchdog del M7, verificación de sensores); pila Ethernet/LwIP con alertas y configuración; UART hacia la pantalla TFT35 y guardado de umbrales en flash |
| **IPC** | Memoria compartida en **SRAM4** (estructuras con número de secuencia) + **HSEM** para exclusión mutua y notificación entre núcleos |

Estado actual del firmware (`firmware/`, dos entornos de PlatformIO):

- **M7** (`src/cm7/`, sin RTOS, 400 MHz): alimentación y relojes, arranque
  del M4, captura de los micrófonos, DOA con SRP-PHAT, compuerta y
  beamforming. Publica cada bloque en `common/ipc.h` (SRAM4, no cacheable).
- **M4** (`src/cm4/`, FreeRTOS, 200 MHz): tareas `supervisor` (latido del M7),
  `sensores` (INA3221 y MPU-9250 por I2C1), `pantalla` (enlace USART2,
  actualización de su firmware, botón, LEDs), `log` y `red` (Ethernet: toda la
  información y la depuración salen por UDP; ver `firmware/include/eth.h`).
- Falta: entrenar el autoencoder con el motor, fusión real de niveles y
  guardado de umbrales en flash. No hay datos simulados: lo que no tiene dato
  real sale en 0.

### Fail-safe

- El M7 publica un *heartbeat* en SRAM4; si deja de actualizarse, el M4 emite
  `FALLA` (detector caído).
- Sensores ausentes o saturados (I2S sin datos, IMU o INA3221 que no
  responden) → `FALLA`.
- La línea `CRITICAL` del INA3221 genera una interrupción inmediata, aunque el
  software de fusión esté ocupado → `FALLA`.
- Si se pierde el enlace Ethernet, el M4 guarda las últimas alertas y las
  reenvía cuando se recupera la conexión.

## 6. Lazo de pruebas: PID con hot-swap

El objetivo es **provocar fallas de forma controlada** para comprobar que el
detector las identifica:

1. La PC ejecuta el control PID de posición angular del motor (lectura del
   encoder → PID → driver PWM).
2. Las ganancias `Kp, Ki, Kd` y la propia ley de control se pueden cambiar
   **sin detener el lazo**:
   - cambio de parámetros en vivo (archivo de configuración vigilado o comandos
     por socket);
   - recarga del módulo del controlador (por ejemplo, `importlib.reload` en
     Python) manteniendo el estado del integrador.
3. Escenarios de prueba:
   - PID bien sintonizado → datos **normales** (entrenamiento y referencia).
   - `Kp` alta o `Kd` baja → oscilación y sobreimpulso → vibración.
   - `Ki` excesiva → *windup* y oscilación lenta.
   - Ruido inyectado en la referencia o saturación → golpeteo mecánico.
4. Cada cambio queda registrado con una marca de tiempo, junto con las alertas
   recibidas de la STM32 y la corriente medida por el INA3221. Así se pueden medir la latencia de detección, los
   falsos positivos y los falsos negativos.

## 7. Plan por fases

| Fase | Contenido | Entregable |
|---|---|---|
| 0 | **Pantalla TFT35 B1**: firmware propio con PlatformIO (reloj, LCD por FSMC, táctil XPT2046, UART), interfaz de estado y ajuste de umbrales, protocolo UART con un simulador en la PC | Pantalla funcional, controlada desde la PC como si fuera la STM32H745 |
| 1 | Esqueleto de la STM32H745: proyecto CubeMX doble núcleo (M7 + M4), estructura del repo, relojes, UART de depuración, IPC básico HSEM + SRAM4 | Ambos núcleos arrancan e intercambian un contador |
| 2 | Captura de audio: 4 INMP441 por SAI + DMA; envío de audio crudo a la PC (UART/USB o Ethernet) | Grabaciones WAV desde la STM32 |
| 3 | Ethernet: LwIP en el M4, UDP de telemetría y TCP de configuración; programa receptor en la PC | La PC recibe paquetes de prueba |
| 4 | Banco de pruebas en la PC: control PID del motor con hot-swap y registro sincronizado | Datasets normales y con fallas inducidas |
| 5 | Prototipo en la PC (Python): GCC-PHAT, beamforming, features y entrenamiento del autoencoder | Modelo entrenado y umbrales calibrados |
| 6 | DSP embebido en el M7: SRP-PHAT y beamforming con CMSIS-DSP, validados contra el prototipo | Ángulo DOA en tiempo real |
| 7 | Autoencoder en el M7 (X-CUBE-AI / TFLite Micro / CMSIS-NN) | Error de reconstrucción en tiempo real |
| 8 | IMU e INA3221 por I2C en el M4 (con pines de alerta por hardware); fusión, niveles de alerta y fail-safe; enlace UART con la pantalla y umbrales guardados en flash | Alertas `NORMAL/ADVERTENCIA/ANOMALIA/FALLA` en la PC y en la pantalla |
| 9 | Validación de punta a punta con fallas inducidas por el PID | Métricas de detección |
| 10 | Escalamiento a 4 micrófonos (2 bloques SAI síncronos, SRP-PHAT, ángulo elegido por el usuario) | DOA con 4 micrófonos |

### PCB en KiCad (en paralelo)

PCB tipo shield que se enchufa directamente sobre una *NUCLEO-H745ZI-Q* (STM32H745ZIT6) para d
Cuatro micrófonos digitales I2S, colocados en las esquinas de un cuadrado, permiten estimar el *ángulo de llegada del sonido. Un monitor de corriente y voltaje (INA3221) y un acelerómetro (MPU-9250) complementan la medición. El resultado se muestra en una pantalla TFT y se monitorea por **Ethernet* (RJ45 de la Nucleo).

## Características

- Se enchufa en los conectores *morpho CN11 y CN12* de la Nucleo.
- *4 micrófonos INMP441* en las esquinas, a la misma distancia entre vecinos.
- *INA3221* de 3 canales: mide el motor (12 V), el riel de 5 V y el riel de 3.3 V.
- *MPU-9250* para medir vibración.
- Conector para *pantalla BTT TFT35 V3.0* (por cable).
- *Buzzer* de alerta.
- Expansiones *I2C, SPI, UART e I2S*.
- Alimentación de *12 V* con protección de entrada y regulación a 5 V.
- PCB de *2 capas, con barras de cobre para 12 V, 5 V y 3.3 V y **plano de tierra* continuo.
- Recorte para dejar libre el conector *RJ45* de la Nucleo.


 ## Diagrama de alimentación


12 V ─► J1 ─► F1 ─► D1 ─► filtro (C1, L1, C2, C3) ─► barra 12 V ─► U1 (regulador 5 V)
 │                                                                     │
 │                                                     J4 (INA CH2) ◄──┘
 │                                                          │
 │                                     barra 5 V ◄──────────┘
 │                                        ├─► Nucleo (CN11-6, E5V)
 │                                        ├─► Pantalla TFT (J31)
 │                                        └─► LED indicador
 │
 └─► F2 ─► J7 (INA CH1) ─► C8 ─► J8 ─► driver del motor

Nucleo 3V3 (CN11-16) ─► J5 (INA CH3) ─► FB1 ─► barra 3.3 V
                                                 ├─► 4 micrófonos
                                                 ├─► INA3221 (VS)
                                                 ├─► MPU-9250
                                                 ├─► buzzer
                                                 └─► expansiones


- Los *5 V* los genera el shield y alimentan a la Nucleo por *E5V* (JP2 de la Nucleo en *EXT*).
- Los *3.3 V* los genera la Nucleo con su propio regulador; el shield los toma de CN11-16.
- Toda la placa comparte *una sola tierra (GND)*.

---

## Conexiones con la Nucleo

### Comunicación

| Función | Pin STM32 | Conector morpho | Va a |
|---|---|---|---|
| SAI1 SCK (reloj I2S) | PE5 | CN11-50 | SCK de los 4 micrófonos |
| SAI1 FS (WS) | PE4 | CN11-48 | WS de los 4 micrófonos |
| SAI1 SD_A | PE6 | CN11-62 | SD de MIC1 y MIC2 |
| SAI1 SD_B | PE3 | CN11-47 | SD de MIC3 y MIC4 |
| I2C1 SCL | PB8 | CN12-3 | INA3221, MPU-9250, J34 |
| I2C1 SDA | PB9 | CN12-5 | INA3221, MPU-9250, J34 |
| USART2 TX | PD5 | CN11-41 | RX de la pantalla (J31) |
| USART2 RX | PD6 | CN11-43 | TX de la pantalla (J31) |
| Reset de la pantalla | PD4 | CN11-39 | RST de J31 |
| INA3221 Warning | PF8 | CN11-54 | WAR del INA |
| INA3221 Critical | PF9 | CN11-56 | CRI del INA |
| Interrupción del MPU | PF14 | CN12-50 | INT del MPU |
| Buzzer (TIM1_CH1) | PE9 | CN12-52 | SIG de J37 |
| SPI1 SCK / MISO | PA5 / PA6 | CN12-11 / CN12-13 | J35 |
| SPI1 MOSI / CS | PD7 / PD14 | CN11-45 / CN12-46 | J35 |
| UART4 TX / RX | PD1 / PD0 | CN11-55 / CN11-57 | J36 |


### Alimentación

| Señal | Conector morpho |
|---|---|
| 5 V hacia la Nucleo (E5V) | CN11-6 |
| 3.3 V desde la Nucleo | CN11-16 |
| GND | CN11-8, 19, 20, 22 y CN12-54, 63 |

---

## Módulos

### Micrófonos INMP441

| Micrófono | Posición | L/R | Línea de datos | Canal |
|---|---|---|---|---|
| MIC1 | Arriba izquierda | GND | SD_A (PE6) | Izquierdo |
| MIC2 | Arriba derecha | 3.3 V | SD_A (PE6) | Derecho |
| MIC3 | Abajo izquierda | GND | SD_B (PE3) | Izquierdo |
| MIC4 | Abajo derecha | 3.3 V | SD_B (PE3) | Derecho |

Cada micrófono va en dos tiras hembra de 1×3, con filas separadas *9.0 mm*, y la cara con las letras hacia arriba.

### INA3221

- Alimentación (VS): *3.3 V*. No usar 5 V: comparte el I2C con el MPU-9250, que solo acepta 3.3 V.
- Dirección I2C: *0x40*.
- Va acostado en J32 con *pines rectos*, VS a la derecha.
- VPU no se conecta: activar *pull-up interno* en PF8 y PF9.

| Canal | Mide | Conector en el shield |
|---|---|---|
| CH1 | Motor (12 V) | J7 |
| CH2 | Riel de 5 V | J4 |
| CH3 | Riel de 3.3 V | J5 |

Cada canal se conecta con *2 cables cortos* (22–24 AWG): el agujero *(−)* del shield va a *VINx−* del INA y el *(+)* a *VINx+*.

> Sin los cables de J4 y J5 (o un puente temporal en cada uno) no llegan los 5 V ni los 3.3 V al resto de la placa.

### MPU-9250

- Alimentación: 3.3 V.
- AD0 → GND (dirección I2C *0x68*), NCS → 3.3 V (modo I2C), FSYNC → GND.

### Pantalla BTT TFT35 V3.0 (J31)

| Pin J31 | Señal |
|---|---|
| 1 | 5 V |
| 2 | GND |
| 3 | TX de la pantalla → PD6 |
| 4 | RX de la pantalla ← PD5 |
| 5 | RST ← PD4 |

---

## Conectores del shield

| Conector | Uso |
|---|---|
| CN11 / CN12 | Hembras 2×35 hacia la Nucleo (por abajo del shield) |
| J1 | Entrada de 12 V (+ izquierda, GND derecha) |
| J8 | Salida al driver del motor (VM, GND) |
| J7 / J4 / J5 | Canales CH1 / CH2 / CH3 del INA3221 |
| J32 | INA3221 (hembra 1×8) |
| J33 | MPU-9250 (hembra 1×10) |
| M1–M4 | Micrófonos (2 × hembra 1×3 cada uno) |
| J31 | Pantalla TFT35 |
| J37 | Buzzer (VCC 3.3 V, GND, SIG) |
| J34 | Expansión I2C |
| J35 | Expansión SPI |
| J36 | Expansión UART |
| J25 | Señales I2S de los micrófonos (para osciloscopio) |

---

## Configuración del firmware (STM32CubeMX)

- *SAI1:* bloque A maestro receptor; bloque B esclavo sincronizado con A; formato I2S, 32 bits, estéreo. La Nucleo debe leer el dato en el flanco de *subida* del reloj (HAL_SAI_InitProtocol con SAI_I2S_STANDARD lo configura así).
- *I2C1:* PB8 / PB9.
- *USART2:* PD5 / PD6 (pantalla).
- *TIM1 canal 1:* PE9 en PWM (buzzer).
- *PF8 y PF9:* entradas con pull-up interno (alertas del INA).
- *PF14:* interrupción externa (EXTI) del MPU.
- *SPI1* (PA5, PA6, PD7) y *UART4* (PD0, PD1): para las expansiones.
- *Ethernet:* RMII de la Nucleo, sin cambios.

---

## 8. Estructura prevista del repositorio

```
firmware/        PlatformIO: src/cm7 (audio), src/cm4 (FreeRTOS), test_host (DSP en la PC)
common/          Código compartido entre firmwares (protocolo UART de la pantalla)
pc/              Herramientas en Python
  display_sim/   Simulador de la STM32H745 para probar la pantalla
  pid_bench/     Control PID del motor con hot-swap
  monitor/       Receptor de alertas/telemetría por Ethernet
  dsp_proto/     Prototipos de DOA, beamforming y features
  model/         Entrenamiento y exportación del autoencoder
data/            Datasets (fuera de git o con Git LFS)
display/         Firmware propio de la pantalla BTT TFT35 (PlatformIO)
docs/            Diagramas, pinout, notas de diseño
hardware/        Proyecto KiCad de la PCB (esquemático, layout, librerías, fabricación)
```
