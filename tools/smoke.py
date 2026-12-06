"""Headless check on an emulated tablet and phone: python tools/smoke.py [outdir]

Serves src/ on localhost, then taps, multi-touches, switches views, plays the
demo and reloads offline through the service worker.
"""

import functools
import http.server
import os
import sys
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src")
OUT = sys.argv[1] if len(sys.argv) > 1 else "."
PORT = 8091

handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
handler.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{PORT}/"

COUNT_JS = """() => { const S = window.__app; S._hits = {bass:0, melody:0, drums:0, hand:0};
  const orig = S.engine.onNote; S.engine.onNote = (i, info) => { S._hits[i]++; orig(i, info); }; }"""


_cdp = {}


def touch(page, points, kind):
    cdp = _cdp.get(id(page)) or _cdp.setdefault(id(page), page.context.new_cdp_session(page))
    cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y, "id": i} for i, (x, y) in enumerate(points)]})


def center(page, sel):
    b = page.locator(sel).bounding_box()
    return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2


errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])

    # ------------------------------------------------------------ tablet
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=2, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(URL)
    page.wait_for_selector("#handpan button")
    page.screenshot(path=f"{OUT}/t0-start.png")
    page.tap("#startBtn")
    page.wait_for_function("window.__app.ctx && window.__app.ctx.state === 'running'")
    assert page.is_hidden("#startOverlay")
    page.evaluate(COUNT_JS)

    # two fingers at once: handpan ding + drum pad 1
    a, b = center(page, "#handpan button.ding"), center(page, "#pads button[data-i='0']")
    touch(page, [a, b], "touchStart"); time.sleep(0.05); touch(page, [], "touchEnd")
    # a finger sliding across three keys plays three notes
    k0, k1, k2 = (center(page, f"#keys .w:nth-child({i})") for i in (1, 2, 3))
    touch(page, [k0], "touchStart")
    for pt in (k1, k2):
        time.sleep(0.05)
        touch(page, [pt], "touchMove")
    time.sleep(0.05); touch(page, [], "touchEnd")
    time.sleep(0.3)
    hits = page.evaluate("window.__app._hits")
    print("touch hits", hits)
    assert hits["hand"] >= 1 and hits["drums"] >= 1 and hits["melody"] >= 3, hits

    page.tap("#demoBtn"); time.sleep(2.2)
    page.screenshot(path=f"{OUT}/t1-play.png")
    for v in ("studio", "sound", "viz", "setup"):
        page.tap(f".tabs button[data-view={v}]"); time.sleep(0.9)
        page.screenshot(path=f"{OUT}/t-{v}.png")
    # a knob drag on the Sound view
    page.tap(".tabs button[data-view=sound]")
    page.tap("#card-melody .presets button:nth-child(4)")   # Pad
    print("after preset tap:", page.evaluate("window.__app.state.melody.preset"))
    x, y = center(page, "#card-bass .dialw >> nth=0")
    touch(page, [(x, y)], "touchStart"); touch(page, [(x, y - 60)], "touchMove"); touch(page, [], "touchEnd")
    assert page.evaluate("window.__app.state.bass.tone") > 0.6
    page.locator("#card-bass .presets button:nth-child(2)").dispatch_event("click")   # Acid
    print("after knob then preset:", page.evaluate("window.__app.state.bass.preset"))
    page.tap("#demoBtn")
    time.sleep(0.6)

    # advanced page: every instrument renders, a knob drag changes a real parameter
    page.tap(".tabs button[data-view=sound]")
    page.tap("#soundMode button[data-mode=advanced]")
    for inst in ("melody", "drums", "hand", "master", "bass"):
        page.tap(f"#advInst button[data-inst={inst}]"); time.sleep(0.15)
    page.select_option("#advPanel .sec-filter select", "lp24")
    x, y = center(page, "#advPanel .sec-filter .dialw >> nth=0")
    touch(page, [(x, y)], "touchStart"); touch(page, [(x, y + 80)], "touchMove"); touch(page, [], "touchEnd")
    adv = page.evaluate("window.__app.state.bass.adv")
    assert adv["fltType"] == "lp24" and adv["cutoff"] < 2400, adv
    page.screenshot(path=f"{OUT}/t-advanced.png")
    page.tap("#soundMode button[data-mode=basic]")

    # visualizer: every mode draws without errors
    page.tap(".tabs button[data-view=viz]")
    for m in page.evaluate("VIZ_MODES.map(m => m[0])"):
        page.tap(f"#vizModes button[data-mode={m}]"); time.sleep(0.25)

    # studio: play, draw a note, record from MIDI, undo
    page.tap(".tabs button[data-view=studio]"); time.sleep(0.3)
    page.tap("#stTracks .trow[data-i='2']")
    n0 = page.evaluate("Studio.song().tracks[2].notes.length")
    bb = page.locator("#stRoll").bounding_box()
    page.tap("#stRoll", position={"x": bb["width"] * 0.6, "y": bb["height"] * 0.45})
    assert page.evaluate("Studio.song().tracks[2].notes.length") == n0 + 1
    page.tap("#stUndo")
    assert page.evaluate("Studio.song().tracks[2].notes.length") == n0
    page.evaluate("Studio.song().countIn = false")
    page.tap("#stRec"); time.sleep(0.3)
    page.evaluate("handleMidi([0x90, 40, 100])"); time.sleep(0.3); page.evaluate("handleMidi([0x80, 40, 0])")
    page.tap("#stStop"); time.sleep(0.2)
    assert page.evaluate("Studio.song().tracks[1].notes.some(n => n.n === 40 && n.l > 0.2)"), "recording failed"
    page.screenshot(path=f"{OUT}/t-studio.png")

    # offline: reload through the service worker
    page.wait_for_function("navigator.serviceWorker.controller !== null || navigator.serviceWorker.ready.then(() => true)")
    page.reload(); page.wait_for_selector("#handpan button", state="attached"); time.sleep(0.5)
    ctx.set_offline(True)
    page.reload(); page.wait_for_selector("#handpan button", state="attached")
    assert page.evaluate("window.__app.state.melody.preset") == "pad", "state not kept"
    print("offline reload OK, state kept")
    ctx.close()

    # ------------------------------------------------------------- phone
    ctx = browser.new_context(viewport={"width": 412, "height": 915}, device_scale_factor=2.6, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL); page.wait_for_selector("#handpan button")
    page.tap("#startBtn"); time.sleep(0.4)
    page.screenshot(path=f"{OUT}/p-play.png", full_page=True)
    page.tap(".tabs button[data-view=sound]"); time.sleep(0.4)
    page.screenshot(path=f"{OUT}/p-sound.png", full_page=True)
    page.tap(".tabs button[data-view=studio]"); time.sleep(0.4)
    page.screenshot(path=f"{OUT}/p-studio.png")
    browser.close()

srv.shutdown()
errors = [e for e in errors if "MIDI" not in e]
assert not errors, errors
print("smoke OK")
