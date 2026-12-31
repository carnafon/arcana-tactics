"""
Arcana Tactics - High-Detail PBR 3D Creature Generator + Cycles RTX Portrait Renderer
Runs on Blender 5.3.1 with NVIDIA RTX 2080 Ti (OPTIX/CUDA):
1. Builds 16 detailed Heroes of Might and Magic inspired tabletop miniatures
   with beveled geometry, layered armor/wings/horns, and procedural PBR bump/roughness maps.
2. Exports each optimized .glb to client/public/models/<id>.glb.
3. Renders a dramatic 512x512 studio portrait via Cycles GPU (OPTIX) to client/public/portraits/<id>.png.
"""
import bpy
import math
import os

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
MODELS_DIR = os.path.join(PROJECT_ROOT, "client", "public", "models")
PORTRAITS_DIR = os.path.join(PROJECT_ROOT, "client", "public", "portraits")
os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(PORTRAITS_DIR, exist_ok=True)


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


def make_mat(name, hex_color, metallic=0.18, roughness=0.45, bump_scale=18.0, bump_strength=0.18,
             emission=None, emission_strength=0.0):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = hex_to_rgba(hex_color)
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if "Coat Weight" in bsdf.inputs and metallic > 0.4:
            bsdf.inputs["Coat Weight"].default_value = 0.25
            bsdf.inputs["Coat Roughness"].default_value = 0.2
        if emission and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = hex_to_rgba(emission)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        if bump_strength > 0:
            tex_coord = nt.nodes.new("ShaderNodeTexCoord")
            noise = nt.nodes.new("ShaderNodeTexNoise")
            noise.inputs["Scale"].default_value = bump_scale
            noise.inputs["Detail"].default_value = 6.0
            noise.inputs["Roughness"].default_value = 0.6
            bump = nt.nodes.new("ShaderNodeBump")
            bump.inputs["Strength"].default_value = bump_strength
            bump.inputs["Distance"].default_value = 0.02
            nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
            nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
            nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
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


def add_bevel(obj, width=0.015, segments=2):
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def add_box(loc, scale, rot=(0, 0, 0), mat=None, bevel=0.012, name="box"):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        add_bevel(o, width=min(bevel, min(scale) * 0.25), segments=2)
    if mat:
        assign_mat(o, mat)
    smooth(o)
    return o


