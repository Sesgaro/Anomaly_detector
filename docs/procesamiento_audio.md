# Procesamiento de audio en la STM32H745: parámetros, filtro espacial y memoria

Este documento fija los números de la cadena de audio del M7: frecuencias de
muestreo, tamaños de trama, cómo se ignora el sonido que llega desde fuera de la
zona de interés y el presupuesto de RAM, flash y CPU. Los valores marcados como
*estimación* deben confirmarse con el mapa de memoria (`.map`) y midiendo
ciclos (DWT->CYCCNT) cuando el código exista.

## 1. Cadena de audio

```
4 x INMP441 ─SAI1 A/B─► 48 kHz ─┬─► SRP-PHAT ─► ángulo + confianza ─► compuerta
                                │                                      │
                                └─► beamforming hacia el enfoque       │
                                        │                              │
                                        ▼                              ▼
                                diezmado x3 → 16 kHz ─► log-mel ─► autoencoder ─► score
```

Todo avanza en **bloques de 32 ms**: el DMA del SAI entrega 1536 muestras por
canal a 48 kHz, que tras el diezmado son 512 muestras a 16 kHz, justo el paso
(hop) de las tramas log-mel. Cada 32 ms hay un DOA, una trama nueva y una
inferencia.

## 2. Parámetros

| Etapa | Frecuencia | Ventana | Paso | Notas |
|---|---|---|---|---|
| Captura | 48 kHz, 24 bits en ranura de 32 | — | 1536 muestras (32 ms) | DMA en doble buffer, 4 canales con el mismo reloj |
| DOA (SRP-PHAT) | 48 kHz | 2048 muestras (42.7 ms), FFT de 2048 | 32 ms | Banda 200–2500 Hz (bins 9–106), GCC evaluado solo en ±24 retardos (sin IFFT), rejilla de 1° |
| Beamforming (delay-and-sum) | 48 kHz | — | 32 ms | Retardos enteros hacia el enfoque, máx. 24 muestras |
| Diezmado | 48 → 16 kHz | FIR antialias ~160 coeficientes | — | `arm_fir_decimate_f32`, corte ~7 kHz |
| Trama log-mel | 16 kHz | 1024 muestras (64 ms), Hann | 512 (32 ms) | 64 o 128 bandas, 50 Hz–7 kHz |
| Entrada del autoencoder | — | 5 tramas = 192 ms | 32 ms | 320 o 640 valores |
| Score | — | promedio de 8 ventanas (~0.26 s) | 32 ms | Latencia total ~0.45 s |

Por qué 48 kHz para el DOA: con micrófonos a 12 cm (17 cm en diagonal) el
retardo máximo entre micrófonos es 0.35 ms en los lados y 0.49 ms en diagonal.
A 48 kHz son 17 y 24 muestras; a 16 kHz serían menos de 8, y el ángulo
saldría mucho más grueso. El autoencoder no necesita más de 8 kHz de ancho de
banda, así que trabaja a 16 kHz para ahorrar cálculo.

**Pendiente en el notebook:** el FIR del diezmado corta en ~7 kHz, así que
`FMAX` debe bajar de 8000 a 7000; si no, las bandas mel más altas solo ven el
borde del filtro.

## 3. Cómo se ignora el sonido de otros ángulos

### 3.1 Cómo funciona el beamforming (delay-and-sum)

**Idea.** Un sonido que viene de lejos llega como una onda plana: toca primero
a los micrófonos más cercanos a la fuente y un poco después a los demás. Si a
cada micrófono se le aplica el retardo justo para compensar esa diferencia, las
4 señales de **la dirección elegida** quedan alineadas y al sumarlas se
refuerzan. Un sonido de otra dirección llega con otras diferencias de tiempo:
tras los mismos retardos sigue desalineado y en la suma se cancela en parte.

```
fuente en el enfoque                      fuente de otra dirección
  mic 1  ──╮                                mic 1  ──╮
  mic 2  ──┤ retardos ─► alineadas ─► Σ     mic 2  ──┤ retardos ─► desalineadas ─► Σ
  mic 3  ──┤             (suman 4×)         mic 3  ──┤               (se cancelan
  mic 4  ──╯                                mic 4  ──╯                en parte)
```

