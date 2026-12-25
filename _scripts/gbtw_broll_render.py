#!/usr/bin/env python3
"""Burn one text bubble onto a B-roll clip: 1080x1920, 10 seconds, no sound.

Usage: python3 _scripts/gbtw_broll_render.py clip.mp4 "On-screen text" out.mp4 [--top]
Needs ffmpeg and Pillow. The font is in _social/fonts/.
"""
import os, subprocess, sys, tempfile
from PIL import Image, ImageDraw, ImageFont

FONT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_social", "fonts", "Poppins-Bold.woff")

def main():
    clip, text, out = sys.argv[1:4]
    top = 0.17 if "--top" in sys.argv else 0.66
    font = ImageFont.truetype(FONT, 52)
    img = Image.new("RGBA", (1080, 1920), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    lines, cur = [], ""
    for w in text.split():
        t = (cur + " " + w).strip()
        if d.textlength(t, font=font) > 820 and cur:
            lines.append(cur); cur = w
        else:
            cur = t
    lines.append(cur)
    lh = 74
    bw = int(max(d.textlength(l, font=font) for l in lines)) + 100
    bh = lh * len(lines) + 80
    x, y = (1080 - bw) // 2, int(1920 * top)
    d.rounded_rectangle([x, y, x + bw, y + bh], radius=44, fill=(255, 255, 255, 245))
    for i, l in enumerate(lines):
        d.text((540, y + 40 + i * lh + lh // 2), l, font=font, fill=(28, 28, 28, 255), anchor="mm")
    with tempfile.TemporaryDirectory() as tmp:
        png = os.path.join(tmp, "bubble.png")
        img.save(png)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-stream_loop", "-1", "-i", clip, "-i", png,
            "-filter_complex", "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30[v];[v][1:v]overlay=0:0,format=yuv420p",
            "-t", "10", "-an", "-c:v", "libx264", "-crf", "21", "-movflags", "+faststart", out], check=True)

if __name__ == "__main__":
    main()