def add_cyl(loc, radius, depth, rot=(0, 0, 0), segs=18, mat=None, name="cyl"):
    bpy.ops.mesh.primitive_cylinder_add(vertices=segs, radius=radius, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    if mat:
        assign_mat(o, mat)
    smooth(o)
    return o


def add_cone(loc, r1, r2, depth, rot=(0, 0, 0), segs=16, mat=None, name="cone"):
    bpy.ops.mesh.primitive_cone_add(vertices=segs, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    if mat:
        assign_mat(o, mat)
    smooth(o)
    return o


def add_sphere(loc, r, scale=(1, 1, 1), segs=22, rings=14, mat=None, name="sph"):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=r, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    if mat:
        assign_mat(o, mat)
    smooth(o)
    return o


def add_torus(loc, major, minor, rot=(0, 0, 0), mat=None, name="torus"):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major, minor_radius=minor, major_segments=28, minor_segments=12, location=loc, rotation=rot
    )
    o = bpy.context.active_object
    o.name = name
    if mat:
        assign_mat(o, mat)
    smooth(o)
    return o


def add_pedestal(faction_hex, rim_hex):
    stone = make_mat("ped_stone", "#1f2937", metallic=0.12, roughness=0.72, bump_scale=28.0, bump_strength=0.35)
    rim = make_mat(f"rim_{rim_hex}", rim_hex, metallic=0.82, roughness=0.25, bump_scale=30.0, bump_strength=0.08)
    fac = make_mat(f"fac_{faction_hex}", faction_hex, metallic=0.22, roughness=0.45, bump_scale=22.0, bump_strength=0.16)
    add_cyl((0, 0, 0.045), 0.43, 0.09, segs=28, mat=stone, name="ped_base")
    add_cyl((0, 0, 0.095), 0.37, 0.03, segs=28, mat=fac, name="ped_top")
    add_torus((0, 0, 0.095), 0.39, 0.026, mat=rim, name="ped_rim")
    add_torus((0, 0, 0.015), 0.425, 0.018, mat=rim, name="ped_foot")


def add_layered_wings(z, y, span, height, primary_mat, accent_mat, angle_y=0.42):
    for s in (-1, 1):
        add_box((s * span * 0.48, y, z + 0.04), (span * 0.92, 0.055, height * 0.65),
                rot=(0.14, s * -angle_y, s * 0.24), mat=primary_mat, bevel=0.015)
        for i in range(3):
            fx = s * span * (0.34 + i * 0.26)
            fz = z - height * (0.14 + i * 0.03)
            add_box((fx, y - 0.02, fz), (span * 0.28, 0.04, height * 0.48),
                    rot=(0.20, s * -(angle_y + 0.15), s * (0.28 + i * 0.05)),
                    mat=accent_mat if i % 2 == 0 else primary_mat, bevel=0.01)
        add_cone((s * span * 1.05, y - 0.05, z + height * 0.42), 0.075, 0.01, span * 0.55,
                 rot=(0.1, s * -1.15, s * 0.3), segs=10, mat=primary_mat)


def add_hero_biped(armor_mat, limb_mat, head_mat, trim_mat=None, height=0.90, bulk=1.0, z0=0.11):
    leg_h = height * 0.37
    torso_h = height * 0.36
    torso_z = z0 + leg_h + torso_h * 0.5
    head_z = z0 + leg_h + torso_h + 0.135 * bulk

    for sx in (-0.115 * bulk, 0.115 * bulk):
        add_cyl((sx, 0, z0 + leg_h * 0.5), 0.072 * bulk, leg_h, segs=14, mat=limb_mat)
        add_box((sx, 0.055 * bulk, z0 + 0.055), (0.125 * bulk, 0.20 * bulk, 0.095), mat=limb_mat, bevel=0.018)
        if trim_mat:
            add_torus((sx, 0, z0 + leg_h * 0.52), 0.074 * bulk, 0.014, mat=trim_mat)

    add_cyl((0, 0, z0 + leg_h + 0.02), 0.165 * bulk, 0.10 * bulk, segs=16, mat=trim_mat or limb_mat)
    add_box((0, 0.01, torso_z), (0.34 * bulk, 0.22 * bulk, torso_h), mat=armor_mat, bevel=0.032)
    add_sphere((0, 0.06 * bulk, torso_z + 0.05 * bulk), 0.155 * bulk, scale=(1.05, 0.65, 0.85), mat=armor_mat)

    for s in (-1, 1):
        add_sphere((s * 0.215 * bulk, 0, torso_z + torso_h * 0.34), 0.11 * bulk,
                   scale=(1.1, 0.95, 0.88), mat=trim_mat or armor_mat)
        add_cyl((s * 0.24 * bulk, 0.05, torso_z - 0.02), 0.056 * bulk, torso_h * 0.92,
                rot=(s * -0.18 if s == 1 else 0.18, s * -0.16, 0), segs=12, mat=limb_mat)

    add_cyl((0, 0, head_z - 0.11 * bulk), 0.065 * bulk, 0.10, segs=12, mat=head_mat)
    add_sphere((0, 0, head_z), 0.132 * bulk, scale=(0.94, 1.0, 1.06), mat=head_mat)
    return torso_z, head_z


def export_glb(filename):
    out_path = os.path.join(MODELS_DIR, filename)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
    )
    print(f"EXPORTED_GLB: {out_path}", flush=True)