**Geometría.** Micrófonos en las esquinas de la PCB: cuadrado de 102.1 mm
entre centros (no 12 cm como se planeó al principio; los ejemplos y tablas de
abajo se calcularon con 12 cm y son aproximados), centro en el origen (x a la
derecha, y al frente):

| Mic | Posición (x, y) |
|---|---|
| 1 | adelante izquierda (−5.1, +5.1) cm |
| 2 | adelante derecha (+5.1, +5.1) cm |
| 3 | atrás izquierda (−5.1, −5.1) cm |
| 4 | atrás derecha (+5.1, −5.1) cm |

Hasta 2026-11-27 el firmware tenía mic 3 y mic 4 cruzados (3 atrás derecha) y
el lado de 12 cm: DOA y beamforming apuntaban mal en cualquier dirección.

La dirección θ (convención de la pantalla: 0° izquierda, 90° frente, 180°
derecha, 270° atrás) es el vector unitario **u**(θ) = (−cos θ, sen θ).

**Retardos.** El micrófono i recibe el sonido `pᵢ · u / c` segundos **antes**
que el centro del arreglo (pᵢ es su posición y c = 343 m/s). Para alinear se
retrasa cada micrófono en lo que se adelantó, medido respecto al que llega
último, y se pasa a muestras a 48 kHz:

```
adelantoᵢ = (pᵢ · u(θ)) / c
retardoᵢ  = round( (adelantoᵢ − min(adelanto)) · fs )      [muestras]
y[n]      = ( x₁[n − retardo₁] + x₂[n − retardo₂] + x₃[n − retardo₃] + x₄[n − retardo₄] ) / 4
```

Ejemplos con el cuadrado de 12 cm:

| Enfoque | Adelanto mic 1, 2, 3, 4 (µs) | Retardo exacto (muestras) | Retardo entero |
|---|---|---|---|
| 90° (frente) | +175, +175, −175, −175 | 16.8, 16.8, 0, 0 | 17, 17, 0, 0 |
| 0° (izquierda) | +175, −175, −175, +175 | 16.8, 0, 0, 16.8 | 17, 0, 0, 17 |
| 45° | +247, 0, −247, 0 | 23.8, 11.9, 0, 11.9 | 24, 12, 0, 12 |
| 30° | +239, −64, −239, +64 | 22.9, 8.4, 0, 14.5 | 23, 8, 0, 15 |

Con la fuente al frente, los micrófonos 1 y 2 la oyen 350 µs antes que los de
atrás, así que se retrasan 17 muestras. El retardo máximo posible es 24
muestras (dirección de una diagonal).

**Por qué depende de la frecuencia.** Un sonido de otra dirección queda, tras
los retardos, con un desfase entre micrófonos de `2π · f · Δt`. A 250 Hz el
periodo es de 4 ms y los Δt de este arreglo son de décimas de milisegundo: el
desfase es pequeño, las señales casi coinciden y la suma casi no atenúa (por
eso el arreglo no filtra bajas frecuencias). A frecuencias más altas el desfase
crece y la suma se cancela, pero cuando la separación entre micrófonos supera
media longitud de onda (por encima de c / 2d ≈ 1.4 kHz) el desfase puede dar
otra vuelta completa (360°) para alguna dirección, y esa dirección vuelve a
sumarse como si fuera el enfoque (*aliasing* espacial). La tabla de 3.2
muestra ambos efectos.

**Ganancia contra ruido difuso.** Si el ruido de cada micrófono es
independiente (ruido propio del micrófono, ruido ambiente difuso a frecuencias
medias y altas), sumar 4 señales alineadas multiplica la amplitud de la fuente
por 4 y la del ruido solo por √4 = 2: mejora la relación señal/ruido en hasta
10·log₁₀(4) ≈ 6 dB.

**Retardos enteros.** A 48 kHz una muestra son 20.8 µs; redondear deja un error
de alineación de hasta 10.4 µs, que a 4 kHz son 15° de fase: pérdida
despreciable para esta banda. Retardos fraccionarios (con un filtro de
interpolación o aplicando la fase en el dominio de la frecuencia) solo valdrían
la pena por encima de ~5 kHz.

**Implementación en el M7.** El DOA ya guarda una historia de 2048 muestras por
canal (sección 5.1), que alcanza para los 24 de retardo máximo. Los retardos se
recalculan solo cuando cambia el enfoque desde la pantalla:

