"""
Arcana Tactics - AI Cutout + Normal Map -> Rigged & Animated Photorealistic Blender 3D Relief Builder
Builds all 24 Heroes of Might and Magic III inspired tabletop miniatures in Blender 5.3.1:
1. Ornate faction-themed stone & gilded brass pedestal (6 factions: Castillo, Necrópolis, Bastión,
   Infierno, Torre, Mazmorra) with glowing rune inlays and 3D environmental details.
2. Sculpted 32x36 3D bas-relief figurine mesh mapped with Nano Banana RGBA art & OpenGL normal map.
3. 5-bone Armature (root, spine, chest, wing_L, wing_R) with smooth analytical vertex weights.
4. 5 glTF skeletal animation clips baked onto NLA tracks:
   - Idle   (60f loop: breathing, stance sway, real 3D wing beats / mystical hover)
   - Walk   (24f loop: bouncy combat march / gallop / flying swoop)
   - Attack (20f one-shot: wind-up -> explosive forward strike lunge + wing flare -> recover)
   - Cast   (30f one-shot: heroic levitation, gather energy, radiant spell burst, descend)
   - Death  (24f one-shot: knockback stagger -> collapse onto pedestal)
5. Exports self-contained skinned & animated GLBs to client/public/models/<id>.glb.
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

# (id, faction_hex, accent_hex, origin, height, hover_offset, anim_profile)
# anim_profile: 'winged' | 'floating' | 'heavy' | 'agile' | 'quadruped' | 'standard'
CREATURES = [
    # Castillo (1g..5g)
    ("halberdier",     "#2563eb", "#e2e8f0", "castillo",   1.28, 0.00, "standard"),
    ("marksman",       "#2563eb", "#fde047", "castillo",   1.26, 0.00, "agile"),
    ("griffin",        "#2563eb", "#fbbf24", "castillo",   1.30, 0.04, "winged"),
    ("crusader",       "#2563eb", "#f8fafc", "castillo",   1.34, 0.00, "heavy"),
    ("angel",          "#2563eb", "#fef08a", "castillo",   1.42, 0.14, "winged"),
    # Necropolis (1g..5g)
    ("skeleton",       "#7c3aed", "#c084fc", "necropolis", 1.24, 0.00, "standard"),
    ("zombie",         "#65a30d", "#a855f7", "necropolis", 1.24, 0.00, "heavy"),
    ("vampire",        "#7c3aed", "#ef4444", "necropolis", 1.32, 0.00, "agile"),
    ("lich",           "#7c3aed", "#22d3ee", "necropolis", 1.34, 0.12, "floating"),
    ("ghost_dragon",   "#7c3aed", "#34d399", "necropolis", 1.42, 0.10, "winged"),
    # Bastion (1g..5g)
    ("centaur",        "#16a34a", "#fbbf24", "bastion",    1.18, 0.00, "quadruped"),
    ("elf",            "#16a34a", "#fde047", "bastion",    1.26, 0.00, "agile"),
    ("treant",         "#15803d", "#a3e635", "bastion",    1.36, 0.00, "heavy"),
    ("unicorn",        "#10b981", "#fef08a", "bastion",    1.28, 0.00, "quadruped"),
    ("emerald_dragon", "#059669", "#6ee7b7", "bastion",    1.42, 0.04, "winged"),
    # Infierno (1g..5g)
    ("imp",            "#dc2626", "#fb923c", "infierno",   1.14, 0.14, "winged"),
    ("cerberus",       "#991b1b", "#f59e0b", "infierno",   1.12, 0.00, "quadruped"),
    ("magog",          "#dc2626", "#f97316", "infierno",   1.28, 0.00, "agile"),
    ("pit_fiend",      "#b91c1c", "#facc15", "infierno",   1.38, 0.00, "heavy"),
    ("archdevil",      "#dc2626", "#ef4444", "infierno",   1.44, 0.04, "winged"),
    # Torre (1g..5g)
    ("gremlin",        "#38bdf8", "#fde68a", "torre",      1.08, 0.00, "agile"),
    ("golem",          "#64748b", "#38bdf8", "torre",      1.32, 0.00, "heavy"),
    ("archmage",       "#2563eb", "#7dd3fc", "torre",      1.32, 0.00, "standard"),
    ("genie",          "#0284c7", "#e0f2fe", "torre",      1.34, 0.14, "floating"),
    ("titan",          "#38bdf8", "#fef08a", "torre",      1.46, 0.00, "heavy"),
    # Mazmorra (1g..5g)
    ("harpy",          "#9333ea", "#f472b6", "mazmorra",   1.22, 0.12, "winged"),
    ("beholder",       "#7e22ce", "#e879f9", "mazmorra",   1.16, 0.16, "floating"),
    ("minotaur",       "#9a3412", "#c084fc", "mazmorra",   1.36, 0.00, "heavy"),
    ("medusa",         "#6b21a8", "#a3e635", "mazmorra",   1.34, 0.00, "agile"),
    ("black_dragon",   "#4c1d95", "#c084fc", "mazmorra",   1.44, 0.04, "winged"),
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
    elif origin == "torre":
        ice_mat = make_pbr_mat("ice_spire", "#bae6fd", metallic=0.35, roughness=0.14,
                               emission="#38bdf8", emission_strength=3.2)
        for a in (0.42, 2.72, 3.56, 5.86):
            bpy.ops.mesh.primitive_cone_add(vertices=5, radius1=0.042, radius2=0.004, depth=0.25,
                                            location=(math.cos(a) * 0.35, math.sin(a) * 0.35, 0.195),
                                            rotation=(math.sin(a) * 0.18, -math.cos(a) * 0.18, 0))
            bpy.context.active_object.data.materials.append(ice_mat)
    elif origin == "mazmorra":
        obs_mat = make_pbr_mat("obsidian_spike", "#1f1235", metallic=0.45, roughness=0.26,
                               emission="#9333ea", emission_strength=2.8)
        for a in (0.48, 2.66, 3.62, 5.80):
            bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0.05, radius2=0.006, depth=0.23,
                                            location=(math.cos(a) * 0.34, math.sin(a) * 0.34, 0.185),
                                            rotation=(-math.sin(a) * 0.22, math.cos(a) * 0.22, 0))
            bpy.context.active_object.data.materials.append(obs_mat)
    else:  # castillo
        pillar_mat = make_pbr_mat("gold_pillar", "#f5c156", metallic=0.9, roughness=0.22)
        for a in (0.38, 2.76, 3.52, 5.90):
            bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.026, depth=0.12,
                                                location=(math.cos(a) * 0.36, math.sin(a) * 0.36, 0.168))
            bpy.context.active_object.data.materials.append(pillar_mat)


def add_rigged_relief_figure(cut_path, norm_path, height_path, creature_height, hover_offset, name, profile):
    cut_img = bpy.data.images.load(cut_path, check_existing=False)
    norm_img = bpy.data.images.load(norm_path, check_existing=False)
    norm_img.colorspace_settings.name = "Non-Color"
    h_img_bl = bpy.data.images.load(height_path, check_existing=False)

    w, h = cut_img.size[0], cut_img.size[1]
    img_aspect = w / h

    alpha = np.array(cut_img.pixels[:], dtype=np.float32).reshape((h, w, 4))[:, :, 3]
    hmap = np.array(h_img_bl.pixels[:], dtype=np.float32).reshape((h, w, 4))[:, :, 0]
    bpy.data.images.remove(h_img_bl)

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

    max_w = 1.84 if profile == "winged" else 1.54
    if fig_w > max_w:
        s = max_w / fig_w
        fig_w *= s
        fig_h *= s

    z_base = 0.115 + hover_offset
    segs_x, segs_y = 32, 36
    mesh = bpy.data.meshes.new(f"mesh_{name}")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    vert_coords_norm = []  # (tu, tv) per vertex index for smooth analytical skinning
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
            depth = float(hmap[py, px]) * 0.088
            y_pos = -depth
            vert = bm.verts.new((x_pos, y_pos, z_pos))
            vert_coords_norm.append((tu, tv))
            row.append((vert, u, v))
        grid.append(row)

    for iy in range(segs_y):
        for ix in range(segs_x):
            v00, u00, w00 = grid[iy][ix]
            v10, u10, w10 = grid[iy][ix + 1]
            v11, u11, w11 = grid[iy + 1][ix + 1]
            v01, u01, w01 = grid[iy + 1][ix]
            try:
                face = bm.faces.new((v00, v10, v11, v01))
                face.smooth = True
                for loop, uv in zip(face.loops, ((u00, w00), (u10, w10), (u11, w11), (u01, w01))):
                    loop[uv_layer].uv = uv
            except ValueError:
                pass

    bm.to_mesh(mesh)
    bm.free()

    # PBR Material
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

    if "Emission Color" in bsdf.inputs:
        nt.links.new(tex_color.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 0.30

    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "DITHERED"
    mat.use_backface_culling = False
    obj.data.materials.append(mat)

    # ===== 5-BONE SKELETAL RIG (Armature) =====
    arm_data = bpy.data.armatures.new(f"Arm_{name}")
    arm_obj = bpy.data.objects.new(f"Rig_{name}", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    def add_bone(bname, head, tail, parent=None):
        b = arm_data.edit_bones.new(bname)
        b.head = head
        b.tail = tail
        b.roll = 0.0
        if parent:
            b.parent = parent
        return b

    z_mid = z_base + fig_h * 0.48
    z_top = z_base + fig_h * 0.96
    z_wing = z_base + fig_h * 0.56
    wing_x = fig_w * 0.19

    b_root = add_bone("root", (0, 0, z_base), (0, 0, z_base + 0.18))
    b_spine = add_bone("spine", (0, 0, z_base + 0.06), (0, 0, z_mid), parent=b_root)
    b_chest = add_bone("chest", (0, 0, z_mid), (0, 0, z_top), parent=b_spine)
    add_bone("wing_L", (-wing_x, 0, z_wing), (-wing_x, 0, z_wing + 0.24), parent=b_chest)
    add_bone("wing_R", (wing_x, 0, z_wing), (wing_x, 0, z_wing + 0.24), parent=b_chest)

    bpy.ops.object.mode_set(mode="OBJECT")

    # Parent mesh to armature + attach ARMATURE modifier
    obj.parent = arm_obj
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj

    # Smooth analytical vertex weights
    vg = {bn: obj.vertex_groups.new(name=bn) for bn in ("root", "spine", "chest", "wing_L", "wing_R")}
    wing_strength = 0.92 if profile == "winged" else 0.72 if profile == "floating" else 0.42
    wing_v_min = 0.22 if profile in ("winged", "floating") else 0.34

    def smoothstep(edge0, edge1, x):
        t = max(0.0, min(1.0, (x - edge0) / max(1e-5, edge1 - edge0)))
        return t * t * (3.0 - 2.0 * t)

    for idx, (tu, tv) in enumerate(vert_coords_norm):
        w_root = 1.0 - smoothstep(0.06, 0.34, tv)
        w_chest = smoothstep(0.36, 0.72, tv)
        w_spine = max(0.0, 1.0 - w_root - w_chest) + 0.15 * (1.0 - abs(tv - 0.45) * 2.0)
        w_spine = max(0.0, w_spine)

        v_mask = smoothstep(wing_v_min, wing_v_min + 0.22, tv)
        w_wl = smoothstep(0.36, 0.12, tu) * v_mask * wing_strength
        w_wr = smoothstep(0.64, 0.88, tu) * v_mask * wing_strength

        # Wings gently take weight from chest/spine
        core_scale = max(0.08, 1.0 - max(w_wl, w_wr))
        w_r = w_root * (1.0 if tv < 0.20 else core_scale)
        w_s = w_spine * core_scale
        w_c = w_chest * core_scale

        total = w_r + w_s + w_c + w_wl + w_wr + 1e-6
        for bn, wval in (("root", w_r), ("spine", w_s), ("chest", w_c), ("wing_L", w_wl), ("wing_R", w_wr)):
            nw = wval / total
            if nw > 0.002:
                vg[bn].add([idx], nw, "REPLACE")

    # ===== BAKE 5 GLTF ANIMATION CLIPS ONTO NLA TRACKS =====
    bake_animations(arm_obj, profile)


def set_pose_key(arm_obj, frame, poses):
    """poses: dict[bone_name -> (loc_xyz, rot_deg_xyz, scale_xyz)]"""
    for bname, (loc, rot_deg, scl) in poses.items():
        pb = arm_obj.pose.bones[bname]
        pb.rotation_mode = "XYZ"
        pb.location = loc
        pb.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        pb.scale = scl
        pb.keyframe_insert(data_path="location", frame=frame)
        pb.keyframe_insert(data_path="rotation_euler", frame=frame)
        pb.keyframe_insert(data_path="scale", frame=frame)


def reset_pose(arm_obj):
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)


def create_clip(arm_obj, clip_name, keyframes_by_frame):
    """Creates a Blender Action, inserts pose keyframes, pushes it to an NLA track."""
    action = bpy.data.actions.new(name=clip_name)
    if not arm_obj.animation_data:
        arm_obj.animation_data_create()
    arm_obj.animation_data.action = action
    reset_pose(arm_obj)
    for frame, poses in keyframes_by_frame:
        set_pose_key(arm_obj, frame, poses)

    # Push to named NLA track for glTF export_animation_mode='NLA_TRACKS'
    track = arm_obj.animation_data.nla_tracks.new()
    track.name = clip_name
    strip = track.strips.new(clip_name, 1, action)
    strip.name = clip_name
    arm_obj.animation_data.action = None
    reset_pose(arm_obj)


def bake_animations(arm_obj, profile):
    bpy.context.scene.render.fps = 30
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="POSE")

    is_winged = profile == "winged"
    is_floating = profile == "floating"
    is_heavy = profile == "heavy"
    is_quad = profile == "quadruped"

    # 1. IDLE (60 frames = 2.0s seamless loop)
    hover_amp = 0.09 if is_floating else (0.055 if is_winged else 0.0)
    wing_flap = 22.0 if is_winged else (14.0 if is_floating else 5.0)
    wing_lift = 10.0 if is_winged else (6.0 if is_floating else 2.5)
    breath = 1.032 if is_heavy else 1.022
    sway = 3.2 if is_floating else (2.4 if not is_heavy else 1.6)

    idle_keys = []
    for f in (1, 16, 31, 46, 61):
        phase = ((f - 1) / 60.0) * math.tau
        s1 = math.sin(phase)
        c1 = math.cos(phase)
        s2 = math.sin(phase * 2.0)  # wings flap twice per idle cycle
        idle_keys.append((f, {
            "root":   ((0.0, hover_amp * s1, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (1.8 * s1, 0.0, sway * c1), (1.0, 1.0 + (breath - 1.0) * 0.5 * s1, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (2.2 * s1, sway * 1.4 * s1, -sway * 0.5 * c1), (1.0 + (breath - 1.0) * s1, 1.0 + (breath - 1.0) * s1, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0,  wing_flap * s2, -wing_lift * s2), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, -wing_flap * s2,  wing_lift * s2), (1.0, 1.0, 1.0)),
        }))
    create_clip(arm_obj, "Idle", idle_keys)

    # 2. WALK (24 frames = 0.8s energetic march / gallop / swoop loop)
    hop = 0.11 if (is_winged or is_floating) else (0.095 if is_quad else (0.055 if is_heavy else 0.08))
    lean_fwd = 12.0 if is_winged else (9.0 if is_quad else 7.5)
    roll = 6.5 if not is_heavy else 4.5
    w_flap = 34.0 if is_winged else (16.0 if is_floating else 9.0)

    walk_keys = []
    for f in (1, 7, 13, 19, 25):
        ph = ((f - 1) / 24.0) * math.tau
        stride = math.sin(ph)
        bounce = abs(math.sin(ph))
        walk_keys.append((f, {
            "root":   ((0.0, hop * bounce, 0.03 * bounce), (lean_fwd * 0.4, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (lean_fwd, 5.0 * stride, roll * stride), (1.0, 1.0 + 0.03 * bounce, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (-3.0 * bounce, -6.0 * stride, -roll * 0.5 * stride), (1.0, 1.0, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0,  w_flap * math.sin(ph), -12.0 * math.sin(ph)), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, -w_flap * math.sin(ph),  12.0 * math.sin(ph)), (1.0, 1.0, 1.0)),
        }))
    create_clip(arm_obj, "Walk", walk_keys)

    # 3. ATTACK (20 frames = 0.67s crisp wind-up -> explosive lunge -> recover)
    strike_w = 38.0 if is_winged else 20.0
    attack_keys = [
        (1, {
            "root":   ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
        }),
        # Wind-up coil back
        (6, {
            "root":   ((0.0, 0.03, -0.10), (-6.0, 0.0, 0.0), (1.04, 0.94, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (-14.0, -16.0, 5.0), (1.0, 0.97, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (-10.0, -18.0, 4.0), (1.02, 1.02, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0,  strike_w, -14.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, -strike_w,  14.0), (1.0, 1.0, 1.0)),
        }),
        # Explosive strike impact!
        (10, {
            "root":   ((0.0, 0.10, 0.28), (12.0, 0.0, 0.0), (0.96, 1.08, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (22.0, 20.0, -6.0), (1.0, 1.05, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (14.0, 22.0, -5.0), (1.08, 1.08, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0, -strike_w * 0.9,  16.0), (1.05, 1.05, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0,  strike_w * 0.9, -16.0), (1.05, 1.05, 1.0)),
        }),
        # Follow-through settle
        (15, {
            "root":   ((0.0, 0.02, 0.06), (3.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (5.0, 6.0, -2.0), (1.0, 1.0, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (4.0, 5.0, 0.0), (1.02, 1.02, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0,  8.0, -4.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, -8.0,  4.0), (1.0, 1.0, 1.0)),
        }),
        (20, {
            "root":   ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
        }),
    ]
    create_clip(arm_obj, "Attack", attack_keys)

    # 4. CAST (30 frames = 1.0s dramatic arcane channel & release)
    cast_w = 42.0 if is_winged else 24.0
    cast_keys = [
        (1, {
            "root":   ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
        }),
        # Gather energy (compress & rise)
        (9, {
            "root":   ((0.0, 0.22, -0.06), (-8.0, 0.0, 0.0), (0.94, 1.06, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (-12.0, 0.0, 0.0), (0.96, 1.04, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (-14.0, 0.0, 0.0), (0.96, 1.06, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0, -cast_w * 0.7,  18.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0,  cast_w * 0.7, -18.0), (1.0, 1.0, 1.0)),
        }),
        # Radiant burst climax!
        (16, {
            "root":   ((0.0, 0.30, 0.14), (8.0, 0.0, 0.0), (1.14, 1.14, 1.1)),
            "spine":  ((0.0, 0.0, 0.0), (16.0, 0.0, 0.0), (1.08, 1.08, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (10.0, 0.0, 0.0), (1.12, 1.12, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0,  cast_w, -20.0), (1.12, 1.12, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, -cast_w,  20.0), (1.12, 1.12, 1.0)),
        }),
        # Descend smoothly
        (24, {
            "root":   ((0.0, 0.08, 0.04), (2.0, 0.0, 0.0), (1.03, 1.03, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (4.0, 0.0, 0.0), (1.02, 1.02, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (2.0, 0.0, 0.0), (1.02, 1.02, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0,  10.0, -5.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, -10.0,  5.0), (1.0, 1.0, 1.0)),
        }),
        (30, {
            "root":   ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
        }),
    ]
    create_clip(arm_obj, "Cast", cast_keys)

    # 5. DEATH (24 frames = 0.8s knockback -> collapse flat onto pedestal)
    death_keys = [
        (1, {
            "root":   ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)),
        }),
        # Stagger recoil
        (7, {
            "root":   ((0.0, 0.06, -0.14), (-20.0, 0.0, 8.0), (1.0, 0.96, 1.0)),
            "spine":  ((0.0, 0.0, 0.0), (-22.0, 14.0, 10.0), (1.0, 0.95, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (-18.0, 10.0, 8.0), (0.98, 0.98, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0,  28.0, -16.0), (1.0, 1.0, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0, -28.0,  16.0), (1.0, 1.0, 1.0)),
        }),
        # Collapse onto stone
        (24, {
            "root":   ((0.0, -0.04, -0.24), (-84.0, 0.0, 12.0), (0.86, 0.86, 0.86)),
            "spine":  ((0.0, 0.0, 0.0), (-10.0, 0.0, 4.0), (0.95, 0.95, 1.0)),
            "chest":  ((0.0, 0.0, 0.0), (-8.0, 0.0, 0.0), (0.95, 0.95, 1.0)),
            "wing_L": ((0.0, 0.0, 0.0), (0.0, -24.0,  22.0), (0.92, 0.92, 1.0)),
            "wing_R": ((0.0, 0.0, 0.0), (0.0,  24.0, -22.0), (0.92, 0.92, 1.0)),
        }),
    ]
    create_clip(arm_obj, "Death", death_keys)
    bpy.ops.object.mode_set(mode="OBJECT")


def export_glb(filename):
    out_path = os.path.join(MODELS_DIR, filename)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
        export_skins=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips=True,
        export_anim_slide_to_zero=True,
    )
    print(f"BUILT_ANIM_GLB: {out_path}", flush=True)


def main():
    built = 0
    for cid, fhex, ahex, origin, h, hover, profile in CREATURES:
        cut_path = os.path.join(TEX_DIR, f"cut_{cid}.png")
        norm_path = os.path.join(TEX_DIR, f"norm_{cid}.png")
        height_path = os.path.join(TEX_DIR, f"height_{cid}.png")
        if not (os.path.exists(cut_path) and os.path.exists(norm_path) and os.path.exists(height_path)):
            print(f"SKIP_MISSING_TEX: {cid}", flush=True)
            continue
        clear_scene()
        add_ornate_pedestal(fhex, ahex, origin)
        add_rigged_relief_figure(cut_path, norm_path, height_path, h, hover, cid, profile)
        export_glb(f"{cid}.glb")
        built += 1
    print(f"DONE_ANIM_RELIEF: {built} rigged & animated Nano Banana 3D GLBs ready!", flush=True)


if __name__ == "__main__":
    main()
