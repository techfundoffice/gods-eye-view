from pathlib import Path
import re

html_path = Path("index.html")
css_path = Path("style.css")
html = html_path.read_text()

m = re.search(
    r'    <div id="left-hermes-live-row"[\s\S]*?</div>\n',
    html,
)
if not m:
    raise SystemExit("hermes row not found")
hermes_block = m.group(0)
html2 = html[: m.start()] + html[m.end() :]

anchor = '  <div id="left-panel-stack">\n    <nav id="left-yt-chrome"'
if anchor not in html2:
    raise SystemExit("anchor missing after extract")

insert = (
    '  <div id="left-panel-stack">\n'
    '    <!-- Hermes Live: pinned under circular icon row, above Ask YouTube (outside clipped #left-yt-chrome) -->\n'
    + hermes_block
    + '    <nav id="left-yt-chrome"'
)
html3 = html2.replace(anchor, insert, 1)

if html3.count('id="left-hermes-live-row"') != 1:
    raise SystemExit("expected exactly one hermes row")
if html3.find('id="left-hermes-live-row"') >= html3.find('id="left-yt-chrome"'):
    raise SystemExit("hermes must precede left-yt-chrome")
chrome_start = html3.find('<nav id="left-yt-chrome"')
chrome_end = html3.find("</nav>", chrome_start)
if "left-hermes-live-row" in html3[chrome_start:chrome_end]:
    raise SystemExit("hermes still inside left-yt-chrome")

html_path.write_text(html3)
print("HTML OK")

css = css_path.read_text()
marker = "/* === GEV_HERMES_LIVE_PIN_UNDER_ICONS_V1 === */"
end = "/* === /GEV_HERMES_LIVE_PIN_UNDER_ICONS_V1 === */"
if marker in css:
    a = css.find(marker)
    b = css.find(end)
    if b < 0:
        raise SystemExit("end marker missing")
    css = css[:a] + css[b + len(end) :].lstrip("\n")

block = """
/* === GEV_HERMES_LIVE_PIN_UNDER_ICONS_V1 ===
   Pin Hermes Live Start/Stop under circular icon row (#top-center-actions),
   above Ask YouTube. Outside #left-yt-chrome so max-height:4.85rem cannot clip it.
   Also collapse dead black pad above the icon row (flush under tickers). */
#left-panel-stack {
  top: var(--gev-top-chrome-height, 4rem) !important;
  padding-top: 0 !important;
  margin-top: 0 !important;
}
#left-panel-stack > #top-center-actions {
  order: -40 !important;
  margin: 0 0 0.15rem !important;
  padding: 0.1rem 0.25rem !important;
  min-height: 0 !important;
}
#left-panel-stack > #left-hermes-live-row,
#left-hermes-live-row.left-yt-row-hermes-live {
  order: -35 !important;
  position: relative !important;
  inset: auto !important;
  display: flex !important;
  flex-wrap: wrap !important;
  align-items: center !important;
  gap: 6px !important;
  flex: 0 0 auto !important;
  width: 100% !important;
  max-width: 100% !important;
  min-height: 0 !important;
  max-height: none !important;
  height: auto !important;
  margin: 0 0 0.25rem !important;
  padding: 7px 8px !important;
  box-sizing: border-box !important;
  overflow: visible !important;
  z-index: 10 !important;
  pointer-events: auto !important;
  border: 1px solid rgba(120, 220, 255, 0.55) !important;
  border-radius: 8px !important;
  background: rgba(0, 40, 70, 0.92) !important;
  box-shadow: 0 0 0 1px rgba(0, 212, 255, 0.18), 0 2px 10px rgba(0, 0, 0, 0.45) !important;
}
#left-hermes-live-row .left-hermes-live-label,
#left-panel-stack > #left-hermes-live-row .left-hermes-live-label {
  flex: 1 1 100% !important;
  font-size: 10px !important;
  font-weight: 700 !important;
  letter-spacing: 0.35px !important;
  text-transform: none !important;
  color: #e8f7ff !important;
  font-family: var(--font-mono, ui-monospace, monospace) !important;
  line-height: 1.25 !important;
  white-space: normal !important;
}
#left-hermes-live-row .left-hermes-live-btn,
#left-panel-stack > #left-hermes-live-row .left-hermes-live-btn {
  min-width: 58px !important;
  padding: 5px 10px !important;
  font-size: 11px !important;
  font-weight: 700 !important;
  line-height: 1.2 !important;
  cursor: pointer !important;
  pointer-events: auto !important;
  color: #041018 !important;
  background: #7af0ff !important;
  border: 1px solid #b7fbff !important;
  border-radius: 5px !important;
}
#left-hermes-live-row .left-hermes-live-btn.scene-btn-danger,
#left-panel-stack > #left-hermes-live-row #left-hermes-live-stop {
  color: #fff !important;
  background: #c62828 !important;
  border-color: #ff8a80 !important;
}
#left-hermes-live-row .left-hermes-live-btn:disabled {
  opacity: 0.45 !important;
  cursor: not-allowed !important;
}
#left-hermes-live-row .left-hermes-live-status,
#left-panel-stack > #left-hermes-live-row .left-hermes-live-status {
  margin-left: auto !important;
  font-size: 9px !important;
  letter-spacing: 0.5px !important;
  font-family: var(--font-mono, ui-monospace, monospace) !important;
  color: #d0ecff !important;
  padding: 3px 7px !important;
  border-radius: 4px !important;
  background: rgba(8, 24, 40, 0.75) !important;
  border: 1px solid rgba(120, 200, 255, 0.35) !important;
  max-width: 88px !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
}
#left-hermes-live-row .left-hermes-live-status[data-state="active"],
#left-hermes-live-row.is-live .left-hermes-live-status {
  color: #7dffb0 !important;
  border-color: rgba(80, 220, 140, 0.55) !important;
}
#left-hermes-live-row .left-hermes-live-status.warn,
#left-hermes-live-row .left-hermes-live-status[data-state="error"],
#left-hermes-live-row .left-hermes-live-status[data-state="missing"] {
  color: #ffb070 !important;
  border-color: rgba(220, 140, 80, 0.55) !important;
}
#left-hermes-live-row.is-live {
  box-shadow: inset 0 0 0 1px rgba(80, 220, 140, 0.35), 0 0 12px rgba(0, 212, 255, 0.25) !important;
}
#left-panel-stack > #left-yt-chrome,
#left-panel-stack > nav.left-yt-chrome {
  order: -30 !important;
  margin-top: 0 !important;
}
#left-panel-stack > #left-nav-autoscroll-bar {
  order: -20 !important;
}
/* === /GEV_HERMES_LIVE_PIN_UNDER_ICONS_V1 === */
"""

css_path.write_text(css.rstrip() + "\n" + block)
print("CSS OK")

Path("index.html").touch()
Path("style.css").touch()
Path("src/leftHermesLiveBroadcast.js").touch()
print("touched for HMR")
