"""
Arcana Tactics - Local GPU AI Portrait Generator (RTX 2080 Ti, DreamShaper XL Turbo)
Crisp <60-token prompts (zero CLIP truncation!) with exact creature subjects first.
"""
import os
import torch
from diffusers import AutoPipelineForText2Image, DPMSolverMultistepScheduler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
PORTRAITS_DIR = os.path.join(PROJECT_ROOT, "client", "public", "portraits")

MODEL_ID = "Lykon/dreamshaper-xl-v2-turbo"

NEG_HUMAN = (
    "cropped, cut off feet, two bows, sword, axe, text, watermark, frame, blurry, cartoon, deformed"
)
NEG_BEAST = (
    "human, humanoid, warrior, knight, sword, armor man, cropped, cut off, text, watermark, blurry, cartoon"
)

PROMPTS = {
    "archmage": (
        "full body elder wizard archmage in royal blue and white fur robes, long white beard, "
        "holding a tall glowing sapphire crystal magic staff, casting blue arcane spell, "
        "dark fantasy photorealistic concept art, dramatic rim light, solid dark slate studio background",
        NEG_HUMAN,
        896,
        1152,
        771,
    ),
    "unicorn": (
        "full body majestic white unicorn stallion horse, long glowing spiral horn on forehead, "
        "silver elven horse barding, rearing on hind legs, flowing mane and tail, "
        "dark fantasy photorealistic creature art, emerald gold rim light, solid dark studio background",
        NEG_BEAST,
        1024,
        1024,
        882,
    ),
    "medusa": (
        "full body medusa gorgon archer with writhing green snakes for hair and long coiled green serpent tail "
        "instead of legs, aiming a single curved bow with glowing arrow, dark violet armor, "
        "dark fantasy photorealistic concept art, rim light, solid dark studio background",
        NEG_HUMAN,
        896,
        1152,
        993,
    ),
    "ghost_dragon": (
        "full body giant undead skeletal bone dragon creature, four-legged winged reptile, "
        "glowing spectral cyan-green ghostly fire inside ribcage and tattered spirit wings, horned dragon skull, "
        "dark fantasy photorealistic monster art, solid dark obsidian studio background",
        NEG_BEAST,
        1152,
        896,
        664,
    ),
}


def main():
    pipe = AutoPipelineForText2Image.from_pretrained(
        MODEL_ID,
        dtype=torch.float16,
        variant="fp16",
    )
    pipe.scheduler = DPMSolverMultistepScheduler.from_config(pipe.scheduler.config, use_karras_sigmas=True)
    pipe = pipe.to("cuda")
    pipe.enable_attention_slicing()

    for cid, (prompt, neg, w, h, seed) in PROMPTS.items():
        out_path = os.path.join(PORTRAITS_DIR, f"{cid}.png")
        gen = torch.Generator(device="cuda").manual_seed(seed)
        img = pipe(
            prompt=prompt,
            negative_prompt=neg,
            width=w,
            height=h,
            num_inference_steps=10,
            guidance_scale=2.5,
            generator=gen,
        ).images[0]
        img.thumbnail((768, 768))
        img.save(out_path)
        print(f"REFINED_OK: {cid} ({img.size[0]}x{img.size[1]})", flush=True)


if __name__ == "__main__":
    main()