```c
/* Al cambiar el enfoque (focus_ddeg): 4 retardos en muestras */
void bf_set_focus(float theta_deg)
{
    float ux = -cosf(theta_deg * PI / 180), uy = sinf(theta_deg * PI / 180);
    float adv[4], mn = 1e9f;
    for (int i = 0; i < 4; i++) {
        adv[i] = (mic_x[i] * ux + mic_y[i] * uy) / C_SOUND;
        if (adv[i] < mn) mn = adv[i];
    }
    for (int i = 0; i < 4; i++)
        bf_delay[i] = (int)lroundf((adv[i] - mn) * FS);       /* 0 … 24 */
}

/* Cada bloque de 1536 muestras: hist[i][MAXD + n] es la muestra n del bloque
 * actual del mic i; las MAXD anteriores son el final del bloque previo. */
void bf_run(float out[1536])
{
    for (int n = 0; n < 1536; n++)
        out[n] = 0.25f * (hist[0][MAXD + n - bf_delay[0]] + hist[1][MAXD + n - bf_delay[1]]
                        + hist[2][MAXD + n - bf_delay[2]] + hist[3][MAXD + n - bf_delay[3]]);
}
```

Son 4 sumas por muestra (~12 kciclos por bloque, sección 6).

### 3.2 El beamforming solo no alcanza

Atenuación del delay-and-sum apuntado al frente (90°) para una fuente desviada,
con el cuadrado de 12 cm (cálculo ideal, sin ruido ni reverberación):

| Frecuencia | 30° fuera | 60° | 90° | 180° (atrás) |
|---|---|---|---|---|
| 250 Hz | −0.1 dB | −0.3 | −0.7 | −1.4 |
| 500 Hz | −0.4 | −1.4 | −2.8 | −6.9 |
| 1 kHz | −1.5 | −6.1 | −13.7 | −4.6 |
| 2 kHz | −7.2 | −16.6 | −9.3 | −10.2 |
| 3 kHz | −23.1 | −22.5 | −0.2 | −0.4 |

- Por debajo de ~1 kHz el arreglo es mucho más chico que la longitud de onda
  (69 cm a 500 Hz) y prácticamente no filtra, justo donde están el zumbido del
  motor y la voz.
- Por encima de ~1.4 kHz (c / 2d) hay aliasing espacial: a 3 kHz, un sonido a
  90° o desde atrás pasa casi completo.

### 3.3 Compuerta por DOA (lo que realmente ignora)

SRP-PHAT combina todas las frecuencias de la banda y los 6 pares de
micrófonos, así que el ángulo global sale bien aunque cada frecuencia por
separado sea ambigua (en la simulación de `SRP-PHAT/` el error fue de pocos
grados). Con eso se decide, cada 32 ms, si el bloque se usa:

1. Si hay una **fuente dominante** (confianza de SRP-PHAT = pico / media sobre
   un umbral, y energía sobre el ruido de fondo) y su ángulo está **fuera** del
   arco `enfoque ± apertura/2` (los `focus_ddeg` y `aperture_ddeg` del enlace
   con la pantalla), el bloque se marca como **fuera**.
2. Las ventanas del autoencoder que contienen un bloque fuera no se usan (cada
   ventana abarca ~6 bloques). El score se mantiene y el promedio de 8 solo
   cuenta ventanas válidas.
3. Si el ángulo está dentro del arco, o no hay una fuente dominante (solo el
   zumbido continuo del motor y el ruido de fondo), el bloque se procesa.
4. **Protección:** si más del ~50 % de los bloques de los últimos 2 s están
   fuera, se activa una bandera de **interferencia**, para que el detector no
   quede ciego sin avisar.

El umbral de confianza y el de energía se calibran con el equipo real.

### 3.4 Beamforming hacia el enfoque (ayuda, no decide)

Suma los 4 micrófonos alineados con el motor: da hasta ~6 dB contra ruido
difuso en frecuencias medias y una sola señal para el autoencoder. Con retardos
enteros a 48 kHz el error de alineación es ≤ 10.4 µs (15° de fase a 4 kHz),
suficiente para esta banda.

### 3.5 Siguiente paso posible

Una máscara tiempo-frecuencia (estimar el ángulo de cada bin y quedarse con
los del arco) filtraría más fino que por bloques, pero por debajo de ~1 kHz
sería poco confiable por la misma razón que el beamforming. No entra en la
primera versión.