def setup_portrait_studio(accent_hex="#38bdf8", bg_hex="#0d1526"):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "GPU"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.refresh_devices()
    for d in prefs.devices:
        d.use = (d.type == "OPTIX")
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = hex_to_rgba(bg_hex)
        bg.inputs["Strength"].default_value = 0.65

    bpy.ops.object.light_add(type="AREA", location=(1.8, 2.2, 2.1))
    key = bpy.context.active_object
    key.data.energy = 155
    key.data.size = 1.6
    key.data.color = (1.0, 0.92, 0.80)
    key.rotation_euler = (math.radians(52), 0, math.radians(142))

    bpy.ops.object.light_add(type="AREA", location=(-1.9, -1.6, 1.8))
    rim = bpy.context.active_object
    rim.data.energy = 125
    rim.data.size = 1.4
    rim.data.color = hex_to_rgba(accent_hex)[:3]
    rim.rotation_euler = (math.radians(58), 0, math.radians(-42))

    bpy.ops.object.light_add(type="AREA", location=(-1.5, 2.0, 1.0))
    fill = bpy.context.active_object
    fill.data.energy = 48
    fill.data.size = 2.0
    fill.data.color = (0.68, 0.82, 1.0)
    fill.rotation_euler = (math.radians(78), 0, math.radians(-145))

    bpy.ops.object.camera_add(location=(0.55, 2.25, 1.05))
    cam = bpy.context.active_object
    direction = (0.0, 0.0, 0.72)
    dx = direction[0] - cam.location.x
    dy = direction[1] - cam.location.y
    dz = direction[2] - cam.location.z
    dist_xy = math.sqrt(dx * dx + dy * dy)
    cam.rotation_euler = (math.atan2(dist_xy, -dz), 0, math.atan2(dy, dx) - math.pi / 2)
    cam.data.lens = 52
    scene.camera = cam


def render_portrait(filename, accent_hex, bg_hex):
    setup_portrait_studio(accent_hex=accent_hex, bg_hex=bg_hex)
    out_path = os.path.join(PORTRAITS_DIR, filename)
    bpy.context.scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED_PORTRAIT: {out_path}", flush=True)


def build_halberdier():
    add_pedestal("#2563eb", "#e2e8f0")
    steel = make_mat("h_steel", "#cbd5e1", 0.88, 0.24, 32, 0.14)
    blue = make_mat("h_blue", "#1d4ed8", 0.25, 0.55, 24, 0.22)
    gold = make_mat("h_gold", "#f59e0b", 0.85, 0.26, 28, 0.1)
    wood = make_mat("h_wood", "#6b3410", 0.04, 0.78, 35, 0.35)
    skin = make_mat("h_skin", "#e6b88a", 0.05, 0.58, 25, 0.08)
    tz, hz = add_hero_biped(blue, steel, skin, gold, height=0.90, bulk=0.96)
    add_cone((0, 0, hz + 0.09), 0.145, 0.045, 0.20, segs=16, mat=steel)
    add_box((0, -0.02, hz + 0.19), (0.042, 0.21, 0.11), mat=blue, bevel=0.01)
    add_box((-0.29, 0.12, tz), (0.055, 0.30, 0.42), rot=(0, 0, 0.28), mat=blue, bevel=0.015)
    add_sphere((-0.32, 0.14, tz + 0.02), 0.06, mat=gold)
    add_cyl((0.29, 0.16, 0.68), 0.025, 1.18, rot=(0.06, 0, 0), segs=12, mat=wood)
    add_cone((0.29, 0.20, 1.30), 0.05, 0.005, 0.20, segs=8, mat=steel)
    add_box((0.35, 0.20, 1.14), (0.16, 0.022, 0.18), mat=steel, bevel=0.006)
    export_glb("halberdier.glb")
    render_portrait("halberdier.png", "#60a5fa", "#0c162b")


