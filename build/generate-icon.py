from PIL import Image, ImageDraw, ImageFont, ImageFilter

SIZE = 512
SS = 2  # supersample for crisp edges
W = SIZE * SS

def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))

def rounded_mask(size, box, radius):
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle(box, radius=radius, fill=255)
    return mask

# Gradient tile
grad = Image.new("RGB", (W, W))
px = grad.load()
c1 = (10, 132, 255)    # #0A84FF tvOS blue
c2 = (94, 92, 230)     # #5E5CE6 indigo
c3 = (28, 42, 122)     # deep indigo base
for y in range(W):
    for x in range(W):
        t = (x / (W - 1) * 0.55 + y / (W - 1) * 0.45)
        if t < 0.62:
            color = lerp(c1, c2, t / 0.62)
        else:
            color = lerp(c2, c3, (t - 0.62) / 0.38)
        px[x, y] = color

icon = Image.new("RGBA", (W, W), (0, 0, 0, 0))
box = (int(W * 0.055), int(W * 0.055), int(W * 0.945), int(W * 0.945))
radius = int(W * 0.225)
mask = rounded_mask(W, box, radius)

# Soft outer drop shadow
shadow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
sd = ImageDraw.Draw(shadow)
sd.rounded_rectangle((box[0], box[1] + int(W * 0.012), box[2], box[3] + int(W * 0.012)), radius=radius, fill=(0, 0, 0, 110))
shadow = shadow.filter(ImageFilter.GaussianBlur(int(W * 0.018)))
icon.alpha_composite(shadow)

# Tile with mask
tile = Image.new("RGBA", (W, W), (0, 0, 0, 0))
tile.paste(grad, (0, 0), mask)
icon.alpha_composite(tile)

# Top glass sheen
sheen = Image.new("RGBA", (W, W), (0, 0, 0, 0))
sp = sheen.load()
for y in range(W):
    if y > int(W * 0.52):
        break
    alpha = int(46 * (1 - y / (W * 0.52)) ** 1.6)
    for x in range(W):
        sp[x, y] = (255, 255, 255, alpha)
sheen_masked = Image.new("RGBA", (W, W), (0, 0, 0, 0))
sheen_masked.paste(sheen, (0, 0), mask)
icon.alpha_composite(sheen_masked)

# Inner hairline border
border = Image.new("RGBA", (W, W), (0, 0, 0, 0))
bd = ImageDraw.Draw(border)
inset = int(W * 0.012)
bd.rounded_rectangle((box[0] + inset, box[1] + inset, box[2] - inset, box[3] - inset),
                     radius=radius - inset, outline=(255, 255, 255, 70), width=max(2, int(W * 0.006)))
icon.alpha_composite(border)

# White W with soft shadow
font_path = r"C:\Windows\Fonts\seguibl.ttf"
font = ImageFont.truetype(font_path, int(W * 0.60))
text = "W"
dummy = ImageDraw.Draw(Image.new("RGBA", (W, W)))
bbox = dummy.textbbox((0, 0), text, font=font)
tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
tx = (W - tw) / 2 - bbox[0]
ty = (W - th) / 2 - bbox[1] - int(W * 0.008)

txt_shadow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
tsd = ImageDraw.Draw(txt_shadow)
tsd.text((tx, ty + int(W * 0.018)), text, font=font, fill=(4, 10, 40, 115))
txt_shadow = txt_shadow.filter(ImageFilter.GaussianBlur(int(W * 0.014)))
icon.alpha_composite(txt_shadow)

txt_layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
td = ImageDraw.Draw(txt_layer)
td.text((tx, ty), text, font=font, fill=(255, 255, 255, 255))
icon.alpha_composite(txt_layer)

# Small play-triangle mark at bottom-right, tvOS-style glass chip
chip_r = int(W * 0.105)
cx = int(W * 0.755)
cy = int(W * 0.755)
chip = Image.new("RGBA", (W, W), (0, 0, 0, 0))
cd = ImageDraw.Draw(chip)
cd.ellipse((cx - chip_r, cy - chip_r, cx + chip_r, cy + chip_r), fill=(10, 14, 28, 155))
cd.ellipse((cx - chip_r, cy - chip_r, cx + chip_r, cy + chip_r), outline=(255, 255, 255, 110), width=max(2, int(W * 0.007)))
# play triangle centered in chip, nudged right
tri_h = int(chip_r * 0.82)
tri_w = int(chip_r * 0.72)
trix = cx - int(tri_w * 0.28)
cd.polygon([
    (trix - tri_w // 2, cy - tri_h // 2),
    (trix - tri_w // 2, cy + tri_h // 2),
    (trix + tri_w // 2, cy),
], fill=(255, 255, 255, 245))
icon.alpha_composite(chip)

# Downsample to 512
out = icon.resize((SIZE, SIZE), Image.LANCZOS)
out.save(r"C:\Users\logan\OneDrive\Documents\WillStream\build\icon.png")
out.save(r"C:\Users\logan\OneDrive\Documents\WillStream\build\icon.ico",
         format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("saved icon.png and icon.ico")
