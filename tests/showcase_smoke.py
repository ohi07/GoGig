"""Verify production showcase after VERCEL_ENV=production node scripts/vercel-build.cjs."""
import functools, http.server, os, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if not Path(self.translate_path(self.path)).is_file() and not self.path.startswith(('/api/', '/uploads/')):
            self.path = '/index.html'
        super().do_GET()
    def log_message(self, *_): pass

server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=root/'frontend/dist'))
threading.Thread(target=server.serve_forever, daemon=True).start()
origin = f'http://127.0.0.1:{server.server_port}'
routes = ['/', '/explore', '/login', '/signup', '/privacy-policy', '/terms-and-conditions', '/cookie-policy', '/refund-policy', '/contact']
checks = 0
try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM', '/usr/bin/chromium'), args=['--no-sandbox'])
        for width in [320, 375, 768, 1024, 1440]:
            context = browser.new_context(viewport={'width': width, 'height': 850}, reduced_motion='reduce')
            page = context.new_page()
            errors, requests = [], []
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.on('request', lambda req: requests.append(req.url) if '/api/' in req.url or '/uploads/' in req.url else None)
            for route in routes:
                page.goto(origin+route, wait_until='networkidle')
                assert page.get_by_role('heading', level=1).count() == 1, route
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), (route, width)
                assert not page.get_by_role('textbox', name='Email address').count(), route
                assert not page.get_by_role('button', name='Create test account').count(), route
                assert not errors and not requests, (route, errors, requests)
                if width == 1024 and os.getenv('AXE_JS'):
                    page.add_script_tag(path=os.environ['AXE_JS'])
                    violations = page.evaluate("async () => (await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v=>v.id)")
                    assert not violations, (route, violations)
                checks += 1
            page.goto(origin+'/explore')
            search = page.get_by_role('searchbox', name='Filter examples')
            search.fill('writing')
            assert page.get_by_role('heading', name='Write a product onboarding guide').is_visible()
            assert not page.get_by_role('heading', name='Build a dashboard prototype').count()
            search.fill('no such example')
            page.get_by_role('button', name='Clear search').click()
            assert page.get_by_role('heading', name='Build a dashboard prototype').is_visible()
            assert page.evaluate("!localStorage.getItem('token')") and not requests
            context.close()
        browser.close()
    print(f'Showcase: {checks} responsive checks, filter and empty-state checks passed; no API/upload requests or auth tokens.')
finally:
    server.shutdown(); server.server_close()