def build_skeleton():
    add_pedestal("#6d28d9", "#cbd5e1")
    bone = make_mat("sk_bone", "#e5e7eb", 0.06, 0.58, 30, 0.28)
    dark = make_mat("sk_dark", "#1e1b4b", 0.35, 0.65, 22, 0.3)
    glow = make_mat("sk_glow", "#a855f7", 0.1, 0.15, emission="#c084fc", emission_strength=4.0)
    tz, hz = add_hero_biped(bone, bone, bone, dark, height=0.88, bulk=0.82)
    add_sphere((-0.042, 0.11, hz + 0.015), 0.024, mat=glow)
    add_sphere((0.042, 0.11, hz + 0.015), 0.024, mat=glow)
    add_box((0, 0.10, hz - 0.07), (0.11, 0.07, 0.06), mat=bone, bevel=0.012)
    add_cyl((-0.26, 0.11, tz), 0.18, 0.045, rot=(math.pi / 2, 0, 0.25), segs=12, mat=dark)
    add_box((0.25, 0.30, tz + 0.20), (0.042, 0.46, 0.065), rot=(0.6, 0, 0), mat=bone, bevel=0.008)
    export_glb("skeleton.glb")
    render_portrait("skeleton.png", "#a855f7", "#140e24")


def build_centaur():
    add_pedestal("#16a34a", "#fbbf24")
    fur = make_mat("ct_fur", "#7c3f1c", 0.05, 0.78, 35, 0.35)
    skin = make_mat("ct_skin", "#e2b285", 0.05, 0.58, 22, 0.1)
    green = make_mat("ct_green", "#15803d", 0.2, 0.52, 24, 0.2)
    steel = make_mat("ct_steel", "#cbd5e1", 0.85, 0.26, 26, 0.1)
    add_box((0, -0.04, 0.43), (0.31, 0.60, 0.25), mat=fur, bevel=0.06)
    for sx in (-0.115, 0.115):
        for sy in (-0.25, 0.18):
            add_cyl((sx, sy, 0.22), 0.046, 0.34, segs=12, mat=fur)
    add_cone((0, -0.37, 0.36), 0.055, 0.015, 0.28, rot=(0.8, 0, 0), segs=10, mat=fur)
    add_box((0, 0.17, 0.68), (0.29, 0.19, 0.29), mat=green, bevel=0.03)
    add_sphere((0, 0.17, 0.94), 0.12, mat=skin)
    add_cyl((0.21, 0.23, 0.74), 0.05, 0.28, rot=(-0.7, 0, 0), segs=12, mat=skin)
    add_cyl((0.25, 0.30, 0.78), 0.022, 1.0, rot=(math.pi / 2 - 0.15, 0, 0), segs=10, mat=fur)
    add_cone((0.25, 0.80, 0.86), 0.048, 0.0, 0.18, rot=(-math.pi / 2 + 0.15, 0, 0), segs=8, mat=steel)
    export_glb("centaur.glb")
    render_portrait("centaur.png", "#34d399", "#0d1f16")


def build_imp():
    add_pedestal("#dc2626", "#fb923c")
    red = make_mat("im_red", "#b91c1c", 0.16, 0.45, 28, 0.28)
    fire = make_mat("im_fire", "#fb923c", 0.1, 0.15, emission="#f97316", emission_strength=4.5)
    horn = make_mat("im_horn", "#1f2937", 0.35, 0.45, 22, 0.2)
    tz, hz = add_hero_biped(red, red, red, horn, height=0.70, bulk=0.80)
    add_cone((-0.08, 0.02, hz + 0.13), 0.038, 0.005, 0.19, rot=(0.2, -0.35, 0), segs=10, mat=horn)
    add_cone((0.08, 0.02, hz + 0.13), 0.038, 0.005, 0.19, rot=(0.2, 0.35, 0), segs=10, mat=horn)
    add_sphere((-0.042, 0.105, hz + 0.015), 0.02, mat=fire)
    add_sphere((0.042, 0.105, hz + 0.015), 0.02, mat=fire)
    add_layered_wings(tz + 0.08, -0.10, 0.28, 0.22, horn, red, angle_y=0.45)
    add_sphere((0.23, 0.24, tz + 0.10), 0.095, mat=fire)
    export_glb("imp.glb")
    render_portrait("imp.png", "#f97316", "#220c0c")


