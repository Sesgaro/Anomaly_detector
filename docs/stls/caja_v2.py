"""Caja v2 de RAY-MOD para las tapas ya impresas.

    blender -b --python docs/stls/caja_v2.py

151 x 138 x 80 mm, rejillas en las paredes, ventanas de conectores y canales
con tope para los pernos de la tapa de abajo.
"""
import os
import bpy

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Caja_v2.stl")

W, D, H = 151.0, 138.0, 80.0            # exterior
X0, X1, Y0, Y1 = 7.0, 145.0, 6.0, 131.0  # hueco interior

# Pernos de la Epic Krunk: placa de z 3 a 9, pernos de z 3 a 6, salen 3 mm por lado
PIN_Y = [(23.0, 30.0), (108.0, 115.0)]
PIN_TOP = 6.0
CLR = 0.3                                 # holgura de impresión
DETENT_H, DETENT = 1.2, 0.8               # resalte a la entrada: el perno lo pasa empujando (0.5 mm por lado)

# Rejilla: ranuras de 3 mm cada 6 mm, dos filas con un nervio de 4 mm entre ellas
SLOT_W, PITCH = 3.0, 6.0
ROWS = [(13.0, 39.0), (43.0, 69.0)]       # libre de la Epic Krunk (z < 9) y del escalón de la Tapa (z > 75)
MARGIN = 10.0                             # macizo en las esquinas: la pared (6-7 mm) + 3 mm

# Ventana de conectores en las paredes x (centrada: la Nucleo mide 70 de ancho)
WIN_Y, WIN_Z = (39.0, 99.0), ROWS[0]


def box(name, x0, x1, y0, y1, z0, z1):
    bpy.ops.mesh.primitive_cube_add(size=1, location=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = (x1 - x0, y1 - y0, z1 - z0)
    bpy.ops.object.transform_apply(scale=True)
    return ob


def join(name, obs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.join()
    obs[0].name = name
    return obs[0]


def cut(target, cutter):
    m = target.modifiers.new("cut", "BOOLEAN")
    m.operation, m.solver, m.object = "DIFFERENCE", "EXACT", cutter
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


def slots(along_x, lo, hi, wall0, wall1, skip=None):
    """Ranuras en una pared; along_x: la pared corre en x. skip=(a, b, z0, z1) deja hueco para la ventana."""
    out, n = [], int((hi - lo - SLOT_W) // PITCH) + 1
    start = lo + (hi - lo - (n - 1) * PITCH - SLOT_W) / 2   # centradas en la pared
    for z0, z1 in ROWS:
        for i in range(n):
            a = start + i * PITCH
            if skip and a + SLOT_W > skip[0] - SLOT_W and a < skip[1] + SLOT_W and z0 < skip[3] and z1 > skip[2]:  # sin barras finas junto a la ventana
                continue
            if along_x:
                out.append(box("s", a, a + SLOT_W, wall0, wall1, z0, z1))
            else:
                out.append(box("s", wall0, wall1, a, a + SLOT_W, z0, z1))
    return out


bpy.ops.wm.read_factory_settings(use_empty=True)
caja = box("Caja_v2", 0, W, 0, D, 0, H)
cut(caja, box("hueco", X0, X1, Y0, Y1, -1, H + 1))

# Canales de los pernos: abiertos por abajo y con tope en PIN_TOP + holgura. La
# la entrada es DETENT mm menos profunda: el perno entra empujando y traba.
for deep, z0, z1 in ((DETENT, -1, DETENT_H + 0.01), (0.0, DETENT_H, PIN_TOP + CLR)):
    ch = []
    for ya, yb in PIN_Y:
        for x0, x1 in ((X0 - 3 - CLR + deep, X0 + 0.1), (X1 - 0.1, X1 + 3 + CLR - deep)):
            ch.append(box("canal", x0, x1, ya - CLR, yb + CLR, z0, z1))
    cut(caja, join("canales", ch))

grid = (slots(True, MARGIN, W - MARGIN, -1, Y0 + 1) + slots(True, MARGIN, W - MARGIN, Y1 - 1, D + 1)
        + slots(False, MARGIN, D - MARGIN, -1, X0 + 1, skip=(*WIN_Y, *WIN_Z))
        + slots(False, MARGIN, D - MARGIN, X1 - 1, W + 1, skip=(*WIN_Y, *WIN_Z)))
cut(caja, join("rejilla", grid))
cut(caja, join("ventanas", [box("v", -1, X0 + 1, *WIN_Y, *WIN_Z), box("v", X1 - 1, W + 1, *WIN_Y, *WIN_Z)]))

bpy.ops.object.select_all(action="DESELECT")
caja.select_set(True)
bpy.ops.wm.stl_export(filepath=OUT, export_selected_objects=True)
print("escrito", OUT, len(caja.data.polygons), "caras")
