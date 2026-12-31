#!/usr/bin/env python3
"""Recorta o cartão impresso da página A4, marca EXEMPLO e grava WebP otimizado."""
import sys
from PIL import Image, ImageDraw, ImageFont

src, dest, lang = sys.argv[1], sys.argv[2], sys.argv[3]
LABEL = {
    "pt": "EXEMPLO FICTÍCIO — não é um cartão real",
    "en": "FICTIONAL EXAMPLE — not a real card",
    "fr": "EXEMPLE FICTIF — ceci n’est pas une vraie carte",
}[lang]

im = Image.open(src).convert("RGB")
pix = im.load()
w, h = im.size
# O PDF imprime o cartão a preto sobre fundo branco, na zona superior da página.
minx, miny, maxx, maxy = w, h, 0, 0
for y in range(h):
    for x in range(w):
        r, g, b = pix[x, y]
        if r < 250 or g < 250 or b < 250:
            if x < minx: minx = x
            if y < miny: miny = y
            if x > maxx: maxx = x
            if y > maxy: maxy = y
if maxx <= minx or maxy <= miny:
    raise SystemExit("cartão não encontrado na página")
pad = 18
minx = max(0, minx - pad)
miny = max(0, miny - pad)
maxx = min(w - 1, maxx + pad)
maxy = min(h - 1, maxy + pad)
card = im.crop((minx, miny, maxx + 1, maxy + 1))

banner_h = 44
out = Image.new("RGB", (card.width, card.height + banner_h), "#0F2A44")
out.paste(card, (0, banner_h))
draw = ImageDraw.Draw(out)
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 18)
except OSError:
    font = ImageFont.load_default()
text = LABEL
bbox = draw.textbbox((0, 0), text, font=font)
tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
draw.text(((out.width - tw) / 2, (banner_h - th) / 2 - 1), text, fill="#E8B44C", font=font)

# Largura máxima útil no telemóvel, sem perder leitura das palavras.
max_w = 900
if out.width > max_w:
    nh = round(out.height * max_w / out.width)
    out = out.resize((max_w, nh), Image.Resampling.LANCZOS)

out.save(dest, "WEBP", quality=72, method=6)
