# RAY-MOD: app de escritorio (Flutter)

Hace lo mismo que el panel (`pc/panel/panel.py`) con la estética de la
pantalla: paleta Material 3 Expressive oscura (los roles de
`display/src/theme.h`) y Google Sans, como las presentaciones. Solo escucha a
la placa por UDP; los umbrales los fija el firmware (no se editan aquí).

- **Inicio**: nivel, medidor, error del autoencoder, vibración, corriente y DOA (5005).
- **Gráficas**: haz filtrado (5007), DOA, tendencia del score del autoencoder y
  detector Isolation Forest con sus 6 variables (5006).
- **Midis**: canciones de `stepper_synth/canciones/` (también todas en bucle),
  modo impresora, fallas por motor y teclado (A W S E D F… y Z/X para la
  octava) por USB-MIDI a la SKR Pico. Si otro programa (p. ej.
  `recopilar.py`) tiene abierta la SKR, aparece "ocupada" hasta que la suelte.
- **Micrófonos**: escuchar el haz (aplay, con ganancia), grabar clips WAV en
  `pc/model/data/normal|anomalia` con la etiqueta automática según las fallas
  (mismos nombres que el panel), forma de onda y FFT de los 4 micrófonos
  crudos (5009) y del haz.

```bash
cd pc/App
flutter pub get
flutter test                  # protocolo, MIDI, grabador, FFT y navegación
flutter run -d linux          # o: flutter build linux && build/linux/x64/release/bundle/rai_mod_app
```

Hay que correrla desde dentro del repositorio (busca `stepper_synth/canciones`
hacia arriba). En Linux, Flutter necesita `clang cmake ninja pkgconf gtk3`
para compilar apps de escritorio. El firewall debe dejar entrar UDP 5005–5009
por `enp2s0`.
