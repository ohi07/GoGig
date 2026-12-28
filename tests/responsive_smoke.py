"""Optional Chromium QA: requires Python playwright and installed Chromium."""
import os, json, time, tempfile, subprocess, socket, base64
from pathlib import Path
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix="gogig-ui-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = dict(os.environ, PORT=str(port), HOST="127.0.0.1", PAYMENT_MODE="demo",
               GOGIG_DB_FILE=f"{temp}/db.json", GOGIG_UPLOAD_DIR=f"{temp}/uploads",
               REDIS_URL="", ADMIN_EMAIL="admin@example.test", ADMIN_PASSWORD="qa-password-123")
    subprocess.run(["node", "admin.js"], cwd=root/"backend", env=env, check=True, capture_output=True)
    server = subprocess.Popen(["node", "server.js"], cwd=root/"backend", env=env,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                if urlopen(origin+"/api/jobs", timeout=1).status == 200: break
            except OSError: pass
            time.sleep(.1)
        def call(method, path, user=None, body=None):
            headers={"Authorization":"Bearer "+user["token"]} if user else {}
            if body is not None: headers["Content-Type"]="application/json"
            with urlopen(Request(origin+path,data=json.dumps(body).encode() if body is not None else None,method=method,headers=headers),timeout=5) as response:
                return json.load(response)
        buyer=call("POST","/api/auth/register",body={"name":"QA Client","email":"buyer@example.test","password":"qa-password-123","role":"client"})
        seller=call("POST","/api/auth/register",body={"name":"QA Freelancer","email":"seller@example.test","password":"qa-password-123","role":"freelancer"})
        admin=call("POST","/api/auth/login",body={"email":"admin@example.test","password":"qa-password-123"})
        img="data:image/webp;base64,"+base64.b64encode((root/"frontend/public/images/workspace-sm.webp").read_bytes()).decode()
        job=call("POST","/api/jobs",buyer,{"title":"Build a responsive marketplace website","description":"Example description "*12,"budget":100,"currency":"USD","imageBase64":img})
        open_job=call("POST","/api/jobs",buyer,{"title":"Design a new dashboard","description":"A fresh project","budget":100,"currency":"USD","imageBase64":img})
        # Populate feed and job list so Load more can be exercised.
        for i in range(26):
            call("POST","/api/jobs",buyer,{"title":f"Sample project {i}","description":"Example project","budget":100,"currency":"USD"})
        proposal=call("POST",f"/api/jobs/{job['id']}/proposals",seller,{"coverLetter":"I can help","amount":100,"currency":"USD"})
        call("PUT",f"/api/jobs/{job['id']}/proposals/{proposal['id']}/accept",buyer)
        post=call("POST","/api/posts",buyer,{"content":"Community update "*12,"imageBase64":img})
        ticket=call("POST","/api/tickets",buyer,{"subject":"Order support","message":"Please help."})
        call("POST",f"/api/dm/{seller['user']['id']}/messages",buyer,{"text":"Hello!"})
        paths=[
            ("/",None),("/login",None),("/signup",None),("/explore",None),("/gigs",None),
            (f"/gigs/{open_job['id']}",seller),("/gigs/create",buyer),("/dashboard",buyer),
            ("/dashboard",seller),(f"/chat/{job['id']}",buyer),(f"/dm/{seller['user']['id']}",buyer),
            (f"/profile/{buyer['user']['id']}",buyer),(f"/posts/{post['id']}",buyer),("/admin",admin),
            ("/inbox",buyer),("/notifications",seller),("/orders",buyer),(f"/orders/{job['id']}",buyer),
            ("/tickets",buyer),(f"/tickets/{ticket['id']}",buyer)]
        results=[]
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.getenv("CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
            for route, user in paths:
                label = route.replace(job['id'],'JOB').replace(open_job['id'],'OPEN_JOB').replace(post['id'],'POST').replace(ticket['id'],'TICKET').replace(buyer['user']['id'],'CLIENT').replace(seller['user']['id'],'FREELANCER')
                for width in [320, 375, 768, 1024, 1440]:
                    context=browser.new_context(viewport={"width":width,"height":850},reduced_motion="reduce")
                    if user: context.add_init_script("localStorage.setItem('token', "+json.dumps(user["token"])+")")
                    page=context.new_page()
                    errors=[]
                    page.on("pageerror",lambda e: errors.append(str(e)))
                    page.goto(origin+route,wait_until="domcontentloaded")
                    page.wait_for_timeout(450)
                    # all real pages should render a non-empty main region
                    metrics=page.evaluate("""() => ({width:document.documentElement.scrollWidth, viewport:innerWidth, text:document.querySelector('main')?.innerText||'', loading:!!document.querySelector('.skeleton-card')})""")
                    overflow=metrics["width"]-width
                    results.append((label,user["user"]["role"] if user else "guest",width,overflow,errors,metrics["loading"]))
                    if overflow>1 or errors or not metrics["text"] or metrics["loading"]:
                        print("ISSUE", label,width,overflow,errors,metrics["text"][:100],flush=True)
                    context.close()
            # Explicit interaction checks for debouncing and rollback.
            context=browser.new_context(viewport={"width":375,"height":900})
            context.add_init_script("localStorage.setItem('token', "+json.dumps(buyer["token"])+")")
            page=context.new_page()
            page.goto(origin+"/explore")
            page.get_by_role("button",name="Load more jobs").wait_for()
            page.get_by_role("button",name="Load more jobs").click()
            page.get_by_text("Sample project 25",exact=True).wait_for()
            seen=[]
            page.on("request",lambda req: seen.append(req.url) if "/api/jobs?q=" in req.url else None)
            search=page.get_by_role("searchbox",name="Search jobs")
            search.press_sequentially("dashboard",delay=30)
            page.wait_for_timeout(700)
            assert len(seen)==1,seen
            page.get_by_text("Design a new dashboard",exact=True).wait_for()
            button=page.get_by_role("button",name="Toggle heart reaction").first
            page.route("**/api/posts/*/react",lambda route: route.fulfill(status=500,content_type="application/json",body='{"error":"QA simulated failure"}'))
            button.click()
            page.get_by_role("alert").filter(has_text="Reaction could not be saved").wait_for()
            assert button.get_attribute("aria-pressed")=="false"
            context.close(); browser.close()
        bad=[row for row in results if row[3]>1 or row[4] or row[5]]
        print(f"Responsive checks: {len(results)}; problematic: {len(bad)}; interaction tests: load more, debounce, reaction rollback passed")
        for row in bad: print(row)
        assert not bad
    finally:
        server.terminate(); server.wait(timeout=10)
