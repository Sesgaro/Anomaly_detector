# RAY-MOD en Canva

| Archivo | Qué es |
|---|---|
| `RAY-MOD.pptx` | 11 diapositivas. Lo que se mueve va como **GIF en bucle incrustado** (46 GIF); el texto es texto real |
| `prueba_canva_gif.pptx` | Una diapositiva con un GIF y un texto, para probar Canva |
| `RAY-MOD.html` | La versión con todo el movimiento (flechas, espacio o clic; **F** = pantalla completa) |
| `animados/` | Los mismos 46 GIF sueltos y `posiciones.csv` (diapositiva, archivo, x, y, ancho y alto en px de una página de 1920 × 1080) |
| `video/` | Un MP4 de 8 s en bucle por diapositiva (1920 × 1080), capturado del HTML |
| `fuente/` | Scripts que generan todo (ver su README) |
| `fuentes/` | Google Sans y Google Sans Code (de Google Fonts, licencia OFL) |

Canva descarta todas las animaciones y transiciones de PowerPoint al
importar. Por eso el movimiento va dentro de los GIF, no en el .pptx.

## 1. Primero, la prueba (30 s)

1. En Canva: **Crear un diseño → Importar archivo** → `prueba_canva_gif.pptx`.
2. Abrir la diapositiva y pulsar **Presentar**.
3. **¿La cookie azul gira?** Sí → ir a la sección 2. No (queda fija) → ir a
   la sección 3.

## 2. Si los GIF se mantienen

1. Importar `RAY-MOD.pptx`. El movimiento continuo (cookies que giran,
   *morphing*, formas que flotan, ondas, riel, red, cursor, latidos) ya viene
   en los GIF.
2. Solo falta poner las entradas: seleccionar los elementos → **Animar**, o
   usar **Magic Animate** en toda la presentación. Sugerencia con el estilo
   de M3 Expressive: **Pop** para las formas protagonistas, **Rise** para
   tarjetas y textos, **Fade** para lo demás; 0.1–0.2 s entre elementos.
3. Transición entre páginas: **Match & move**, de 0.6 a 0.8 s.
4. Fuentes: revisar la sección "Tipografía" de abajo.

## 3. Si los GIF quedan fijos

Opción A, con texto editable:

1. Importar `RAY-MOD.pptx` igual (la composición y el texto sirven).
2. **Subir archivos** → subir `animados/*.gif`.
3. Con `animados/posiciones.csv`, poner cada GIF en su diapositiva con
   **Posición** (x, y, ancho, alto) en el lugar de la imagen fija, borrar la
   imagen fija y mandar el GIF atrás del texto (**Organizar → Atrás**).
4. Entradas y transiciones como en la sección 2.

Opción B, la más rápida (sin texto editable):

1. Crear una presentación de 1920 × 1080 con 11 páginas.
2. **Subir archivos** → `video/RAY-MOD_01.mp4` … `_11.mp4`, y poner cada video
   como fondo de su página. Los videos cierran el bucle sin salto, así que
   pueden repetirse durante la presentación.
3. Las notas del orador se copian del .pptx.

## Tipografía

- **Google Sans** para títulos (negrita) y texto; **Google Sans Code** para
  números y código. Las dos son de Google Fonts y están en `fuentes/`, así
  que el HTML se ve igual sin internet. Los números dibujados dentro de los
  GIF (micrófonos) y los videos ya usan estas fuentes.
- No encontré confirmación de que Canva tenga Google Sans en su biblioteca.
  Después de importar, buscar "Google Sans" en el panel de fuentes:
  - Si aparece, no hay que hacer nada.
  - Si sale como faltante y tienes **Canva Pro**: **Marca → Fuentes →
    Subir fuente** y subir `fuentes/GoogleSans.ttf` y
    `fuentes/GoogleSansCode.ttf`. Luego, en el aviso de fuentes faltantes,
    reemplazar por las subidas.
  - Sin Pro: reemplazar en todo el diseño por una sans geométrica de la
    biblioteca de Canva, por ejemplo **DM Sans** o **Figtree** (títulos en
    negrita) y **Roboto Mono** para los números. El ancho cambia un poco:
    revisar los títulos largos.

## Notas

- Los GIF tienen transparencia de 1 bit; cada uno está suavizado contra el
  color exacto que tiene debajo (columna `fondo` de `posiciones.csv`). Si se
  mueve un GIF a otro fondo, puede verse un borde de 1 px.
- En PowerPoint los GIF también se reproducen; el .pptx conserva entradas
  con desvanecido y transición de desvanecido (Canva las ignora).
- Lo único que no pasa a GIF son las barras de la gráfica de N = 32
  creciendo al entrar (en Canva: **Wipe** o **Pan** de izquierda a derecha).