### 3.6 Límites

- Si la interferencia es **continua** (otra máquina siempre encendida en otra
  dirección), la compuerta dejaría al detector ciego: ese ruido debe estar en
  las grabaciones de "normal" y la compuerta debe ignorarlo (umbral de
  confianza más alto).
- Una interferencia más débil que el motor no mueve el DOA y pasa al
  autoencoder; el ruido de fondo típico del lugar también debe estar en el
  entrenamiento.

### 3.7 Máscara por dirección y compuerta (filtra lo que sale por el haz)

Desde 2026-11-27 la salida del haz (`au_dsp_beam16k`, la que va al
autoencoder y por UDP 5007) solo deja pasar el arco `enfoque ± apertura/2`
(apertura por defecto 60°). `mask_block()` en `audio_dsp.c`:

- STFT a 48 kHz: ventanas de 1024 con salto de 512 (3 por bloque), raíz de Hann
  en análisis y síntesis (reconstrucción exacta). Agrega ~11 ms de retraso.
- **140 Hz – 1.6 kHz, por bin**: dirección por la fase entre los pares de cada
  lado del cuadrado, `fase(Xi Xj*) = ω (pi − pj)·u / c` (pares x: 2–1 y 4–3;
  y: 1–3 y 2–4); sin ambigüedad mientras ω·102 mm / c < π (~1.68 kHz). Si cae
  en el arco pasa, si no se atenúa a −20 dB. Suavizada en el tiempo (factor 0.5
  por salto) para que no suene metálico. Separa fuentes **simultáneas** de
  direcciones distintas, también por debajo de 1 kHz donde el haz no filtra.
- **Arriba de 1.6 kHz y debajo de 140 Hz: compuerta del bloque.** Abre si la
  fuente del bloque (SRP-PHAT) está en el arco, o si más de la mitad de la
  energía grave del haz viene del arco (solo cuenta si lo grave pesa ≥ 10 %;
  si no, es ruido de fondo con direcciones al azar). Abre en ~1 salto, cierra
  en ~4 (sin cortes bruscos). Cerrada = −20 dB.

Prueba en la PC (`test_host`): 700 Hz de frente + 1100 Hz desde atrás al
mismo tiempo → el de frente pasa entero, el de atrás baja 27 dB; 3 kHz solo
desde atrás → −23 dB; 3 kHz de frente con algo grave de frente → pasa entero.
En la placa: +4 % de CPU del M7 en el procesamiento de cada bloque (17 → 21 %; el autoencoder suma otro ~4 % aparte, ~25 % en total). El log muestra `arco` (fracción
de lo grave que viene del arco) y `compuerta` en la línea `[DOA]`.

**Actualización (2026-11-28).** La máscara decide por bin hasta **4 kHz** (antes 1.6 kHz):
en vez de convertir la fase en ángulo (ambiguo por aliasing espacial) prueba 36
direcciones con los 6 pares (SRP-PHAT por bin; lados y diagonales se vuelven ambiguos en
direcciones distintas; en una simulación de onda plana con micrófonos ideales, la clasificación dentro/fuera del arco de 2 a 6 kHz pasó de 64–86 % con el método anterior a 100 % sin ruido y 82–96 % con 10 dB de relación señal-ruido). Se probó hasta 6 kHz: con micrófonos reales arriba de ~4.5 kHz
separaba al revés. La compuerta decide arriba de 4 kHz y debajo de 140 Hz. Se probó y se
quitó un suavizado entre bins vecinos (menos parpadeo, peor separación en algunos casos).
CPU del M7: 26 % el procesamiento por bloque. Con micrófonos reales hace falta la
calibración de fase (`pc/calib/calibrar_mics.py` → `include/mic_calib.h`); medición
antes y después, con grabaciones, en `docs/test_gera/`.

**¿Las fallas de los motores caen debajo de 4 kHz? (2026-11-29)** Casi todo sí. La
nota de un motor a pasos es la frecuencia de pasos, y el firmware de la SKR Pico la
limita a 30–1500 Hz. Cada paso es un golpe corto, así que también hay armónicos más
arriba. En el sonido simulado de Turret Opera (`docs/test_gera/turret_opera/motores_simulados.wav`,
energía hasta 8 kHz) la energía se reparte así: **0–1 kHz 68 %, 1–2 kHz 21.5 %,
2–4 kHz 6.8 %, 4–8 kHz 3.7 %**, o sea ~96 % debajo de 4 kHz.