def build_griffin():
    add_pedestal("#2563eb", "#fbbf24")
    gold = make_mat("gr_gold", "#c26b0c", 0.22, 0.55, 32, 0.25)
    white = make_mat("gr_white", "#f1f5f9", 0.08, 0.52, 28, 0.2)
    beak = make_mat("gr_beak", "#facc15", 0.45, 0.32, 22, 0.12)
    add_box((0, -0.02, 0.46), (0.31, 0.54, 0.27), mat=gold, bevel=0.06)
    for sx in (-0.115, 0.115):
        for sy in (-0.22, 0.18):
            add_cyl((sx, sy, 0.24), 0.055, 0.33, segs=12, mat=gold)
    add_sphere((0, 0.24, 0.67), 0.17, mat=white)
    add_sphere((0, 0.31, 0.82), 0.125, mat=white)
    add_cone((0, 0.46, 0.80), 0.058, 0.005, 0.18, rot=(-math.pi / 2, 0, 0), segs=8, mat=beak)
    add_layered_wings(0.70, -0.02, 0.48, 0.32, white, gold, angle_y=0.45)
    export_glb("griffin.glb")
    render_portrait("griffin.png", "#fbbf24", "#101b2d")


def build_elf():
    add_pedestal("#16a34a", "#fde047")
    green = make_mat("el_green", "#15803d", 0.15, 0.52, 26, 0.22)
    gold = make_mat("el_gold", "#facc15", 0.78, 0.26, 26, 0.1)
    skin = make_mat("el_skin", "#f1cda0", 0.05, 0.52, 20, 0.08)
    wood = make_mat("el_wood", "#854d0e", 0.08, 0.68, 34, 0.3)
    tz, hz = add_hero_biped(green, green, skin, gold, height=0.90, bulk=0.84)
    add_cone((0, -0.04, hz + 0.08), 0.13, 0.03, 0.18, rot=(-0.25, 0, 0), segs=12, mat=gold)
    add_box((0, -0.14, tz - 0.04), (0.30, 0.05, 0.50), rot=(0.15, 0, 0), mat=green, bevel=0.015)
    bow = add_torus((0.18, 0.24, tz + 0.06), 0.29, 0.024, rot=(0, math.pi / 2, 0.2), mat=wood)
    bow.scale = (1.0, 0.55, 1.0)
    bpy.ops.object.transform_apply(scale=True)
    export_glb("elf.glb")
    render_portrait("elf.png", "#4ade80", "#0c1f16")


def build_cerberus():
    add_pedestal("#991b1b", "#f59e0b")
    fur = make_mat("cb_fur", "#6b1515", 0.14, 0.62, 34, 0.32)
    eye = make_mat("cb_eye", "#fbbf24", 0.1, 0.15, emission="#f59e0b", emission_strength=4.0)
    add_box((0, -0.02, 0.43), (0.35, 0.58, 0.29), mat=fur, bevel=0.065)
    for sx in (-0.125, 0.125):
        for sy in (-0.22, 0.20):
            add_cyl((sx, sy, 0.21), 0.058, 0.29, segs=12, mat=fur)
    for ox, oy, oz in [(-0.19, 0.31, 0.57), (0.0, 0.37, 0.66), (0.19, 0.31, 0.57)]:
        add_sphere((ox, oy, oz), 0.105, mat=fur)
        add_box((ox, oy + 0.10, oz - 0.02), (0.075, 0.13, 0.065), mat=fur, bevel=0.015)
        add_sphere((ox - 0.032, oy + 0.085, oz + 0.03), 0.019, mat=eye)
        add_sphere((ox + 0.032, oy + 0.085, oz + 0.03), 0.019, mat=eye)
    export_glb("cerberus.glb")
    render_portrait("cerberus.png", "#ef4444", "#210a0a")


def build_zombie():
    add_pedestal("#6d28d9", "#65a30d")
    skin = make_mat("zm_skin", "#4d7c0f", 0.06, 0.78, 32, 0.36)
    rags = make_mat("zm_rags", "#3b0764", 0.08, 0.85, 28, 0.32)
    tz, hz = add_hero_biped(rags, skin, skin, rags, height=0.84, bulk=1.08)
    add_cyl((-0.26, 0.21, tz + 0.05), 0.064, 0.36, rot=(1.2, 0, 0), segs=12, mat=skin)
    add_cyl((0.26, 0.21, tz + 0.05), 0.064, 0.36, rot=(1.2, 0, 0), segs=12, mat=skin)
    export_glb("zombie.glb")
    render_portrait("zombie.png", "#84cc16", "#161124")


