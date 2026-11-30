"""Tapa v2 de RAY-MOD (arriba de Caja_v2) con la BTT TFT35 B1.

    blender -b --python docs/stls/tapa_v2.py

Medidas de TFT35_B1_Mount.stl (ventana 80 x 53, perilla Ø16, botón Ø10, postes
a 107 x 56). Marco perimetral que entra en la caja en los dos sentidos.
"""
import math, os
import bmesh, bpy

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Tapa_v2.stl")

W, D = 151.0, 138.0                       # como Caja_v2 por fuera
PLACA = 2.0
# Hueco de la caja (x0, x1, y0, y1) que sirve en los dos sentidos
HUECO = (7.0, 144.0, 7.0, 131.0)
CLR, MARCO_T, MARCO_H = 0.5, 2.5, 5.0

# Pantalla, relativo al centro de los postes (de TFT35_B1_Mount.stl), sin girar
POSTES_REF = [(sx * 53.5, sy * 28.0) for sx in (-1, 1) for sy in (-1, 1)]
POSTE_D, POSTE_AGUJ, POSTE_H = 7.0, 3.0, 5.5
VENTANA_REF = (7.75, -0.5, 80.0, 53.0)    # dx, dy, ancho, alto
PERILLA_REF = (-47.0, -1.69, 16.0)        # dx, dy, diámetro
BOTON_REF = (-51.0, -19.5, 10.0)

# Pantalla girada 90°, botón de reset sobre el micrófono M3 (±51 mm del centro)
ROT = 90
BOTON_EN = (51.05, -51.05)                # respecto al centro de la tapa


def rot(dx, dy):
    return (-dy, dx) if ROT == 90 else (dy, -dx)


bx, by = rot(*BOTON_REF[:2])
CX, CY = W / 2 + BOTON_EN[0] - bx, D / 2 + BOTON_EN[1] - by   # centro de los postes
POSTES = [rot(*p) for p in POSTES_REF]
_v = rot(*VENTANA_REF[:2])
VENTANA = (_v[0], _v[1], VENTANA_REF[3], VENTANA_REF[2])      # girada: ancho y alto se cruzan
PERILLA = (*rot(*PERILLA_REF[:2]), PERILLA_REF[2])
BOTON = (*rot(*BOTON_REF[:2]), BOTON_REF[2])

# Todo debe caber dentro del marco (con 1 mm de margen a los postes)
_ix0, _ix1 = HUECO[0] + CLR + MARCO_T + 1, HUECO[1] - CLR - MARCO_T - 1
_iy0, _iy1 = HUECO[2] + CLR + MARCO_T + 1, HUECO[3] - CLR - MARCO_T - 1
for _px, _py in POSTES:
    assert _ix0 <= CX + _px - POSTE_D / 2 and CX + _px + POSTE_D / 2 <= _ix1, "un poste choca con el marco (x)"
    assert _iy0 <= CY + _py - POSTE_D / 2 and CY + _py + POSTE_D / 2 <= _iy1, "un poste choca con el marco (y)"


def box(x0, x1, y0, y1, z0, z1):
    bpy.ops.mesh.primitive_cube_add(size=1, location=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    ob = bpy.context.active_object
    ob.scale = (x1 - x0, y1 - y0, z1 - z0)
    bpy.ops.object.transform_apply(scale=True)
    return ob


def cyl(x, y, z0, z1, d):
    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=d / 2, depth=z1 - z0, location=(x, y, (z0 + z1) / 2))
    return bpy.context.active_object


def join(obs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.join()
    return obs[0]


def boolean(target, tool, op):
    m = target.modifiers.new("b", "BOOLEAN")
    m.operation, m.solver, m.object, m.use_self = op, "EXACT", tool, True
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.data.objects.remove(tool, do_unlink=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
t = box(0, W, 0, D, 0, PLACA)

# marco que entra en la caja
x0, x1, y0, y1 = HUECO[0] + CLR, HUECO[1] - CLR, HUECO[2] + CLR, HUECO[3] - CLR
marco = box(x0, x1, y0, y1, PLACA - 0.01, PLACA + MARCO_H)
boolean(marco, box(x0 + MARCO_T, x1 - MARCO_T, y0 + MARCO_T, y1 - MARCO_T, PLACA - 1, PLACA + MARCO_H + 1), "DIFFERENCE")
boolean(t, marco, "UNION")

# postes de la pantalla
boolean(t, join([cyl(CX + dx, CY + dy, PLACA - 0.01, PLACA + POSTE_H, POSTE_D) for dx, dy in POSTES]), "UNION")

# ventana, perilla, botón y agujeros de los postes
dx, dy, w, h = VENTANA
holes = [box(CX + dx - w / 2, CX + dx + w / 2, CY + dy - h / 2, CY + dy + h / 2, -1, PLACA + 1),
         cyl(CX + PERILLA[0], CY + PERILLA[1], -1, PLACA + 1, PERILLA[2]),
         cyl(CX + BOTON[0], CY + BOTON[1], -1, PLACA + 1, BOTON[2])]
holes += [cyl(CX + px, CY + py, -1, PLACA + POSTE_H + 1, POSTE_AGUJ) for px, py in POSTES]
boolean(t, join(holes), "DIFFERENCE")

bm = bmesh.new()
bm.from_mesh(t.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
bmesh.ops.holes_fill(bm, edges=bm.edges, sides=8)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
assert all(e.is_manifold for e in bm.edges), "la malla no quedó cerrada"
bm.to_mesh(t.data)
bpy.ops.object.select_all(action="DESELECT")
t.select_set(True)
bpy.ops.wm.stl_export(filepath=OUT, export_selected_objects=True)
print("escrito", OUT)
