# Jarvis desktop icon

Edit `jarvis-icon.svg` for sizes from 32 px up. The 16, 20 and 24 px
frames use `jarvis-icon-small.svg` to keep the J and ring legible.

From the repository root, use Python 3.11 with Pillow and the resvg Python
bindings. The checked-in assets were built with these versions.

```sh
python -m pip install Pillow==12.2.0 resvg-py==0.5.0
python scripts/icons/build_icons.py
```

Review the small frames at actual size against light and dark backgrounds.
Commit both SVGs, the PNGs in this directory's `png/` folder, and both
generated ICOs together. CI uses these files directly.

The Windows runner and launcher embed
`apps/jarvis_ui/windows/runner/resources/app_icon.ico`. Staging also copies it
to `ui/jarvis.ico` for the tray. Inno Setup uses the identical
`packaging/windows/installer-icon.ico`. The 256 px frame uses PNG compression.
Smaller frames use 32-bit DIBs for Windows Forms compatibility.
Linux installs `png/jarvis-256.png` beside the Flutter executable.
