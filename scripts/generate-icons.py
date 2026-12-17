#!/usr/bin/env python3
"""Generate SyncWave PWA and Android launcher assets from repository-root icon.png."""
from pathlib import Path
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
SOURCE=ROOT/'icon.png'
if not SOURCE.exists(): raise SystemExit('Missing root icon.png')
im=Image.open(SOURCE).convert('RGBA')
def save(name,size):
    im.resize((size,size),Image.Resampling.LANCZOS).save(ROOT/name,optimize=True)
save('favicon.png',48);save('icon-192.png',192);save('icon-512.png',512);save('apple-touch-icon.png',180)
assets=ROOT/'assets';assets.mkdir(exist_ok=True);im.save(assets/'icon.png',optimize=True)
print('Generated favicon, PWA icons and assets/icon.png')
