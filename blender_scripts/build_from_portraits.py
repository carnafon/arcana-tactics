"""
Arcana Tactics - AI Cutout + Normal Map -> Photorealistic Blender 3D Relief Miniature Builder
Reads the clean rembg AI cutouts (cut_<id>.png), OpenGL normal maps (norm_<id>.png),
and height maps (height_<id>.png) produced by ai_cutout.py, then mounts each creature as a
sculpted double-sided 3D bas-relief figurine on an ornate tiered stone & gilded brass
faction pedestal in Blender 5.3.1, exporting self-contained GLBs into client/public/models/.
"""
import bpy
import bmesh
import math
import os
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
MODELS_DIR = os.path.join(PROJECT_ROOT, "client", "public", "models")
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
os.makedirs(MODELS_DIR, exist_ok=True)

CREATURES = [
    ("halberdier",     "#2563eb", "#e2e8f0", "castillo",   1.28, 0.00),
    ("skeleton",       "#7c3aed", "#c084fc", "necropolis", 1.24, 0.00),
    ("centaur",        "#16a34a", "#fbbf24", "bastion",    1.18, 0.00),
    ("imp",            "#dc2626", "#fb923c", "infierno",   1.14, 0.14),
    ("griffin",        "#2563eb", "#fbbf24", "castillo",   1.28, 0.00),
    ("elf",            "#16a34a", "#fde047", "bastion",    1.26, 0.00),
    ("cerberus",       "#991b1b", "#f59e0b", "infierno",   1.12, 0.00),
    ("crusader",       "#2563eb", "#f8fafc", "castillo",   1.32, 0.00),
    ("vampire",        "#7c3aed", "#ef4444", "necropolis", 1.32, 0.00),
    ("lich",           "#7c3aed", "#22d3ee", "necropolis", 1.34, 0.10),
    ("emerald_dragon", "#059669", "#6ee7b7", "bastion",    1.36, 0.00),
    ("angel",          "#2563eb", "#fef08a", "castillo",   1.42, 0.12),
    ("archdevil",      "#dc2626", "#ef4444", "infierno",   1.44, 0.00),
]


