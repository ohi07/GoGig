"""Browser E2E for actual signup APIs using a local-only simulated delivery provider."""
import json, os, secrets, socket, subprocess, tempfile, time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix="gogig-verified-ui-") as tmp:
    folder=Path(tmp)
    # Intercept only the production email provider call, never send externally.
    mock=folder/"fake-mail.cjs"
    mock.write_text("""const fs=require('node:fs');const original=global.fetch;
global.fetch=async(url,options)=>{if(url==='https://api.resend.com/emails'){
const message=JSON.parse(options.body);fs.writeFileSync(process.env.QA_CAPTURE,JSON.stringify({code:message.text.match(/\\b\\d{6}\\b/)[0]}));
return new Response('{}',{status:200});}return original(url,options);};""")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    origin=f"http://127.0.0.1:{port}"
    env=dict(os.environ,PORT=str(port),HOST="127.0.0.1",GOGIG_DB_FILE=str(folder/"db.json"),
             GOGIG_UPLOAD_DIR=str(folder/"uploads"),GOGIG_PUBLIC_TEST="1",GOGIG_REQUIRE_POLICY_ACK="1",
             GOGIG_EMAIL_VERIFICATION="1",RESEND_API_KEY="fixture-only",GOGIG_EMAIL_FROM="verify@example.invalid",
             GOGIG_VERIFICATION_SECRET=secrets.token_hex(32),GOGIG_SUPPORT_EMAIL="support@example.invalid",
             GOGIG_PRIVACY_EMAIL="privacy@example.invalid",QA_CAPTURE=str(folder/"code.json"),
             DATABASE_URL="",VERCEL="",VERCEL_ENV="",REDIS_URL="",PAYMENT_MODE="demo")
    server=subprocess.Popen(["node","-r",str(mock),"server.js"],cwd=root/"backend",env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                if urlopen(origin+"/api/health",timeout=1).status==200:break
            except OSError:time.sleep(.1)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.getenv("CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
            context=browser.new_context(viewport={"width":375,"height":850},reduced_motion="reduce",bypass_csp=bool(os.getenv("AXE_JS")))
            page=context.new_page()
            page.goto(origin+"/signup")
            page.get_by_role("button",name="Send verification code").wait_for()
            page.get_by_label("Display name").fill("Fictional QA user")
            page.get_by_label("Email address",exact=True).fill("qa@example.invalid")
            page.get_by_label("Password (10–128 characters)").fill("qa-password-123")
            page.get_by_role("checkbox").nth(0).check()
            page.get_by_role("checkbox").nth(1).check()
            page.get_by_role("button",name="Send verification code").click()
            page.get_by_role("heading",name="Verify your email").wait_for()
            assert not page.evaluate("localStorage.getItem('token')")
            code=json.loads((folder/"code.json").read_text())["code"]
            page.get_by_label("Verification code").fill("000000" if code!="000000" else "111111")
            page.get_by_role("button",name="Verify and create account").click()
            page.get_by_role("alert").filter(has_text="invalid").wait_for()
            if os.getenv("AXE_JS"):
                page.add_script_tag(path=os.environ["AXE_JS"])
                violations=page.evaluate("""async()=> (await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v=>v.id)""")
                assert not violations,violations
            assert page.evaluate("document.documentElement.scrollWidth")<=375
            page.get_by_label("Verification code").fill(code)
            page.get_by_role("button",name="Verify and create account").click()
            page.get_by_role("heading",name="Dashboard",exact=True).wait_for()
            page.get_by_role("main").get_by_role("link",name="Account settings").click()
            page.get_by_text("Email verified",exact=True).wait_for()
            page.get_by_label("Account type").select_option("freelancer")
            page.get_by_label("Confirm your current password").fill("qa-password-123")
            page.get_by_role("button",name="Change account type").click()
            page.get_by_role("status").filter(has_text="Account type updated").wait_for()
            assert page.get_by_label("Account type").input_value()=="freelancer"
            browser.close()
        print("Verified signup browser: simulated delivery, invalid-code rejection, verified login and role change passed.")
    finally:
        server.terminate();server.wait(timeout=10)