| Falla (canal 16) | Dónde se nota |
|---|---|
| Desafinado | Mueve la fundamental: 30–1500 Hz |
| Paso irregular | Bandas laterales alrededor de la nota y sus armónicos: sobre todo < 4 kHz |
| Patinado (pierde pasos) | Raspado y golpeteo; resonancias del motor y la caja (cientos de Hz) |
| Diente roto | Golpe periódico a ritmo bajo; energía en toda la banda, también arriba de 4 kHz |
| stealthChop | El motor casi deja de sonar; baja todo el espectro, sobre todo graves y medios |

Arriba de 4 kHz el sonido no se pierde: decide la compuerta. Si el motor es lo que
domina y está en el arco, sus agudos pasan completos al autoencoder (log-mel hasta
8 kHz); solo falta la separación fina contra otra fuente simultánea. Así, la información
de las fallas queda sobre todo donde el filtro funciona mejor: debajo de 1 kHz quita
la interferencia y entre 1 y 4 kHz la reduce a la mitad (cuarta prueba de
`docs/test_gera/`). Es una deducción a partir de cómo suena cada falla y de la
simulación. Para confirmarla, grabar cada falla con los motores reales (`pc/panel`)
y comparar sus espectros con el sonido normal.

## 4. Consecuencia para el entrenamiento

El autoencoder debe entrenarse con audio que pasó por **la misma cadena**:
grabado por la STM32, con beamforming hacia el motor, diezmado a 16 kHz y sin
los bloques fuera. El firmware enviará ese audio (16 kHz, int16, 1 KB cada
32 ms = 32 KB/s) a la PC por Ethernet para guardarlo en
`pc/model/data/normal/`. Con otro micrófono, otra ganancia u otra posición,
los niveles en dB cambian y la estandarización (`AE_MEAN`, `AE_STD`) deja de
servir.

## 5. Memoria de la STM32H745

| Memoria | Tamaño | Quién la usa |
|---|---|---|
| Flash banco 1 | 1 MB (sectores de 128 KB) | Programa del M7 |
| Flash banco 2 | 1 MB (sectores de 128 KB) | Programa del M4 |
| ITCM | 64 KB | M7 (código crítico, opcional) |
| DTCM | 128 KB | M7 (datos sin espera; **el DMA no llega aquí**) |
| AXI SRAM (D1) | 512 KB | RAM principal del M7 (la que usa hoy el linker) |
| SRAM1 + SRAM2 + SRAM3 (D2) | 128 + 128 + 32 KB | RAM del M4, buffers de Ethernet |
| SRAM4 (D3) | 64 KB | Memoria compartida M7 ↔ M4 (IPC con HSEM) |

### 5.1 RAM del M7

| Buffer | KB |
|---|---|
| SAI DMA (4 canales × 1536 × 32 bits × 2 mitades) | 48.0 |
| Historia de audio para DOA y beamforming (4 × 2048 float) | 32.0 |
| FFT del DOA: entrada y salida (2 × 4096 float) | 32.0 |
| Espectros en banda 200–2500 Hz (4 × 196 bins complejos) | 6.1 |
| GCC-PHAT: 6 pares × 49 retardos | 1.1 |
| SRP-PHAT: potencia de 360 ángulos + tabla de retardos 360 × 6 | 9.8 |
| Beamforming: salida (1536 float) | 6.0 |
| Diezmado ×3: estado del FIR + salida | 8.6 |
| Ventanas Hann de 2048 y 1024 | 12.0 |
| Autoencoder: audio a 16 kHz, FFT de 1024 y potencia | 14.0 |
| Autoencoder: 5 tramas log-mel, entrada y salida (caso de 128 bandas) | 7.5 |
| Arena de la red: activaciones y runtime (*estimación* con margen) | 16.0 |
| Envío de audio a la PC (2 × 512 int16) | 2.0 |
| Pila y heap | 16.0 |
| **Total** | **~211 KB** |

Son ~41 % de la AXI SRAM (512 KB), sin contar la DTCM (128 KB) libre. **Sobra
RAM.** Detalles de ubicación:

