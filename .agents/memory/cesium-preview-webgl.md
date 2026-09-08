---
name: Cesium preview WebGL
description: Environment-specific behavior when validating the Cesium globe in automated Replit previews.
---

Automated preview or screenshot browsers can report WebGL support while still
failing to provide the capabilities Cesium needs. The app intentionally gates
startup on a usable context with vertex texture fetch support and shows a
compatibility screen when that gate fails.

**Why:** The preview browser may not have a usable GPU-backed WebGL context,
even though a normal user browser can render the globe.

**How to apply:** Treat the compatibility screen as the expected automated
preview result, verify the workflow and HTTP response separately, and validate
the full globe in a GPU-enabled browser.

Controls that do not depend on Cesium must initialize before the WebGL capability
gate rather than inside the 3D startup path.

**Why:** In fallback previews, the Screenshot Player remained visible but its
size controls were inert because its controller never initialized; button focus
looked like an active size even though runtime state never changed.

**How to apply:** Keep globe-independent media and chat initialization outside
the WebGL-gated function, initialize each controller once, and verify interactive
state with computed layout measurements rather than button appearance alone.