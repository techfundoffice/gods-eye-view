#!/usr/bin/env python3
from pathlib import Path
import shutil
from datetime import datetime, timezone

stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
root = Path("/home/runner/workspace")
tmp = root / "tmp-ccai-wx-nav"

# Ensure module present
src_mod = tmp / "leftCcaiWeatherDesk.js"
dst_mod = root / "src" / "leftCcaiWeatherDesk.js"
shutil.copy2(src_mod, dst_mod)
print("module", dst_mod, "bytes", dst_mod.stat().st_size)

# main.js
main = root / "src" / "main.js"
m = main.read_text()
if "initLeftCcaiWeatherDesk" not in m:
    bak_m = root / "src" / f"main.js.bak-ccai-wx-leftnav-{stamp}"
    shutil.copy2(main, bak_m)
    imp_old = "import { initLeftYtChrome } from './leftYtChrome.js';"
    imp_new = imp_old + "\nimport { initLeftCcaiWeatherDesk } from './leftCcaiWeatherDesk.js';"
    if imp_old not in m:
        # soft search
        for i, line in enumerate(m.splitlines(), 1):
            if "leftYtChrome" in line and "import" in line:
                print("FOUND import at", i, repr(line))
        raise SystemExit("main import needle missing")
    m = m.replace(imp_old, imp_new, 1)
    call = "    try { initLeftYtChrome(document); } catch (err) { console.warn('[left-yt-chrome]', err); }\n"
    call_add = (
        call
        + "    try { initLeftCcaiWeatherDesk(document); } catch (err) { console.warn('[left-ccai-weather-desk]', err); }\n"
    )
    count = m.count(call)
    if count < 1:
        raise SystemExit("main initLeftYtChrome call missing")
    m = m.replace(call, call_add)
    main.write_text(m)
    print(f"patched main.js sites={count} bak={bak_m.name}")
else:
    print("main.js already wired")

# CSS
css = root / "style.css"
c = css.read_text()
block = (tmp / "ccai-wx-panel.css").read_text()
if "CCAI Weather Desk (home left-rail)" not in c:
    bak_c = root / f"style.css.bak-ccai-wx-leftnav-{stamp}"
    shutil.copy2(css, bak_c)
    css.write_text(c.rstrip() + "\n" + block + "\n")
    print("appended CSS bak=", bak_c.name)
else:
    print("CSS already present")

# ui.js
ui = root / "src" / "ui.js"
u = ui.read_text()
if "ccai-weather-desk-panel" not in u:
    bak_u = root / "src" / f"ui.js.bak-ccai-wx-leftnav-{stamp}"
    shutil.copy2(ui, bak_u)
    u2 = u.replace(
        "  { id: 'scene-panel' },\n  { id: 'global-context-panel' },",
        "  { id: 'scene-panel' },\n  { id: 'ccai-weather-desk-panel' },\n  { id: 'global-context-panel' },",
        1,
    )
    u2 = u2.replace(
        "  'scene-panel',\n  'pp-toggles',",
        "  'scene-panel',\n  'ccai-weather-desk-panel',\n  'pp-toggles',",
        1,
    )
    if u2 == u:
        print("WARN ui.js needles not found")
    else:
        ui.write_text(u2)
        print("patched ui.js bak=", bak_u.name)
else:
    print("ui.js already mentions panel")

# HTML sanity
html = (root / "index.html").read_text()
print("html has panel", "ccai-weather-desk-panel" in html)
print("html has start btn", "left-ccai-wx-start" in html)

checks = [
    ("src/leftCcaiWeatherDesk.js", "initLeftCcaiWeatherDesk"),
    ("index.html", "left-ccai-wx-start"),
    ("src/main.js", "initLeftCcaiWeatherDesk"),
    ("style.css", "left-ccai-wx-status"),
    ("src/ui.js", "ccai-weather-desk-panel"),
]
for path, needle in checks:
    ok = needle in (root / path).read_text()
    print(("OK" if ok else "MISSING"), path, needle)
print("DONE", stamp)
