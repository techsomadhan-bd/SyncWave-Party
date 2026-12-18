import os
from PIL import Image

src = "icon.png"
if os.path.exists(src):
    img = Image.open(src).convert("RGBA")
    sizes = {
        "mipmap-mdpi": 48,
        "mipmap-hdpi": 72,
        "mipmap-xhdpi": 96,
        "mipmap-xxhdpi": 144,
        "mipmap-xxxhdpi": 192
    }
    for folder, px in sizes.items():
        out_dir = f"app/src/main/res/{folder}"
        os.makedirs(out_dir, exist_ok=True)
        resized = img.resize((px, px), Image.LANCZOS)
        resized.save(f"{out_dir}/ic_launcher.png")
        resized.save(f"{out_dir}/ic_launcher_round.png")
    print("Android icons generated successfully")