def build_crusader():
    add_pedestal("#2563eb", "#f8fafc")
    plate = make_mat("cr_plate", "#e2e8f0", 0.90, 0.20, 32, 0.12)
    tabard = make_mat("cr_tabard", "#1d4ed8", 0.18, 0.52, 24, 0.22)
    gold = make_mat("cr_gold", "#facc15", 0.88, 0.22, 26, 0.08)
    tz, hz = add_hero_biped(tabard, plate, plate, gold, height=0.98, bulk=1.06)
    add_cyl((0, 0, hz + 0.02), 0.14, 0.25, segs=14, mat=plate)
    add_box((0, 0.125, hz + 0.04), (0.145, 0.042, 0.032), mat=gold, bevel=0.006)
    add_box((0, -0.15, tz - 0.05), (0.36, 0.05, 0.60), rot=(0.18, 0, 0), mat=tabard, bevel=0.015)
    add_box((0.26, 0.25, tz + 0.06), (0.085, 0.40, 0.085), mat=gold, bevel=0.012)
    add_box((0.26, 0.35, tz + 0.06), (0.42, 0.052, 0.052), mat=plate, bevel=0.01)
    export_glb("crusader.glb")
    render_portrait("crusader.png", "#93c5fd", "#0e172a")


def build_vampire():
    add_pedestal("#6d28d9", "#ef4444")
    robe = make_mat("vp_robe", "#2e1065", 0.25, 0.48, 26, 0.2)
    cape = make_mat("vp_cape", "#991b1b", 0.2, 0.55, 24, 0.22)
    pale = make_mat("vp_pale", "#e5e7eb", 0.06, 0.52, 22, 0.1)
    eye = make_mat("vp_eye", "#ef4444", 0.1, 0.15, emission="#ef4444", emission_strength=4.5)
    tz, hz = add_hero_biped(robe, robe, pale, cape, height=0.98, bulk=0.94)
    add_cone((0, -0.12, tz + 0.22), 0.32, 0.14, 0.30, rot=(0.25, 0, 0), segs=14, mat=cape)
    add_box((0, -0.15, tz - 0.06), (0.40, 0.05, 0.64), rot=(0.16, 0, 0), mat=cape, bevel=0.015)
    add_sphere((-0.042, 0.11, hz + 0.02), 0.021, mat=eye)
    add_sphere((0.042, 0.11, hz + 0.02), 0.021, mat=eye)
    add_cyl((0.26, 0.28, tz + 0.10), 0.019, 0.62, rot=(1.0, 0, 0), segs=10, mat=pale)
    export_glb("vampire.glb")
    render_portrait("vampire.png", "#f43f5e", "#1a0b1f")


def build_treant():
    add_pedestal("#16a34a", "#a3e635")
    bark = make_mat("tr_bark", "#3f2e21", 0.04, 0.90, 38, 0.45)
    leaf = make_mat("tr_leaf", "#15803d", 0.06, 0.68, 30, 0.35)
    eye = make_mat("tr_eye", "#bef264", 0.1, 0.15, emission="#a3e635", emission_strength=4.0)
    add_cyl((0, 0, 0.50), 0.25, 0.80, segs=14, mat=bark)
    for a in range(4):
        ang = a * math.pi / 2 + 0.4
        add_cone((math.cos(ang) * 0.23, math.sin(ang) * 0.23, 0.22), 0.085, 0.04, 0.32,
                 rot=(math.sin(ang) * 0.3, -math.cos(ang) * 0.3, 0), segs=10, mat=bark)
    add_cyl((-0.31, 0.08, 0.66), 0.085, 0.48, rot=(0.4, 0.65, 0), segs=10, mat=bark)
    add_cyl((0.31, 0.08, 0.66), 0.085, 0.48, rot=(0.4, -0.65, 0), segs=10, mat=bark)
    add_sphere((0, 0, 1.04), 0.34, scale=(1.1, 0.95, 0.78), mat=leaf)
    add_sphere((-0.25, 0, 0.97), 0.21, mat=leaf)
    add_sphere((0.25, 0, 0.97), 0.21, mat=leaf)
    add_sphere((-0.085, 0.23, 0.70), 0.032, mat=eye)
    add_sphere((0.085, 0.23, 0.70), 0.032, mat=eye)
    export_glb("treant.glb")
    render_portrait("treant.png", "#a3e635", "#0d1b12")


