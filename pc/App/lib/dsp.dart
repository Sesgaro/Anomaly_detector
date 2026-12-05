import 'dart:math' as math;
import 'dart:typed_data';

/// FFT compleja en sitio (radix 2); n potencia de 2.
void fft(Float64List re, Float64List im) {
  final n = re.length;
  for (int i = 1, j = 0; i < n; i++) {
    int bit = n >> 1;
    for (; (j & bit) != 0; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      final tr = re[i], ti = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = tr;
      im[j] = ti;
    }
  }
  for (int len = 2; len <= n; len <<= 1) {
    final ang = -2 * math.pi / len, wr = math.cos(ang), wi = math.sin(ang);
    for (int i = 0; i < n; i += len) {
      double cr = 1, ci = 0;
      for (int k = 0; k < len ~/ 2; k++) {
        final a = i + k, b = a + len ~/ 2;
        final xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        final t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/// dBFS de cada bin (0..n/2) con ventana de Hann y sin la media, como spectrum() del panel.
Float64List spectrumDb(List<double> x) {
  final n = x.length;
  final mean = x.fold<double>(0, (a, b) => a + b) / n;
  final re = Float64List(n), im = Float64List(n);
  double wsum = 0;
  for (int i = 0; i < n; i++) {
    final w = 0.5 - 0.5 * math.cos(2 * math.pi * i / (n - 1));   // np.hanning
    wsum += w;
    re[i] = (x[i] - mean) * w;
  }
  fft(re, im);
  return Float64List.fromList([
    for (int k = 0; k <= n ~/ 2; k++)
      20 * math.log(math.sqrt(re[k] * re[k] + im[k] * im[k]) * 2 / wsum + 1e-9) / math.ln10
  ]);
}
