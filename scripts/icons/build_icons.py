"""Regenerate the desktop icons from the two branding SVGs."""

from io import BytesIO
from pathlib import Path
from shutil import copyfile
from struct import pack

from PIL import Image
from resvg_py import svg_to_bytes

ROOT = Path(__file__).resolve().parents[2]
BRANDING = ROOT / "assets/branding"
ICO = ROOT / "apps/jarvis_ui/windows/runner/resources/app_icon.ico"
ICO_SIZES = (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)
PNG_SIZES = (16, 32, 48, 64, 128, 256, 512)


def render(size):
    source = BRANDING / ("jarvis-icon-small.svg" if size <= 24 else "jarvis-icon.svg")
    png = svg_to_bytes(svg_path=str(source), width=size * 4, height=size * 4)
    with Image.open(BytesIO(png)) as image:
        return image.convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)


def icon_frame(image):
    # Older System.Drawing versions misread small PNG frames as raw pixels.
    size = image.width
    stream = BytesIO()
    if size == 256:
        image.save(stream, "PNG")
        return stream.getvalue()

    image.save(stream, "DIB")
    # The DIB height includes the bottom-up, DWORD-aligned 1-bit AND mask.
    stream.seek(8)
    stream.write(pack("<I", size * 2))
    mask = image.getchannel("A").point(lambda alpha: 255 if alpha == 0 else 0, "1")
    stride = ((size + 31) // 32) * 4
    return stream.getvalue() + mask.tobytes("raw", "1", stride, -1)


def write_ico(images):
    frames = [icon_frame(images[size]) for size in ICO_SIZES]
    offset = 6 + 16 * len(frames)
    with ICO.open("wb") as output:
        output.write(pack("<HHH", 0, 1, len(frames)))
        for size, frame in zip(ICO_SIZES, frames):
            side = size % 256  # ICO encodes 256 as zero.
            output.write(pack("<BBBBHHII", side, side, 0, 0, 1, 32, len(frame), offset))
            offset += len(frame)
        output.writelines(frames)


def main():
    images = {size: render(size) for size in sorted(set(ICO_SIZES + PNG_SIZES))}
    (BRANDING / "png").mkdir(exist_ok=True)
    for size in PNG_SIZES:
        images[size].save(BRANDING / f"png/jarvis-{size}.png")

    write_ico(images)
    copyfile(ICO, ROOT / "packaging/windows/installer-icon.ico")


if __name__ == "__main__":
    main()