def build_pit_fiend():
    add_pedestal("#dc2626", "#facc15")
    body = make_mat("pf_body", "#7f1d1d", 0.18, 0.48, 30, 0.3)
    gold = make_mat("pf_gold", "#facc15", 0.85, 0.25, 24, 0.12)
    fire = make_mat("pf_fire", "#f97316", 0.1, 0.15, emission="#fb923c", emission_strength=4.5)
    tz, hz = add_hero_biped(body, body, body, gold, height=1.04, bulk=1.22)
    add_cone((-0.15, 0.02, hz + 0.15), 0.055, 0.01, 0.28, rot=(0.15, -0.65, 0), segs=10, mat=gold)
    add_cone((0.15, 0.02, hz + 0.15), 0.055, 0.01, 0.28, rot=(0.15, 0.65, 0), segs=10, mat=gold)
    add_box((0.35, 0.27, tz + 0.12), (0.065, 0.60, 0.105), rot=(0.45, 0, 0), mat=fire, bevel=0.012)
    export_glb("pit_fiend.glb")
    render_portrait("pit_fiend.png", "#fb923c", "#240c0a")


def build_lich():
    add_pedestal("#6d28d9", "#22d3ee")
    robe = make_mat("lc_robe", "#1e1b4b", 0.32, 0.48, 28, 0.22)
    bone = make_mat("lc_bone", "#e2e8f0", 0.08, 0.52, 28, 0.22)
    cyan = make_mat("lc_cyan", "#22d3ee", 0.1, 0.12, emission="#22d3ee", emission_strength=5.0)
    gold = make_mat("lc_gold", "#facc15", 0.85, 0.24, 24, 0.1)
    add_cone((0, 0, 0.56), 0.29, 0.135, 0.90, segs=18, mat=robe)
    add_sphere((0, 0, 1.07), 0.135, mat=bone)
    add_sphere((-0.044, 0.115, 1.08), 0.026, mat=cyan)
    add_sphere((0.044, 0.115, 1.08), 0.026, mat=cyan)
    add_cone((0, 0, 1.23), 0.115, 0.15, 0.15, segs=8, mat=gold)
    add_cyl((0.29, 0.14, 0.70), 0.028, 1.12, segs=12, mat=gold)
    add_sphere((0.29, 0.14, 1.30), 0.10, mat=cyan)
    export_glb("lich.glb")
    render_portrait("lich.png", "#22d3ee", "#0f0d24")


def build_emerald_dragon():
    add_pedestal("#059669", "#6ee7b7")
    scale_m = make_mat("ed_scale", "#047857", 0.55, 0.30, 42, 0.35)
    belly = make_mat("ed_belly", "#6ee7b7", 0.28, 0.38, 30, 0.18)
    wing_m = make_mat("ed_wing", "#065f46", 0.30, 0.42, 32, 0.25)
    add_sphere((0, -0.04, 0.53), 0.27, scale=(0.90, 1.38, 0.80), mat=scale_m)
    for sx in (-0.16, 0.16):
        for sy in (-0.22, 0.18):
            add_cyl((sx, sy, 0.25), 0.062, 0.34, segs=12, mat=scale_m)
    add_cyl((0, 0.25, 0.78), 0.098, 0.38, rot=(-0.45, 0, 0), segs=14, mat=scale_m)
    add_box((0, 0.40, 0.96), (0.19, 0.34, 0.16), mat=scale_m, bevel=0.03)
    add_cone((-0.075, 0.31, 1.09), 0.032, 0.008, 0.20, rot=(-0.6, -0.2, 0), segs=8, mat=belly)
    add_cone((0.075, 0.31, 1.09), 0.032, 0.008, 0.20, rot=(-0.6, 0.2, 0), segs=8, mat=belly)
    add_layered_wings(0.78, -0.04, 0.58, 0.40, wing_m, belly, angle_y=0.48)
    add_cone((0, -0.46, 0.36), 0.095, 0.015, 0.50, rot=(1.1, 0, 0), segs=12, mat=scale_m)
    export_glb("emerald_dragon.glb")
    render_portrait("emerald_dragon.png", "#34d399", "#071f17")


