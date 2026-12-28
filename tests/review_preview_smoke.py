"""Check the Vercel review-only build without touching any marketplace data."""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

build = Path(os.environ["PREVIEW_DIST"])
routes = ["/", "/privacy-policy", "/terms-and-conditions", "/cookie-policy", "/refund-policy", "/contact", "/signup", "/orders"]
assert (build / "index.html").is_file()
assert not (build / "images").exists()

class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if urlsplit(self.path).path in routes:
            self.path = "/index.html"
        super().do_GET()
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(build)))
threading.Thread(target=server.serve_forever, daemon=True).start()
origin = f"http://127.0.0.1:{server.server_port}"
try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"), args=["--no-sandbox"])
        context = browser.new_context(viewport={"width": 320, "height": 850}, reduced_motion="reduce")
        page = context.new_page()
        api_calls = []
        page.on("request", lambda req: api_calls.append(req.url) if "/api/" in req.url else None)
        for route in routes:
            response = page.goto(origin + route)
            assert response.status == 200
            page.get_by_role("heading", level=1).wait_for()
            assert page.get_by_text("Read-only legal review preview", exact=True).is_visible()
            assert page.locator("input, textarea, select, form").count() == 0
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
            assert page.evaluate("localStorage.getItem('token') === null")
        assert not api_calls, api_calls
        assert page.request.get(origin + "/api/jobs").status == 404
        browser.close()
    print(f"Read-only preview: {len(routes)} routes passed at 320 px; no forms, tokens or API requests; API 404.")
finally:
    server.shutdown()