- Los buffers del SAI van en AXI SRAM en una región **no cacheable** (MPU) o
  con mantenimiento de caché (`SCB_InvalidateDCache_by_Addr`), porque el DMA
  escribe sin pasar por la caché del M7. No pueden ir en DTCM.
- Los buffers de cálculo (FFT, historia, autoencoder) pueden ir en DTCM para
  acceso sin espera.
- Los pesos del modelo **no** ocupan RAM: se leen directo de la flash.

### 5.2 RAM del M4

| Uso | KB |
|---|---|
| Ethernet: descriptores y buffers de RX/TX | ~8 |
| LwIP: pool de pbufs (16 × 1536) y heap | ~40 |
| IMU: 3 ejes × 1024 float, doble buffer (si se calcula FFT de vibración) | 24 |
| Enlace con la pantalla, INA3221, fusión | ~4 |
| Pilas | ~8 |
| **Total** | **~85 KB de 288 KB (D2)** |

El DMA de Ethernet está en D2, así que sus buffers van en SRAM1–3. La
comunicación M7 ↔ M4 (score, ángulo, banderas) cabe en menos de 1 KB de SRAM4.

### 5.3 Flash del M7 (banco 1, 1 MB)

Hoy el firmware del M7 ocupa **184 KB**, de los cuales **159 KB son la imagen
incrustada del firmware de la pantalla** (para actualizarla por UART); el
código propio son ~20 KB.

| Contenido | 64 bandas, float32 | 128 bandas, int8 |
|---|---|---|
| Firmware actual (incluye 159 KB de la pantalla) | 184 KB | 184 KB |
| HAL de SAI, DMA y MPU (*estimación*) | 15 KB | 15 KB |
| CMSIS-DSP: FFT, FIR, funciones (*estimación*) | 20 KB | 20 KB |
| Tablas de FFT de 4096 y 1024 (*estimación*) | 45 KB | 45 KB |
| Runtime de la red (TFLite Micro solo con FC; X-CUBE-AI es menor) (*estimación*) | 60 KB | 60 KB |
| Banco mel disperso, `AE_MEAN`/`AE_STD`, coeficientes FIR | ~10 KB | ~14 KB |
| Modelo `.tflite` | 395 KB | 311 KB |
| **Total** | **~729 KB (71 %)** | **~649 KB (63 %)** |

- **128 bandas en float32 (1045 KB) no cabe** en el banco del M7.
- Las tablas de FFT: usar `arm_rfft_fast_init_4096_f32` y
  `arm_rfft_fast_init_1024_f32` (no la `init` genérica), para que el linker
  solo incluya las tablas de esos tamaños; la genérica arrastra todas (más de
  100 KB).
- El banco mel debe guardarse **disperso** (solo los pesos distintos de cero,
  ~4 KB con 64 bandas). Completo serían 64 × 513 floats = 128 KB (256 KB con
  128 bandas).
- Cuando el enlace con la pantalla pase al M4, la imagen de 159 KB se mueve al
  banco 2 y libera ese espacio en el banco 1.

### 5.4 Flash del M4 (banco 2, 1 MB)

| Contenido | KB |
|---|---|
| HAL, drivers de IMU e INA3221, fusión (*estimación*) | ~40 |
| LwIP y driver de Ethernet (*estimación*) | ~80 |
| Imagen del firmware de la pantalla (si el enlace pasa al M4) | 159 |
| Sector reservado para guardar umbrales y configuración | 128 |
| **Total** | **~407 KB (40 %)** |

Los umbrales ocupan unos bytes, pero la flash del H7 se borra por sectores de
128 KB, así que se reserva un sector entero. Conviene que esté en el banco 2:
escribir en el mismo banco del que se está ejecutando detiene al M7.

## 6. CPU del M7 por bloque de 32 ms

**Medido** en la placa (`firmware/src/cm7/audio.c`, contador DWT), con el M7
todavía a **64 MHz** (HSI, sin PLL del sistema): **88 %** con los 4
micrófonos; a 400 MHz, **~17 %**. Para llegar ahí hicieron falta:

- compilar con la FPU (`-mfpu=fpv5-d16 -mfloat-abi=hard`, `scripts/fpu.py`):
  el builder de PlatformIO no la activa y los `float` iban por software
  (~11 veces más lento);
