"""CSP probe for the VM only (bell VM proof, docs/evidence/bell-mute shots 50 and 51): a pywebview (WebView2) page
with the HUD page's exact policy frames one mock four ways (srcdoc, data:, blob:, a loopback page sent with its own
policy header). Each mock styles itself, tries a script and a remote image; the screendump shows which frames load and
what applies. With --frame-src the page's policy gains only frame-src for the loopback mock origin.

    pythonw cspprobe.py [--frame-src]"""
import sys
import http.server
import json
import socketserver
import threading
from pathlib import Path

import webview

HERE = Path(__file__).parent
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'none'; base-uri 'none'; "
       "form-action 'none'")  # synapse_hud/pages/hud.html, unchanged.
if "--frame-src" in sys.argv:
    CSP += "; frame-src http://127.0.0.1:8899"
MOCK = ("<body style=\"margin:0;background:#c00;color:#fff;font:18px sans-serif\"><style>b{color:#ff0}</style>"
        "<b>{label}: styled</b><img src=https://example.com/x.png alt=remote-img><script>document.body.append(' SCRIPT RAN')</script></body>")
(HERE / "index.html").write_text(
    f"<!doctype html><meta charset=utf-8><meta http-equiv=\"Content-Security-Policy\" content=\"{CSP}\">"
    "<link rel=stylesheet href=probe.css><div id=out></div><script src=probe.js></script>", encoding="utf-8")
(HERE / "probe.css").write_text("body{background:#222;color:#eee;font:16px sans-serif}"
                                "iframe{display:block;width:560px;height:60px;margin:6px;border:1px solid #888}",
                                encoding="utf-8")
(HERE / "probe.js").write_text("""
var MOCK = %s;
function add(label, set) {
  var p = document.createElement('div'); p.textContent = label; document.getElementById('out').appendChild(p);
  var f = document.createElement('iframe'); f.setAttribute('sandbox', ''); set(f, MOCK.replace('{label}', label));
  document.getElementById('out').appendChild(f);
}
add('srcdoc', function (f, h) { f.srcdoc = h; });
add('data', function (f, h) { f.src = 'data:text/html;base64,' + btoa(h); });
add('blob', function (f, h) { f.src = URL.createObjectURL(new Blob([h], {type: 'text/html'})); });
add('loopback', function (f) { f.src = 'http://127.0.0.1:8899/mock'; });
""" % json.dumps(MOCK), encoding="utf-8")


class Mock(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = MOCK.replace("{label}", "loopback").encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; "
                                                    "form-action 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)


server = socketserver.TCPServer(("127.0.0.1", 8899), Mock)
threading.Thread(target=server.serve_forever, daemon=True).start()
webview.create_window("CSP probe" + (" + frame-src" if "--frame-src" in sys.argv else ""), url=str(HERE / "index.html"), x=40, y=60, width=640, height=420)
webview.start(gui="edgechromium", private_mode=True)
