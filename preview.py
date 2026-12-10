"""Serve the inventory on loopback and open it in the default browser."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import webbrowser


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    revision = json.loads((root / "data/catalog.json").read_bytes())["catalog_revision"].split("|", 1)[0].strip()
    handler = partial(SimpleHTTPRequestHandler, directory=str(root))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/#site-check"
        print(f"Climate-Hazard Dataset Inventory {revision}\n{url}\nClose with Ctrl+C.", flush=True)
        webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
