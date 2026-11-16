"""strip.py VM OUT.png [N] [X Y]: N QEMU screendumps of the bell about 0.5 s apart (crop 64x64 around X,Y, default the
bell at 448,50), enlarged side by side into OUT.png; prints how many frames differ pixel for pixel. Runs on linux-host."""
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from PIL import Image

vm, out = sys.argv[1], sys.argv[2]
n = int(sys.argv[3]) if len(sys.argv) > 3 else 10
x, y = (int(sys.argv[4]), int(sys.argv[5])) if len(sys.argv) > 5 else (448, 50)
here = Path(__file__).resolve().parent
frames = []
with tempfile.TemporaryDirectory() as d:
    for i in range(n):
        p = Path(d) / f"{i}.png"
        subprocess.run(["python3", str(here / "qshot.py"), vm, str(p)], check=True, stdout=subprocess.DEVNULL,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        frames.append(Image.open(p).convert("RGB").crop((x - 32, y - 32, x + 32, y + 32)).copy())
        time.sleep(0.5)
distinct = []
for f in frames:
    if not any(f.tobytes() == g.tobytes() for g in distinct):
        distinct.append(f)
sheet = Image.new("RGB", (n * 192, 192))
for i, f in enumerate(frames):
    sheet.paste(f.resize((192, 192)), (i * 192, 0))
sheet.save(out)
print(f"{n} frames, {len(distinct)} distinct")
