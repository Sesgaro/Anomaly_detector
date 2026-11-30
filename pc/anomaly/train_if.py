#!/usr/bin/env python3
"""Entrena el Isolation Forest con los CSV de record.py y lo exporta a
firmware/include/if_model.h. Solo con ventanas normales y completas; umbrales
en los percentiles 99 y 99.9 de lo normal no usado para entrenar.

    python3 pc/anomaly/train_if.py datos/*.csv
    python3 pc/anomaly/train_if.py --self-test
"""
import argparse, csv, os, subprocess, sys, tempfile
import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.metrics import roc_auc_score

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from record import FEATURES  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "firmware", "include", "if_model.h")
N_TREES, MAX_SAMPLES = 50, 128  # ~50 KB en la flash del M4, casi igual que 100 x 256


def c(n):
    """Largo medio de un camino sin éxito en un árbol binario de n elementos (como sklearn)."""
    n = np.asarray(n, dtype=float)
    out = np.where(n > 2, 2 * (np.log(np.maximum(n - 1, 1)) + np.euler_gamma) - 2 * (n - 1) / np.maximum(n, 1), 0.0)
    return np.where(n == 2, 1.0, out)


def load(paths):
    rows = []
    for p in paths:
        with open(p) as f:
            rows += [r for r in csv.DictReader(f) if int(r["valid"]) == 7]
    rows.sort(key=lambda r: float(r["t_pc"]))
    X = np.array([[float(r[k]) for k in FEATURES] for r in rows], dtype=np.float32).reshape(-1, len(FEATURES))
    y = np.array([r["fault"] != "" for r in rows])
    return X, y, [r["fault"] for r in rows]


def flatten(model):
    """Nodos en preorden: (feat, right, v). Hoja: feat -1, v = profundidad + c(n)."""
    nodes, roots = [], []
    for est, feats in zip(model.estimators_, model.estimators_features_):
        t = est.tree_
        base = len(nodes)
        roots.append(base)
        depth = np.zeros(t.node_count, dtype=int)
        for i in range(t.node_count):
            l, r = t.children_left[i], t.children_right[i]
            if l == -1:
                nodes.append((-1, 0, float(depth[i] + c(t.n_node_samples[i]))))
            else:
                assert l == i + 1, "se espera el hijo izquierdo justo después del padre"
                depth[l] = depth[r] = depth[i] + 1
                nodes.append((int(feats[t.feature[i]]), base + int(r), float(t.threshold[i])))
    assert len(nodes) < 65536
    return nodes, roots


def score_flat(nodes, roots, inv_norm, X):
    """Lo mismo que hace anomaly.c, en float32: sirve para verificar la exportación."""
    feat = np.array([n[0] for n in nodes]); right = np.array([n[1] for n in nodes])
    v = np.array([n[2] for n in nodes], dtype=np.float32)
    out = []
    for x in X.astype(np.float32):
        s = np.float32(0)
        for i in roots:
            while feat[i] >= 0:
                i = i + 1 if x[feat[i]] <= v[i] else right[i]
            s += v[i]
        out.append(2.0 ** (-float(s) * inv_norm))
    return np.array(out)


def train(X, y, faults, out):
    Xn = X[~y]
    if len(Xn) < 50:
        sys.exit(f"Solo hay {len(Xn)} ventanas normales completas; junta al menos unos minutos.")
    cut = int(len(Xn) * 0.8)
    model = IsolationForest(n_estimators=N_TREES, max_samples=min(MAX_SAMPLES, cut), random_state=0).fit(Xn[:cut])
    score = lambda A: -model.score_samples(A)  # 0..1, más alto = más raro
    val = score(Xn[cut:])
    thr_warn, thr_alarm = np.percentile(val, 99), np.percentile(val, 99.9)
    print(f"{len(Xn)} normales ({cut} entrenamiento, {len(Xn) - cut} validación), {int(y.sum())} con falla")
    print(f"umbrales: advertencia {thr_warn:.4f}, alarma {thr_alarm:.4f}")
    if y.any():
        s_all = score(X)
        print(f"AUC Isolation Forest {roc_auc_score(y, s_all):.3f} | solo autoencoder {roc_auc_score(y, X[:, 0]):.3f}")
        sf = s_all[y]
        for kind in sorted({f for f in faults if f}):
            m = np.array([f == kind for f in faults])[y]
            print(f"  {kind:30s} detecta {np.mean(sf[m] >= thr_warn) * 100:5.1f} % de {m.sum()} ventanas")

    nodes, roots = flatten(model)
    inv_norm = 1.0 / (N_TREES * float(c(model.max_samples_)))
    pick = np.concatenate([Xn[cut:cut + 3], X[y][:3]]) if y.any() else Xn[cut:cut + 6]
    ref = score(pick)
    assert np.allclose(score_flat(nodes, roots, inv_norm, X[:500]), score(X[:500]), atol=1e-4), "la exportación no coincide con sklearn"
    write_header(out, nodes, roots, inv_norm, thr_warn, thr_alarm, pick, ref)
    print(f"{len(nodes)} nodos ({len(nodes) * 8 / 1024:.0f} KB) -> {out}")
    return pick, ref


