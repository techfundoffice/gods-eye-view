import re
import urllib.request

html = urllib.request.urlopen("http://127.0.0.1:5000/", timeout=20).read().decode("utf-8", "ignore")
for needle in [
    "ccai-weather-desk-panel",
    "left-ccai-wx-start",
    "left-ccai-wx-speak",
    "CCAI WEATHER DESK",
    "leftCcaiWeatherDesk",
]:
    print(needle, needle in html)

m = re.search(r'src="(/src/main\.js[^"]*)"', html) or re.search(r"src='(/src/main\.js[^']*)'", html)
print("main src", m.group(1) if m else None)
if m:
    js = urllib.request.urlopen("http://127.0.0.1:5000" + m.group(1), timeout=20).read().decode("utf-8", "ignore")
    for n in ["initLeftCcaiWeatherDesk", "leftCcaiWeatherDesk"]:
        print("main.js", n, n in js)

# CSS endpoint if linked
css_m = re.search(r'href="(/style\.css[^"]*)"', html)
print("css href", css_m.group(1) if css_m else None)
if css_m:
    css = urllib.request.urlopen("http://127.0.0.1:5000" + css_m.group(1), timeout=30).read().decode("utf-8", "ignore")
    print("css has left-ccai-wx-status", "left-ccai-wx-status" in css)