- `-O3` en el DSP, `ARM_MATH_LOOPUNROLL` en CMSIS-DSP y la flash con 1 estado
  de espera en vez de los 7 de fábrica;
- evaluar el GCC solo en los 49 retardos útiles en vez de una IFFT completa, y
  FFT de 2048 sin relleno de ceros.

Con 4 micrófonos el margen es poco: subir el reloj a 400 MHz (máximo con la
alimentación SMPS directa de la Nucleo) lo deja holgado. Tabla original,
estimada para 480 MHz:

| Tarea | kciclos | ms a 480 MHz |
|---|---|---|
| 4 FFT reales de 4096 (DOA) | 200 | 0.42 |
| 6 IFFT de 4096 (GCC-PHAT por par) | 300 | 0.63 |
| Ponderación PHAT en banda | 35 | 0.07 |
| Barrido SRP de 360 ángulos | 22 | 0.05 |
| Beamforming | 12 | 0.03 |
| FIR de diezmado | 82 | 0.17 |
| FFT de 1024 y banco mel | 17 | 0.04 |
| Autoencoder 64 bandas float32 (~3 ciclos/MAC desde flash) | 305 | 0.64 |
| **Total** | **~970** | **~2.0 ms (~6 %)** |

Con 128 bandas int8 (CMSIS-NN, ~1 ciclo/MAC) la red cuesta ~0.56 ms y el total
es parecido. Queda margen de sobra para cálculos extra (máscara
tiempo-frecuencia, más resolución angular).

**Autoencoder medido** (`src/cm7/ae.c`, 400 MHz, pesos float32 en flash): el
log-mel de una trama tarda **195 µs** y la red de 64 bandas (100 k MACs)
**1.37 ms** (~5.5 ciclos/MAC: los 391 KB de pesos no caben en la caché y se
leen de la flash en cada inferencia). En total +4 % de CPU sobre el ~15 % del
DOA. Se verificó contra la PC (mismo error y log-mel a menos de 0.001 dB); ahora
corre sobre el haz real.

## 7. Retraso de detección: cuántas ventanas promediar

Cada 32 ms sale un error de reconstrucción. El score es la media de las
últimas N ventanas. Desde que empieza una falla hasta que esa media está
llena de ventanas con la falla:

    retraso ≈ 32 ms (bloque) + 192 ms (5 tramas de la ventana) + N × 32 ms + 1.6 ms (cálculo)

El cálculo del modelo es menos del 1 % del retraso. Lo que manda es N.
Medido con el modelo guardado (64 bandas, ToyCar, 1080 clips normales de
validación y 1059 con anomalía), por máquina y luego promediado. El score de
cada clip es el máximo de la media móvil, que es lo que vería el firmware en
tiempo real:

| N | Promedia | Retraso total | AUC | Detecta en el clip (1 % de falsas alarmas) |
|---|---|---|---|---|
| 1 | 0.03 s | 0.26 s | 0.683 | 6 % |
| 8 | 0.26 s | 0.49 s | 0.711 | 12 % |
| 16 | 0.51 s | 0.74 s | 0.726 | 14 % |
| **32** | **1.02 s** | **1.25 s** | **0.740** | **17 %** |
| 64 | 2.05 s | 2.28 s | 0.758 | 21 % |
| 128 | 4.10 s | 4.33 s | 0.782 | 31 % |

- El AUC sube sin un codo claro, pero cada segundo extra rinde menos: de 8 a
  16 ventanas gana 0.06 de AUC por segundo de retraso, de 16 a 32 gana 0.03,
  de 32 a 64 gana 0.02 y de 64 a 128 gana 0.01.
- **Se usa N = 32 (~1.25 s)**. Coincide con la medición de otro autoencoder
  igual al de MLPerf Tiny (AUC 0.77 / 0.80 / 0.82 con 8 / 16 / 32 ventanas).
- La detección baja de ToyCar viene de sus anomalías sutiles y del umbral
  estricto (~1 falsa alarma cada 18 min). Una falla provocada en el motor
  (PID) debería ser mucho más clara. Los porcentajes se deben volver a medir
  con grabaciones reales.
- Si hiciera falta reaccionar antes, se pueden usar dos medias: una corta
  (N = 8–16) para la advertencia y la de 32 para la anomalía.