def hex_to_rgba(h):
    h = h.lstrip("#")
    return (
        int(h[0:2], 16) / 255.0,
        int(h[2:4], 16) / 255.0,
        int(h[4:6], 16) / 255.0,
        1.0,
    )


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(name, hex_color, metallic=0.25, roughness=0.45, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_rgba(hex_color)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = hex_to_rgba(emission)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_ornate_pedestal(faction_hex, accent_hex, origin):
    stone_mat = make_pbr_mat("ped_granite", "#252a34", metallic=0.14, roughness=0.72)
    brass_mat = make_pbr_mat(f"ped_brass_{accent_hex}", accent_hex, metallic=0.88, roughness=0.24)
    rune_mat = make_pbr_mat(f"ped_rune_{faction_hex}", faction_hex, metallic=0.2, roughness=0.32,
                            emission=faction_hex, emission_strength=2.6)

    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.46, depth=0.072, location=(0, 0, 0.036))
    bpy.context.active_object.data.materials.append(stone_mat)

    bpy.ops.mesh.primitive_cone_add(vertices=20, radius1=0.44, radius2=0.39, depth=0.056, location=(0, 0, 0.098))
    bpy.context.active_object.data.materials.append(stone_mat)

    bpy.ops.mesh.primitive_torus_add(major_radius=0.40, minor_radius=0.022, major_segments=28, minor_segments=10,
                                     location=(0, 0, 0.125))
    rim = bpy.context.active_object
    rim.data.materials.append(brass_mat)
    for p in rim.data.polygons:
        p.use_smooth = True

    bpy.ops.mesh.primitive_torus_add(major_radius=0.435, minor_radius=0.011, major_segments=28, minor_segments=8,
                                     location=(0, 0, 0.070))
    rune = bpy.context.active_object
    rune.data.materials.append(rune_mat)

    if origin == "infierno":
        ember_mat = make_pbr_mat("ember_cryst", "#ff6b1a", metallic=0.2, roughness=0.2,
                                 emission="#ff4d00", emission_strength=3.6)
        for a in (0.45, 2.68, 3.60, 5.82):
            bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0.044, radius2=0.008, depth=0.20,
                                            location=(math.cos(a) * 0.34, math.sin(a) * 0.34, 0.175),
                                            rotation=(math.sin(a) * 0.25, -math.cos(a) * 0.25, 0))
            bpy.context.active_object.data.materials.append(ember_mat)
    elif origin == "necropolis":
        soul_mat = make_pbr_mat("soul_cryst", "#22d3ee", metallic=0.3, roughness=0.2,
                                emission="#a855f7", emission_strength=3.0)
        for a in (0.50, 2.64, 3.66, 5.76):
            bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0.036, radius2=0.006, depth=0.22,
                                            location=(math.cos(a) * 0.35, math.sin(a) * 0.35, 0.185))
            bpy.context.active_object.data.materials.append(soul_mat)
    elif origin == "bastion":
        moss_mat = make_pbr_mat("moss_stone", "#2f6b3c", metallic=0.05, roughness=0.85)
        for a in (0.35, 2.78, 3.52, 5.92):
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.062,
                                                 location=(math.cos(a) * 0.35, math.sin(a) * 0.35, 0.132))
            c = bpy.context.active_object
            c.scale = (1.15, 1.0, 0.6)
            bpy.ops.object.transform_apply(scale=True)
            c.data.materials.append(moss_mat)
    else:
        pillar_mat = make_pbr_mat("gold_pillar", "#f5c156", metallic=0.9, roughness=0.22)
        for a in (0.38, 2.76, 3.52, 5.90):
            bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.026, depth=0.12,
                                                location=(math.cos(a) * 0.36, math.sin(a) * 0.36, 0.168))
            bpy.context.active_object.data.materials.append(pillar_mat)


