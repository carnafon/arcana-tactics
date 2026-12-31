"""
Arcana Tactics - Procedural 3D Fantasy Creature Miniature Generator for Blender 5.x
Generates 16 Heroes of Might and Magic inspired tabletop miniatures on faction pedestals
and exports each as an optimized .glb file into client/public/models/.
"""
import bpy
import math
import os

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUT_DIR = os.path.join(PROJECT_ROOT, "client", "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def hex_to_rgba(h):
    h = h.lstrip("#")
    return (
        int(h[0:2], 16) / 255.0,
        int(h[2:4], 16) / 255.0,
        int(h[4:6], 16) / 255.0,
        1.0,
    )


def make_mat(name, hex_color, metallic=0.15, roughness=0.45, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = hex_to_rgba(hex_color)
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if emission and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = hex_to_rgba(emission)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def assign_mat(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def smooth(obj):
    if obj.type == "MESH" and obj.data.polygons:
        for p in obj.data.polygons:
            p.use_smooth = True


def add_box(loc, scale, rot=(0, 0, 0), mat=None, name="box"):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    if mat:
        assign_mat(o, mat)
    return o


def add_cyl(loc, radius, depth, rot=(0, 0, 0), segs=12, mat=None, name="cyl"):
    bpy.ops.mesh.primitive_cylinder_add(vertices=segs, radius=radius, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    if mat:
        assign_mat(o, mat)
    smooth(o)
    return o


def add_cone(loc, r1, r2, depth, rot=(0, 0, 0), segs=12, mat=None, name="cone"):
    bpy.ops.mesh.primitive_cone_add(vertices=segs, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    if mat:
        assign_mat(o, mat)
    smooth(o)
    return o


def add_sphere(loc, r, scale=(1, 1, 1), segs=14, rings=10, mat=None, name="sph"):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=r, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    if mat:
        assign_mat(o, mat)
    smooth(o)
    return o


def add_pedestal(faction_hex, rim_hex):
    base_mat = make_mat("base_stone", "#1e293b", metallic=0.25, roughness=0.6)
    rim_mat = make_mat(f"rim_{rim_hex}", rim_hex, metallic=0.65, roughness=0.32)
    f_mat = make_mat(f"fac_{faction_hex}", faction_hex, metallic=0.2, roughness=0.5)
    add_cyl((0, 0, 0.045), 0.42, 0.09, segs=20, mat=base_mat, name="pedestal_base")
    add_cyl((0, 0, 0.095), 0.36, 0.025, segs=20, mat=f_mat, name="pedestal_top")
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.38, minor_radius=0.028, major_segments=24, minor_segments=8, location=(0, 0, 0.09)
    )
    t = bpy.context.active_object
    assign_mat(t, rim_mat)
    smooth(t)


def add_wing_pair(z, y, span, height, mat, angle_y=0.35):
    for s in (-1, 1):
        add_box((s * span * 0.55, y, z), (span, 0.045, height), rot=(0.15, s * -angle_y, s * 0.25), mat=mat, name="wing_main")
        add_box((s * span * 0.95, y - 0.04, z + height * 0.35), (span * 0.55, 0.04, height * 0.55), rot=(0.1, s * -0.55, s * 0.35), mat=mat, name="wing_tip")


def add_biped_base(body_mat, limb_mat, head_mat, height=0.85, bulk=1.0, z0=0.10):
    leg_h = height * 0.36
    torso_h = height * 0.36
    torso_z = z0 + leg_h + torso_h * 0.5
    head_z = z0 + leg_h + torso_h + 0.13 * bulk
    # Legs
    add_cyl((-0.11 * bulk, 0, z0 + leg_h * 0.5), 0.075 * bulk, leg_h, segs=10, mat=limb_mat)
    add_cyl((0.11 * bulk, 0, z0 + leg_h * 0.5), 0.075 * bulk, leg_h, segs=10, mat=limb_mat)
    # Torso
    add_box((0, 0, torso_z), (0.32 * bulk, 0.20 * bulk, torso_h), mat=body_mat)
    # Shoulders
    add_sphere((-0.20 * bulk, 0, torso_z + torso_h * 0.32), 0.095 * bulk, mat=body_mat)
    add_sphere((0.20 * bulk, 0, torso_z + torso_h * 0.32), 0.095 * bulk, mat=body_mat)
    # Arms
    add_cyl((-0.23 * bulk, 0.04, torso_z), 0.055 * bulk, torso_h * 0.95, rot=(0.2, 0.15, 0), segs=10, mat=limb_mat)
    add_cyl((0.23 * bulk, 0.08, torso_z + 0.02), 0.055 * bulk, torso_h * 0.95, rot=(-0.4, -0.15, 0), segs=10, mat=limb_mat)
    # Head
    add_sphere((0, 0, head_z), 0.13 * bulk, mat=head_mat)
    return torso_z, head_z


def export_glb(filename):
    out_path = os.path.join(OUT_DIR, filename)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
    )
    print(f"EXPORTED: {out_path}")


# ===================== 16 CREATURE BUILDERS =====================

def build_halberdier():
    add_pedestal("#3b82f6", "#e2e8f0")
    steel = make_mat("steel", "#cbd5e1", 0.75, 0.28)
    blue = make_mat("castillo_blue", "#2563eb", 0.35, 0.42)
    wood = make_mat("wood", "#78350f", 0.05, 0.75)
    skin = make_mat("skin", "#f1c27d", 0.05, 0.6)
    tz, hz = add_biped_base(blue, steel, skin, height=0.88, bulk=0.95)
    # Helmet & crest
    add_cone((0, 0, hz + 0.09), 0.135, 0.04, 0.18, segs=12, mat=steel)
    add_box((0, -0.02, hz + 0.18), (0.04, 0.18, 0.10), mat=blue)
    # Shield
    add_box((-0.27, 0.12, tz), (0.05, 0.28, 0.36), rot=(0, 0, 0.3), mat=blue)
    # Halberd
    add_cyl((0.28, 0.16, 0.66), 0.024, 1.12, rot=(0.08, 0, 0), segs=8, mat=wood)
    add_cone((0.28, 0.20, 1.24), 0.045, 0.0, 0.18, segs=6, mat=steel)
    add_box((0.33, 0.20, 1.10), (0.14, 0.02, 0.16), mat=steel)
    export_glb("halberdier.glb")


def build_skeleton():
    add_pedestal("#6d28d9", "#cbd5e1")
    bone = make_mat("bone", "#e2e8f0", 0.05, 0.55)
    dark = make_mat("necro_dark", "#312e81", 0.2, 0.65)
    glow = make_mat("necro_glow", "#a855f7", 0.1, 0.2, "#a855f7", 2.5)
    tz, hz = add_biped_base(bone, bone, bone, height=0.86, bulk=0.82)
    # Glowing eyes
    add_sphere((-0.04, 0.10, hz + 0.02), 0.022, mat=glow)
    add_sphere((0.04, 0.10, hz + 0.02), 0.022, mat=glow)
    # Tattered shield
    add_cyl((-0.24, 0.10, tz), 0.16, 0.04, rot=(math.pi / 2, 0, 0.2), segs=8, mat=dark)
    # Jagged sword
    add_box((0.24, 0.28, tz + 0.18), (0.04, 0.42, 0.06), rot=(0.6, 0, 0), mat=bone)
    add_box((0.24, 0.12, tz + 0.06), (0.14, 0.04, 0.04), rot=(0.6, 0, 0), mat=dark)
    export_glb("skeleton.glb")


def build_centaur():
    add_pedestal("#16a34a", "#fbbf24")
    fur = make_mat("horse_fur", "#92400e", 0.05, 0.72)
    skin = make_mat("c_skin", "#e7b98a", 0.05, 0.62)
    green = make_mat("c_green", "#15803d", 0.2, 0.5)
    steel = make_mat("c_steel", "#cbd5e1", 0.75, 0.3)
    # Horse body
    add_box((0, -0.04, 0.42), (0.30, 0.58, 0.24), mat=fur)
    for sx in (-0.11, 0.11):
        for sy in (-0.25, 0.18):
            add_cyl((sx, sy, 0.22), 0.045, 0.32, segs=8, mat=fur)
    # Tail
    add_cone((0, -0.35, 0.36), 0.05, 0.015, 0.24, rot=(0.8, 0, 0), segs=8, mat=fur)
    # Human torso on front
    add_box((0, 0.16, 0.66), (0.28, 0.18, 0.28), mat=green)
    add_sphere((0, 0.16, 0.91), 0.115, mat=skin)
    add_cyl((0.20, 0.22, 0.72), 0.048, 0.26, rot=(-0.7, 0, 0), segs=8, mat=skin)
    # Spear
    add_cyl((0.24, 0.28, 0.76), 0.02, 0.95, rot=(math.pi / 2 - 0.15, 0, 0), segs=8, mat=fur)
    add_cone((0.24, 0.76, 0.83), 0.045, 0.0, 0.16, rot=(-math.pi / 2 + 0.15, 0, 0), segs=6, mat=steel)
    export_glb("centaur.glb")


def build_imp():
    add_pedestal("#dc2626", "#fb923c")
    red = make_mat("imp_red", "#dc2626", 0.15, 0.45)
    orange = make_mat("imp_fire", "#fb923c", 0.1, 0.25, "#f97316", 2.0)
    horn = make_mat("imp_horn", "#1f2937", 0.2, 0.5)
    tz, hz = add_biped_base(red, red, red, height=0.68, bulk=0.78)
    # Horns
    add_cone((-0.07, 0.02, hz + 0.12), 0.035, 0.005, 0.16, rot=(0.2, -0.35, 0), segs=8, mat=horn)
    add_cone((0.07, 0.02, hz + 0.12), 0.035, 0.005, 0.16, rot=(0.2, 0.35, 0), segs=8, mat=horn)
    # Little bat wings
    add_wing_pair(tz + 0.08, -0.10, 0.26, 0.20, horn, angle_y=0.45)
    # Fireball orb in hand
    add_sphere((0.22, 0.22, tz + 0.08), 0.09, mat=orange)
    export_glb("imp.glb")


def build_griffin():
    add_pedestal("#3b82f6", "#fbbf24")
    gold = make_mat("grif_gold", "#d97706", 0.25, 0.5)
    white = make_mat("grif_white", "#f8fafc", 0.1, 0.5)
    beak = make_mat("grif_beak", "#facc15", 0.4, 0.35)
    # Lion body
    add_box((0, -0.02, 0.46), (0.30, 0.52, 0.26), mat=gold)
    for sx in (-0.11, 0.11):
        for sy in (-0.22, 0.18):
            add_cyl((sx, sy, 0.24), 0.052, 0.32, segs=8, mat=gold)
    # Eagle head & chest
    add_sphere((0, 0.24, 0.66), 0.16, mat=white)
    add_sphere((0, 0.30, 0.80), 0.12, mat=white)
    add_cone((0, 0.44, 0.78), 0.055, 0.005, 0.16, rot=(-math.pi / 2, 0, 0), segs=6, mat=beak)
    # Big feathered wings
    add_wing_pair(0.68, -0.02, 0.44, 0.30, white, angle_y=0.45)
    export_glb("griffin.glb")


def build_elf():
    add_pedestal("#16a34a", "#fde047")
    green = make_mat("elf_green", "#16a34a", 0.15, 0.5)
    gold = make_mat("elf_gold", "#facc15", 0.5, 0.3)
    skin = make_mat("elf_skin", "#fde68a", 0.05, 0.55)
    wood = make_mat("elf_bow", "#92400e", 0.1, 0.65)
    tz, hz = add_biped_base(green, green, skin, height=0.88, bulk=0.82)
    # Hair & hood
    add_cone((0, -0.04, hz + 0.08), 0.12, 0.03, 0.16, rot=(-0.25, 0, 0), segs=10, mat=gold)
    # Cloak
    add_box((0, -0.14, tz - 0.04), (0.28, 0.05, 0.46), rot=(0.15, 0, 0), mat=green)
    # Curved bow
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.28, minor_radius=0.022, major_segments=16, minor_segments=6,
        location=(0.18, 0.24, tz + 0.06), rotation=(0, math.pi / 2, 0.2)
    )
    bow = bpy.context.active_object
    bow.scale = (1.0, 0.55, 1.0)
    bpy.ops.object.transform_apply(scale=True)
    assign_mat(bow, wood)
    smooth(bow)
    export_glb("elf.glb")


def build_cerberus():
    add_pedestal("#991b1b", "#f59e0b")
    fur = make_mat("cerb_fur", "#7f1d1d", 0.15, 0.55)
    glow = make_mat("cerb_eye", "#fbbf24", 0.1, 0.2, "#f59e0b", 2.5)
    # Hound body
    add_box((0, -0.02, 0.42), (0.34, 0.56, 0.28), mat=fur)
    for sx in (-0.12, 0.12):
        for sy in (-0.22, 0.20):
            add_cyl((sx, sy, 0.21), 0.055, 0.28, segs=8, mat=fur)
    # Three heads!
    for ox, oy, oz in [(-0.18, 0.30, 0.56), (0.0, 0.36, 0.64), (0.18, 0.30, 0.56)]:
        add_sphere((ox, oy, oz), 0.10, mat=fur)
        add_box((ox, oy + 0.10, oz - 0.02), (0.07, 0.12, 0.06), mat=fur)
        add_sphere((ox - 0.03, oy + 0.08, oz + 0.03), 0.018, mat=glow)
        add_sphere((ox + 0.03, oy + 0.08, oz + 0.03), 0.018, mat=glow)
    export_glb("cerberus.glb")


def build_zombie():
    add_pedestal("#6d28d9", "#65a30d")
    skin = make_mat("zom_skin", "#4d7c0f", 0.05, 0.72)
    rags = make_mat("zom_rags", "#3b0764", 0.1, 0.8)
    tz, hz = add_biped_base(rags, skin, skin, height=0.82, bulk=1.08)
    # Slouched outstretched arms
    add_cyl((-0.26, 0.20, tz + 0.05), 0.062, 0.34, rot=(1.2, 0, 0), segs=8, mat=skin)
    add_cyl((0.26, 0.20, tz + 0.05), 0.062, 0.34, rot=(1.2, 0, 0), segs=8, mat=skin)
    export_glb("zombie.glb")


def build_crusader():
    add_pedestal("#2563eb", "#f8fafc")
    plate = make_mat("cru_plate", "#e2e8f0", 0.82, 0.22)
    tabard = make_mat("cru_tabard", "#1d4ed8", 0.2, 0.45)
    gold = make_mat("cru_gold", "#facc15", 0.75, 0.25)
    tz, hz = add_biped_base(tabard, plate, plate, height=0.96, bulk=1.05)
    # Great helm
    add_cyl((0, 0, hz + 0.02), 0.135, 0.24, segs=10, mat=plate)
    add_box((0, 0.12, hz + 0.04), (0.14, 0.04, 0.03), mat=gold)
    # Golden cape
    add_box((0, -0.15, tz - 0.05), (0.34, 0.05, 0.56), rot=(0.18, 0, 0), mat=tabard)
    # Crossbow / blade
    add_box((0.26, 0.24, tz + 0.06), (0.08, 0.38, 0.08), mat=gold)
    add_box((0.26, 0.34, tz + 0.06), (0.40, 0.05, 0.05), mat=plate)
    export_glb("crusader.glb")


def build_vampire():
    add_pedestal("#6d28d9", "#ef4444")
    robe = make_mat("vamp_robe", "#3b0764", 0.25, 0.45)
    cape = make_mat("vamp_cape", "#991b1b", 0.2, 0.5)
    pale = make_mat("vamp_pale", "#e5e7eb", 0.05, 0.55)
    glow = make_mat("vamp_eye", "#ef4444", 0.1, 0.2, "#ef4444", 2.5)
    tz, hz = add_biped_base(robe, robe, pale, height=0.96, bulk=0.92)
    # High dramatic collar & cape
    add_cone((0, -0.12, tz + 0.22), 0.30, 0.14, 0.28, rot=(0.25, 0, 0), segs=10, mat=cape)
    add_box((0, -0.15, tz - 0.06), (0.38, 0.05, 0.60), rot=(0.16, 0, 0), mat=cape)
    add_sphere((-0.04, 0.10, hz + 0.02), 0.02, mat=glow)
    add_sphere((0.04, 0.10, hz + 0.02), 0.02, mat=glow)
    # Rapier
    add_cyl((0.26, 0.26, tz + 0.10), 0.018, 0.58, rot=(1.0, 0, 0), segs=8, mat=pale)
    export_glb("vampire.glb")


def build_treant():
    add_pedestal("#16a34a", "#a3e635")
    bark = make_mat("bark", "#3f2e21", 0.05, 0.85)
    leaf = make_mat("leaf", "#22c55e", 0.08, 0.65)
    eye = make_mat("t_eye", "#bef264", 0.1, 0.2, "#a3e635", 2.2)
    # Thick trunk body
    add_cyl((0, 0, 0.50), 0.24, 0.78, segs=10, mat=bark)
    # Root legs
    for a in range(4):
        ang = a * math.pi / 2 + 0.4
        add_cone((math.cos(ang) * 0.22, math.sin(ang) * 0.22, 0.22), 0.08, 0.04, 0.30, rot=(math.sin(ang) * 0.3, -math.cos(ang) * 0.3, 0), segs=7, mat=bark)
    # Branch arms
    add_cyl((-0.30, 0.08, 0.66), 0.08, 0.46, rot=(0.4, 0.65, 0), segs=8, mat=bark)
    add_cyl((0.30, 0.08, 0.66), 0.08, 0.46, rot=(0.4, -0.65, 0), segs=8, mat=bark)
    # Canopy crown
    add_sphere((0, 0, 1.02), 0.32, scale=(1.1, 0.95, 0.78), mat=leaf)
    add_sphere((-0.24, 0, 0.96), 0.20, mat=leaf)
    add_sphere((0.24, 0, 0.96), 0.20, mat=leaf)
    # Glowing eyes on trunk
    add_sphere((-0.08, 0.22, 0.70), 0.03, mat=eye)
    add_sphere((0.08, 0.22, 0.70), 0.03, mat=eye)
    export_glb("treant.glb")


def build_pit_fiend():
    add_pedestal("#dc2626", "#facc15")
    body = make_mat("pf_body", "#991b1b", 0.2, 0.45)
    gold = make_mat("pf_gold", "#facc15", 0.7, 0.3)
    fire = make_mat("pf_fire", "#f97316", 0.1, 0.2, "#f97316", 2.5)
    tz, hz = add_biped_base(body, body, body, height=1.02, bulk=1.22)
    # Huge curved horns
    add_cone((-0.14, 0.02, hz + 0.14), 0.05, 0.01, 0.26, rot=(0.15, -0.65, 0), segs=8, mat=gold)
    add_cone((0.14, 0.02, hz + 0.14), 0.05, 0.01, 0.26, rot=(0.15, 0.65, 0), segs=8, mat=gold)
    # Flaming sword/whip
    add_box((0.34, 0.26, tz + 0.12), (0.06, 0.56, 0.10), rot=(0.45, 0, 0), mat=fire)
    export_glb("pit_fiend.glb")


def build_lich():
    add_pedestal("#6d28d9", "#22d3ee")
    robe = make_mat("lich_robe", "#1e1b4b", 0.3, 0.5)
    bone = make_mat("lich_bone", "#e2e8f0", 0.1, 0.5)
    cyan = make_mat("lich_cyan", "#22d3ee", 0.1, 0.15, "#22d3ee", 3.0)
    gold = make_mat("lich_gold", "#facc15", 0.75, 0.28)
    # Floating robe body
    add_cone((0, 0, 0.55), 0.28, 0.13, 0.86, segs=12, mat=robe)
    # Skull
    add_sphere((0, 0, 1.05), 0.13, mat=bone)
    add_sphere((-0.04, 0.11, 1.06), 0.024, mat=cyan)
    add_sphere((0.04, 0.11, 1.06), 0.024, mat=cyan)
    # Crown
    add_cone((0, 0, 1.20), 0.11, 0.14, 0.14, segs=6, mat=gold)
    # Staff with glowing orb
    add_cyl((0.28, 0.14, 0.68), 0.026, 1.08, segs=8, mat=gold)
    add_sphere((0.28, 0.14, 1.26), 0.095, mat=cyan)
    export_glb("lich.glb")


def build_emerald_dragon():
    add_pedestal("#059669", "#6ee7b7")
    scale_m = make_mat("ed_scale", "#059669", 0.45, 0.35)
    belly = make_mat("ed_belly", "#6ee7b7", 0.2, 0.4)
    wing_m = make_mat("ed_wing", "#047857", 0.25, 0.45)
    # Dragon body
    add_sphere((0, -0.04, 0.52), 0.26, scale=(0.88, 1.35, 0.78), mat=scale_m)
    for sx in (-0.16, 0.16):
        for sy in (-0.22, 0.18):
            add_cyl((sx, sy, 0.25), 0.06, 0.32, segs=8, mat=scale_m)
    # Neck & head
    add_cyl((0, 0.24, 0.76), 0.095, 0.36, rot=(-0.45, 0, 0), segs=10, mat=scale_m)
    add_box((0, 0.38, 0.94), (0.18, 0.32, 0.15), mat=scale_m)
    add_cone((-0.07, 0.30, 1.06), 0.03, 0.008, 0.18, rot=(-0.6, -0.2, 0), segs=6, mat=belly)
    add_cone((0.07, 0.30, 1.06), 0.03, 0.008, 0.18, rot=(-0.6, 0.2, 0), segs=6, mat=belly)
    # Huge emerald wings
    add_wing_pair(0.76, -0.04, 0.56, 0.38, wing_m, angle_y=0.50)
    # Tail
    add_cone((0, -0.44, 0.36), 0.09, 0.015, 0.46, rot=(1.1, 0, 0), segs=8, mat=scale_m)
    export_glb("emerald_dragon.glb")


def build_angel():
    add_pedestal("#3b82f6", "#fef08a")
    gold = make_mat("ang_gold", "#facc15", 0.8, 0.25)
    white = make_mat("ang_white", "#f8fafc", 0.15, 0.38)
    blade = make_mat("ang_blade", "#38bdf8", 0.4, 0.15, "#38bdf8", 2.8)
    tz, hz = add_biped_base(white, gold, make_mat("ang_skin", "#f5cfa0", 0.05, 0.5), height=1.08, bulk=1.02, z0=0.22)
    # Halo
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.18, minor_radius=0.022, major_segments=20, minor_segments=8, location=(0, 0, hz + 0.24)
    )
    halo = bpy.context.active_object
    assign_mat(halo, gold)
    smooth(halo)
    # Radiant wings
    add_wing_pair(tz + 0.16, -0.10, 0.58, 0.44, white, angle_y=0.52)
    # Glowing greatsword
    add_box((0.30, 0.22, tz + 0.24), (0.045, 0.08, 0.72), rot=(0.25, 0, 0), mat=blade)
    add_box((0.30, 0.16, tz - 0.02), (0.22, 0.06, 0.06), rot=(0.25, 0, 0), mat=gold)
    export_glb("angel.glb")


def build_archdevil():
    add_pedestal("#dc2626", "#ef4444")
    armor = make_mat("ad_armor", "#450a0a", 0.55, 0.32)
    red = make_mat("ad_red", "#ef4444", 0.2, 0.25, "#ef4444", 2.4)
    horn = make_mat("ad_horn", "#111827", 0.4, 0.35)
    tz, hz = add_biped_base(armor, armor, armor, height=1.10, bulk=1.15)
    # Towering demonic horns
    add_cone((-0.14, 0.0, hz + 0.18), 0.055, 0.008, 0.34, rot=(0.1, -0.45, 0), segs=8, mat=horn)
    add_cone((0.14, 0.0, hz + 0.18), 0.055, 0.008, 0.34, rot=(0.1, 0.45, 0), segs=8, mat=horn)
    # Dark wings
    add_wing_pair(tz + 0.14, -0.12, 0.56, 0.42, horn, angle_y=0.52)
    # Glowing scythe
    add_cyl((0.32, 0.18, 0.74), 0.026, 1.24, rot=(0.12, 0, 0), segs=8, mat=horn)
    add_box((0.16, 0.32, 1.30), (0.44, 0.04, 0.14), rot=(0, 0.2, 0.2), mat=red)
    export_glb("archdevil.glb")


BUILDERS = [
    ("halberdier", build_halberdier),
    ("skeleton", build_skeleton),
    ("centaur", build_centaur),
    ("imp", build_imp),
    ("griffin", build_griffin),
    ("elf", build_elf),
    ("cerberus", build_cerberus),
    ("zombie", build_zombie),
    ("crusader", build_crusader),
    ("vampire", build_vampire),
    ("treant", build_treant),
    ("pit_fiend", build_pit_fiend),
    ("lich", build_lich),
    ("emerald_dragon", build_emerald_dragon),
    ("angel", build_angel),
    ("archdevil", build_archdevil),
]


def main():
    for name, fn in BUILDERS:
        clear_scene()
        fn()
    print(f"DONE! Generated {len(BUILDERS)} creature GLBs in {OUT_DIR}")


if __name__ == "__main__":
    main()
