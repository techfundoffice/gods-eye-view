---
name: Vite build completion
description: How to distinguish a completed production bundle from this workspace's lingering build process.
---

In this workspace, a Vite production build can finish writing `dist/` and print its successful `✓ built in …` marker while the process remains open on a lingering handle.

**Why:** Re-running the build does not resolve the open handle and turns a valid bundle into repeated shell timeouts.

**How to apply:** For verification, capture the build log, require the explicit success marker and generated artifacts, then stop the lingering wrapper. A timeout before the success marker is still a failure.