def add_sculpted_relief_figure(cut_path, norm_path, height_path, creature_height, hover_offset, name):
    cut_img = bpy.data.images.load(cut_path, check_existing=False)
    norm_img = bpy.data.images.load(norm_path, check_existing=False)
    norm_img.colorspace_settings.name = "Non-Color"
    h_img_bl = bpy.data.images.load(height_path, check_existing=False)

    w, h = cut_img.size[0], cut_img.size[1]
    img_aspect = w / h

    alpha = np.array(cut_img.pixels[:], dtype=np.float32).reshape((h, w, 4))[:, :, 3]
    hmap = np.array(h_img_bl.pixels[:], dtype=np.float32).reshape((h, w, 4))[:, :, 0]
    bpy.data.images.remove(h_img_bl)

    # Tight opaque bbox so feet sit squarely on the pedestal
    ys, xs = np.where(alpha > 0.35)
    if len(ys) > 20:
        min_y, max_y = int(ys.min()), int(ys.max())
        min_x, max_x = int(xs.min()), int(xs.max())
        pad_x = max(2, int((max_x - min_x) * 0.02))
        pad_y = max(2, int((max_y - min_y) * 0.015))
        min_u = max(0, min_x - pad_x) / w
        min_v = max(0, min_y - pad_y) / h
        max_u = min(w - 1, max_x + pad_x) / w
        max_v = min(h - 1, max_y + pad_y) / h
    else:
        min_u, min_v, max_u, max_v = 0.0, 0.0, 1.0, 1.0

    crop_w = max(0.18, max_u - min_u)
    crop_h = max(0.18, max_v - min_v)
    fig_aspect = (crop_w * img_aspect) / crop_h
    fig_h = creature_height
    fig_w = fig_h * fig_aspect

    if fig_w > 1.50:
        s = 1.50 / fig_w
        fig_w *= s
        fig_h *= s

    z_base = 0.115 + hover_offset
    segs_x, segs_y = 32, 36
    mesh = bpy.data.meshes.new(f"mesh_{name}")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    def build_face(y_sign):
        grid = []
        for iy in range(segs_y + 1):
            tv = iy / segs_y
            v = min_v + tv * crop_h
            z_pos = z_base + tv * fig_h
            row = []
            for ix in range(segs_x + 1):
                tu = ix / segs_x
                u = min_u + tu * crop_w
                x_pos = (tu - 0.5) * fig_w
                py = min(h - 1, max(0, int(v * (h - 1))))
                px = min(w - 1, max(0, int(u * (w - 1))))
                depth = float(hmap[py, px]) * 0.085
                y_pos = y_sign * depth
                vert = bm.verts.new((x_pos, y_pos, z_pos))
                row.append((vert, u, v))
            grid.append(row)

        for iy in range(segs_y):
            for ix in range(segs_x):
                v00, u00, w00 = grid[iy][ix]
                v10, u10, w10 = grid[iy][ix + 1]
                v11, u11, w11 = grid[iy + 1][ix + 1]
                v01, u01, w01 = grid[iy + 1][ix]
                if y_sign < 0:
                    verts = (v00, v10, v11, v01)
                    uvs = ((u00, w00), (u10, w10), (u11, w11), (u01, w01))
                else:
                    verts = (v01, v11, v10, v00)
                    uvs = ((u01, w01), (u11, w11), (u10, w10), (u00, w00))
                try:
                    face = bm.faces.new(verts)
                    face.smooth = True
                    for loop, uv in zip(face.loops, uvs):
                        loop[uv_layer].uv = uv
                except ValueError:
                    pass

    # Single sleek sculpted relief mesh (DoubleSide in Three.js eliminates any 3/4 ghosting!)
    build_face(-1.0)
    bm.to_mesh(mesh)
    bm.free()

    mat = bpy.data.materials.new(name=f"relief_{name}")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = 0.36
    bsdf.inputs["Metallic"].default_value = 0.18
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.22
        bsdf.inputs["Coat Roughness"].default_value = 0.26

    tex_color = nt.nodes.new("ShaderNodeTexImage")
    tex_color.image = cut_img
    tex_color.extension = "CLIP"

    tex_norm = nt.nodes.new("ShaderNodeTexImage")
    tex_norm.image = norm_img
    tex_norm.extension = "CLIP"

    normal_node = nt.nodes.new("ShaderNodeNormalMap")
    normal_node.inputs["Strength"].default_value = 1.25

    nt.links.new(tex_color.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex_color.outputs["Alpha"], bsdf.inputs["Alpha"])
    nt.links.new(tex_norm.outputs["Color"], normal_node.inputs["Color"])
    nt.links.new(normal_node.outputs["Normal"], bsdf.inputs["Normal"])

    # Slight self-emission ensures vibrant dark-fantasy art under medieval torchlight
    if "Emission Color" in bsdf.inputs:
        nt.links.new(tex_color.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 0.30

    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "DITHERED"
    mat.use_backface_culling = False

    obj.data.materials.append(mat)


def export_glb(filename):
    out_path = os.path.join(MODELS_DIR, filename)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"BUILT_RELIEF_GLB: {out_path}", flush=True)


def main():
    built = 0
    for cid, fhex, ahex, origin, h, hover in CREATURES:
        cut_path = os.path.join(TEX_DIR, f"cut_{cid}.png")
        norm_path = os.path.join(TEX_DIR, f"norm_{cid}.png")
        height_path = os.path.join(TEX_DIR, f"height_{cid}.png")
        if not (os.path.exists(cut_path) and os.path.exists(norm_path) and os.path.exists(height_path)):
            print(f"SKIP_MISSING_TEX: {cid}", flush=True)
            continue
        clear_scene()
        add_ornate_pedestal(fhex, ahex, origin)
        add_sculpted_relief_figure(cut_path, norm_path, height_path, h, hover, cid)
        export_glb(f"{cid}.glb")
        built += 1
    print(f"DONE_RELIEF: {built} photorealistic Nano Banana 3D relief GLBs ready!", flush=True)


if __name__ == "__main__":
    main()