def build_angel():
    add_pedestal("#2563eb", "#fef08a")
    gold = make_mat("ag_gold", "#facc15", 0.90, 0.22, 26, 0.1)
    white = make_mat("ag_white", "#f8fafc", 0.12, 0.38, 28, 0.15)
    blade = make_mat("ag_blade", "#38bdf8", 0.4, 0.12, emission="#38bdf8", emission_strength=4.5)
    skin = make_mat("ag_skin", "#f5cfa0", 0.05, 0.52, 20, 0.06)
    tz, hz = add_hero_biped(white, gold, skin, gold, height=1.08, bulk=1.02, z0=0.22)
    add_torus((0, 0, hz + 0.24), 0.19, 0.024, mat=gold)
    add_layered_wings(tz + 0.16, -0.10, 0.60, 0.46, white, gold, angle_y=0.50)
    add_box((0.31, 0.23, tz + 0.25), (0.048, 0.085, 0.76), rot=(0.25, 0, 0), mat=blade, bevel=0.01)
    add_box((0.31, 0.16, tz - 0.02), (0.24, 0.062, 0.062), rot=(0.25, 0, 0), mat=gold, bevel=0.012)
    export_glb("angel.glb")
    render_portrait("angel.png", "#fde047", "#0e1a33")


def build_archdevil():
    add_pedestal("#dc2626", "#ef4444")
    armor = make_mat("ad_armor", "#3b0a0a", 0.68, 0.28, 32, 0.2)
    red = make_mat("ad_red", "#ef4444", 0.2, 0.15, emission="#ef4444", emission_strength=4.5)
    horn = make_mat("ad_horn", "#111827", 0.48, 0.34, 24, 0.18)
    tz, hz = add_hero_biped(armor, armor, armor, horn, height=1.10, bulk=1.15)
    add_cone((-0.145, 0.0, hz + 0.19), 0.058, 0.008, 0.36, rot=(0.1, -0.45, 0), segs=10, mat=horn)
    add_cone((0.145, 0.0, hz + 0.19), 0.058, 0.008, 0.36, rot=(0.1, 0.45, 0), segs=10, mat=horn)
    add_layered_wings(tz + 0.14, -0.12, 0.58, 0.44, horn, armor, angle_y=0.50)
    add_cyl((0.33, 0.18, 0.76), 0.028, 1.28, rot=(0.12, 0, 0), segs=12, mat=horn)
    add_box((0.16, 0.33, 1.34), (0.48, 0.042, 0.15), rot=(0, 0.2, 0.2), mat=red, bevel=0.01)
    export_glb("archdevil.glb")
    render_portrait("archdevil.png", "#ef4444", "#1c0606")


BUILDERS = [
    build_halberdier,
    build_skeleton,
    build_centaur,
    build_imp,
    build_griffin,
    build_elf,
    build_cerberus,
    build_zombie,
    build_crusader,
    build_vampire,
    build_treant,
    build_pit_fiend,
    build_lich,
    build_emerald_dragon,
    build_angel,
    build_archdevil,
]


def main():
    for fn in BUILDERS:
        clear_scene()
        fn()
    print(f"DONE_ALL: {len(BUILDERS)} GLBs + Cycles RTX portraits generated!", flush=True)


if __name__ == "__main__":
    main()
