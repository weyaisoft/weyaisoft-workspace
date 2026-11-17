"""The drawing engine's pages (ARC-0010): draw.js and draw.css draw every kind from a model built by
synapse_hud/core/drawing.py; hud.html (with hud.js and hud.css) is the live dock window's page, tip.html (with tip.js)
the tooltip window's, menu.html (with menu.js) the menu window's. The render tool draws with the same draw.js and
draw.css."""
from pathlib import Path

PAGES = Path(__file__).resolve().parent
HUD_PAGE = PAGES / "hud.html"
TIP_PAGE = PAGES / "tip.html"
MENU_PAGE = PAGES / "menu.html"
DRAWING_FILES = (PAGES / "draw.js", PAGES / "draw.css")
