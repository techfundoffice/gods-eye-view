---
name: Cloudy stop boundary
description: The shutdown contract for the homepage Cloudy STOP control across browser and server runtimes.
---

Cloudy STOP is a global shutdown action, not a browser-only mute. It must stop local conversations and autopilot loops as well as the shared server broadcast, and all automatic startup paths must honor the resulting stop latch.

**Why:** A browser-only STOP displayed “Cloudy stopped” while the server continued reconnecting and feeding slides. The server route was also behind an ADMIN session, so the public homepage button could not complete the shutdown.

**How to apply:** Keep STOP idempotent and callable from the public homepage through a narrowly scoped stop-only route protected against cross-origin form posts. Status polling, watchdogs, delayed work, and remount logic must not clear or bypass the latch; only an explicit start may resume Cloudy.