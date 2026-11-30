#!/usr/bin/env python3
"""Exporta el autoencoder a C para el M7 (pesos, normalización y banco mel)
en firmware/include/ae_model.h.

    python3 export_c.py [salida.h]
"""
import re
import sys
from pathlib import Path

import librosa
import numpy as np
from ai_edge_litert.interpreter import Interpreter, OpResolverType

ROOT = Path(__file__).resolve().parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parents[1] / 'firmware/include/ae_model.h'

h = (ROOT / 'models/autoencoder_params.h').read_text()
g = lambda n: int(re.search(rf'#define {n}\s+(\d+)', h).group(1))
arr = lambda n: np.array([float(v.strip().rstrip('f')) for v in
                          re.search(rf'{n}\[\d+\] = {{(.*?)}}', h).group(1).split(',')], np.float32)
SR, N_FFT, HOP, N_MELS, FMIN, FMAX, FRAMES = (g(n) for n in
    ['AE_SR', 'AE_N_FFT', 'AE_HOP', 'AE_N_MELS', 'AE_FMIN', 'AE_FMAX', 'AE_FRAMES'])
MEAN, STD = arr('AE_MEAN'), arr('AE_STD')
DIM = FRAMES * N_MELS

# Capas: FULLY_CONNECTED en orden, pesos [salida][entrada]
it = Interpreter(str(ROOT / 'models/autoencoder.tflite'),
                 experimental_op_resolver_type=OpResolverType.BUILTIN_WITHOUT_DEFAULT_DELEGATES)
it.allocate_tensors()
layers = []
for op in it._get_ops_details():
    assert op['op_name'] == 'FULLY_CONNECTED', op['op_name']
    _, w, b = op['inputs']
    layers.append((it.get_tensor(w), it.get_tensor(b)))

def forward(x):
    for k, (w, b) in enumerate(layers):
        x = x @ w.T + b
        if k < len(layers) - 1:
            x = np.maximum(x, 0)
    return x

# El ReLU va fundido en la capa: se confirma comparando con el intérprete
xt = np.random.default_rng(0).standard_normal((4, DIM)).astype(np.float32)
it.resize_tensor_input(0, xt.shape); it.allocate_tensors()
it.set_tensor(it.get_input_details()[0]['index'], xt); it.invoke()
assert np.allclose(forward(xt), it.get_tensor(it.get_output_details()[0]['index']), atol=1e-4)

# Banco mel disperso: por banda, primer bin y cantidad de bins no nulos
MEL = librosa.filters.mel(sr=SR, n_fft=N_FFT, n_mels=N_MELS, fmin=FMIN, fmax=FMAX)
start, count, mw = [], [], []
for row in MEL:
    nz = np.nonzero(row)[0]
    start.append(nz[0]); count.append(nz[-1] - nz[0] + 1); mw.extend(row[nz[0]:nz[-1] + 1])

def c(name, a, t='float'):
    a = np.asarray(a).reshape(-1)
    fmt = (lambda v: f'{v:.8g}f') if t == 'float' else str
    body = ',\n  '.join(', '.join(fmt(v) for v in a[i:i + 8]) for i in range(0, len(a), 8))
    return f'static const {t} {name}[{len(a)}] = {{\n  {body}\n}};\n'

s = ['/* Generado por pc/model/export_c.py desde models/autoencoder.tflite. No editar a mano. */',
     '#ifndef AE_MODEL_H', '#define AE_MODEL_H', '#include <stdint.h>', '',
     f'#define AE_SR {SR}', f'#define AE_N_FFT {N_FFT}', f'#define AE_HOP {HOP}',
     f'#define AE_N_MELS {N_MELS}', f'#define AE_FRAMES {FRAMES}', f'#define AE_DIM {DIM}',
     f'#define AE_N_LAYERS {len(layers)}', f'#define AE_MEL_W {len(mw)}',
     '', c('AE_MEAN', MEAN), c('AE_STD', STD),
     c('AE_MEL_START', start, 'uint16_t'), c('AE_MEL_COUNT', count, 'uint16_t'), c('AE_MEL_WEIGHT', mw)]
for k, (w, b) in enumerate(layers):
    s += [c(f'AE_W{k}', w), c(f'AE_B{k}', b)]
dims = [layers[0][0].shape[1]] + [w.shape[0] for w, _ in layers]
s += [c('AE_LAYER_DIM', dims, 'uint16_t'),
      'static const float *const AE_W[AE_N_LAYERS] = { ' + ', '.join(f'AE_W{k}' for k in range(len(layers))) + ' };',
      'static const float *const AE_B[AE_N_LAYERS] = { ' + ', '.join(f'AE_B{k}' for k in range(len(layers))) + ' };',
      '#endif', '']
OUT.write_text('\n'.join(s))
n = sum(w.size + b.size for w, b in layers)
print(f'{OUT}: {len(layers)} capas {dims}, {n} parámetros ({n * 4 / 1024:.0f} KB)')
