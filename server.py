"""Lightweight local server for AgroPulse with clean multi-page routes.

Usage:
    python server.py
Then open http://localhost:8080/login or http://localhost:8080/dashboard
"""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

PORT = 8080
ROOT = Path(__file__).resolve().parent

ROUTES = {
    "/": "/dashboard.html",
    "/dashboard": "/dashboard.html",
    "/login": "/login.html",
    "/risk": "/risk.html",
    "/forecast": "/forecast.html",
    "/hardware": "/hardware.html",
}


class AgroHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        parsed = urlparse(self.path)
        clean_path = parsed.path.rstrip("/") or "/"
        if clean_path in ROUTES:
            target = ROUTES[clean_path]
            self.path = target + (f"?{parsed.query}" if parsed.query else "")
        return super().do_GET()

    def end_headers(self):
        # Prevent stale caching while developing
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), AgroHandler)
    print(f"AgroPulse running at http://localhost:{PORT}/dashboard")
    print(f"Login route:        http://localhost:{PORT}/login")
    print(f"Risk Center route:  http://localhost:{PORT}/risk")
    print(f"Forecast route:     http://localhost:{PORT}/forecast")
    print(f"Hardware route:     http://localhost:{PORT}/hardware")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
        server.server_close()