def write_header(path, nodes, roots, inv_norm, thr_warn, thr_alarm, tx, ts):
    f32 = lambda v: f"{float(np.float32(v))!r}f"
    L = ["/* Generado por pc/anomaly/train_if.py: no editar. */",
         "#ifndef IF_MODEL_H", "#define IF_MODEL_H", "#include <stdint.h>", "",
         f"/* variables: {', '.join(FEATURES)} */",
         f"#define IF_N_TREES   {len(roots)}",
         f"#define IF_INV_NORM  {f32(inv_norm)}",
         f"#define IF_THR_WARN  {f32(thr_warn)}",
         f"#define IF_THR_ALARM {f32(thr_alarm)}",
         f"#define IF_N_TEST    {len(tx)}", "",
         "typedef struct { int8_t feat; uint8_t pad; uint16_t right; float v; } if_node_t;",
         "static const uint16_t IF_ROOT[IF_N_TREES] = {" + ", ".join(map(str, roots)) + "};",
         "static const if_node_t IF_NODES[] = {"]
    L += [f"    {{{fe}, 0, {r}, {f32(v)}}}," for fe, r, v in nodes]
    L += ["};", "static const float IF_TEST_X[IF_N_TEST][6] = {"]
    L += ["    {" + ", ".join(f32(v) for v in x) + "}," for x in tx]
    L += ["};", "static const float IF_TEST_SCORE[IF_N_TEST] = {" + ", ".join(f32(v) for v in ts) + "};",
          "", "#endif", ""]
    with open(path, "w") as f:
        f.write("\n".join(L))


def self_test():
    rng = np.random.default_rng(1)
    n = 3000
    # normal multimodal: dos "canciones"
    mode = rng.integers(0, 2, n)
    Xn = np.column_stack([rng.normal(0.30, 0.02, n), rng.normal(np.where(mode, 40, 15), 3),
                          rng.normal(3.2, 0.2, n), rng.normal(3.0, 0.2, n),
                          rng.normal(np.where(mode, 420, 250), 10), rng.normal(8, 1, n)])
    Xf = Xn[:200].copy()
    Xf[:100, 2] += 3; Xf[:100, 3] += 6          # diente roto: golpes
    Xf[100:, 4] -= 120                           # patinado: baja la corriente
    X = np.vstack([Xn, Xf]).astype(np.float32)
    y = np.r_[np.zeros(n, bool), np.ones(200, bool)]
    faults = [""] * n + ["X diente roto=50"] * 100 + ["X patinado=90"] * 100
    with tempfile.TemporaryDirectory() as tmp:
        check_c(tmp, *train(X, y, faults, os.path.join(tmp, "if_model.h")))
    print("self-test OK (anomaly.c en la PC coincide con sklearn)")


def check_c(tmp, pick, ref):
    # anomaly.c del firmware compilado contra el header generado
    main_c = os.path.join(tmp, "t.c")
    with open(main_c, "w") as f:
        f.write('#include <stdio.h>\n#include "anomaly.h"\n#include "if_model.h"\n'
                'int main(void){ for(int k=0;k<IF_N_TEST;k++) printf("%.7f\\n", an_score(IF_TEST_X[k]));'
                ' printf("%.7f\\n", an_selftest()); return 0; }\n')
    exe = os.path.join(tmp, "t")
    subprocess.run(["gcc", "-O2", "-std=gnu11", "-I", tmp, "-I", os.path.join(ROOT, "firmware", "include"),
                    main_c, os.path.join(ROOT, "firmware", "src", "cm4", "anomaly.c"), "-lm", "-o", exe], check=True)
    got = np.array(subprocess.run([exe], capture_output=True, text=True, check=True).stdout.split(), float)
    assert np.allclose(got[:-1], ref, atol=1e-4) and got[-1] < 1e-4, (got, ref)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("csv", nargs="*")
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test:
        self_test()
    elif a.csv:
        train(*load(a.csv), a.out)
    else:
        ap.error("faltan los CSV de record.py")
