"""
Arcana Tactics - AI Background Removal (rembg) + Depth/Normal Map Generator
Produces pixel-perfect RGBA cutouts and PBR tangent-space normal + height maps
for all 24 Nano Banana fantasy creature portraits inside client/public/portraits/.
"""
import os
import sys

DEPS = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".pydeps")
if DEPS not in sys.path:
    sys.path.insert(0, DEPS)

import numpy as np
from PIL import Image
from rembg import remove, new_session
from scipy.ndimage import gaussian_filter

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
PORTRAITS_DIR = os.path.join(PROJECT_ROOT, "client", "public", "portraits")
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
os.makedirs(TEX_DIR, exist_ok=True)

ALL_IDS = [
    "halberdier",
    "skeleton",
    "centaur",
    "imp",
    "gremlin",
    "harpy",
    "marksman",
    "zombie",
    "elf",
    "cerberus",
    "golem",
    "beholder",
    "griffin",
    "vampire",
    "treant",
    "magog",
    "archmage",
    "minotaur",
    "crusader",
    "lich",
    "unicorn",
    "pit_fiend",
    "genie",
    "medusa",
    "angel",
    "ghost_dragon",
    "emerald_dragon",
    "archdevil",
    "titan",
    "black_dragon",
]


def build_normal_and_height(rgba_arr, norm_path, height_path):
    rgb = rgba_arr[:, :, :3].astype(np.float32) / 255.0
    alpha = rgba_arr[:, :, 3].astype(np.float32) / 255.0
    luma = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    # Smooth rounded silhouette dome + crisp surface relief detail
    dome_wide = gaussian_filter(alpha, sigma=14.0)
    dome_mid = gaussian_filter(alpha, sigma=4.5)
    detail = gaussian_filter(luma, sigma=0.8) * alpha
    height = np.clip(dome_wide * 0.42 + dome_mid * 0.26 + detail * 0.32, 0.0, 1.0)

    Image.fromarray((height * 255).astype(np.uint8), mode="L").save(height_path)

    p = np.pad(height, 1, mode="edge")
    gx = (p[:-2, 2:] + 2 * p[1:-1, 2:] + p[2:, 2:]) - (p[:-2, :-2] + 2 * p[1:-1, :-2] + p[2:, :-2])
    gy = (p[2:, :-2] + 2 * p[2:, 1:-1] + p[2:, 2:]) - (p[:-2, :-2] + 2 * p[:-2, 1:-1] + p[:-2, 2:])
    strength = 4.5
    nx = -gx * strength
    ny = gy * strength
    nz = np.ones_like(nx)
    nlen = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
    n_rgb = np.dstack([
        (nx / nlen) * 0.5 + 0.5,
        (ny / nlen) * 0.5 + 0.5,
        (nz / nlen) * 0.5 + 0.5,
    ])
    Image.fromarray((np.clip(n_rgb, 0, 1) * 255).astype(np.uint8), mode="RGB").save(norm_path)


def main():
    force = "--force" in sys.argv
    print("Loading rembg session (u2net)...", flush=True)
    session = new_session("u2net")
    processed = 0
    for cid in ALL_IDS:
        src = os.path.join(PORTRAITS_DIR, f"{cid}.png")
        cut_path = os.path.join(TEX_DIR, f"cut_{cid}.png")
        norm_path = os.path.join(TEX_DIR, f"norm_{cid}.png")
        height_path = os.path.join(TEX_DIR, f"height_{cid}.png")
        if not os.path.exists(src):
            print(f"SKIP_MISSING: {cid}", flush=True)
            continue
        if (
            not force
            and os.path.exists(cut_path)
            and os.path.exists(norm_path)
            and os.path.exists(height_path)
            and os.path.getmtime(cut_path) >= os.path.getmtime(src)
        ):
            print(f"CACHED_OK: {cid}", flush=True)
            continue
        im = Image.open(src).convert("RGBA")
        im.thumbnail((512, 512), Image.Resampling.LANCZOS)
        orig_arr = np.array(im, dtype=np.uint8)
        cut = remove(im, session=session, post_process_mask=True)
        arr = np.array(cut, dtype=np.uint8)

        # Rescue thin glowing staffs, flames & arms that u2net sometimes clips against dark studio backdrops
        if cid == "archmage":
            orig_rgb = orig_arr[:, :, :3].astype(np.float32) / 255.0
            h_i, w_i = orig_rgb.shape[:2]
            corners = np.concatenate([
                orig_rgb[:16, :16].reshape(-1, 3),
                orig_rgb[:16, -16:].reshape(-1, 3),
            ], axis=0)
            bg_c = np.median(corners, axis=0)
            dist = np.linalg.norm(orig_rgb - bg_c[None, None, :], axis=2)
            y_grid = np.linspace(0, 1, h_i)[:, None]
            rescue = (dist > 0.15) & (y_grid < 0.96)
            rescue_soft = gaussian_filter(rescue.astype(np.float32), sigma=0.7)
            rescued_alpha = np.clip((rescue_soft - 0.25) / 0.55, 0.0, 1.0) * 255.0
            arr[:, :, :3] = orig_arr[:, :, :3]
            arr[:, :, 3] = np.maximum(arr[:, :, 3], rescued_alpha.astype(np.uint8))
        elif cid == "magog":
            orig_rgb = orig_arr[:, :, :3].astype(np.float32) / 255.0
            # Rescue ONLY warm orange/gold flames & demon arms (high R-B saturation), never neutral grey background!
            warmth = orig_rgb[:, :, 0] - orig_rgb[:, :, 2]
            luma = 0.299 * orig_rgb[:, :, 0] + 0.587 * orig_rgb[:, :, 1] + 0.114 * orig_rgb[:, :, 2]
            rescue = (warmth > 0.16) & (luma > 0.18)
            rescue_soft = gaussian_filter(rescue.astype(np.float32), sigma=0.8)
            rescued_alpha = np.clip((rescue_soft - 0.22) / 0.55, 0.0, 1.0) * 255.0
            arr[:, :, :3] = orig_arr[:, :, :3]
            arr[:, :, 3] = np.maximum(arr[:, :, 3], rescued_alpha.astype(np.uint8))

        rgb_f = arr[:, :, :3].astype(np.float32) / 255.0
        rgb_f = np.clip(np.power(rgb_f, 0.95) * 1.05, 0.0, 1.0)
        arr[:, :, :3] = (rgb_f * 255).astype(np.uint8)
        alpha = arr[:, :, 3]
        alpha[alpha < 20] = 0
        arr[:, :, 3] = alpha

        Image.fromarray(arr, mode="RGBA").save(cut_path)
        build_normal_and_height(arr, norm_path, height_path)
        processed += 1
        print(f"MATTED_OK: {cid} ({arr.shape[1]}x{arr.shape[0]})", flush=True)
    print(f"ALL_CUTOUTS_DONE (newly matted: {processed})", flush=True)


if __name__ == "__main__":
    main()
