---
name: Live-chat reply scoping
description: Safety boundary for durable Cloudy replies queued while YouTube live-chat posting is unavailable.
---

Every durable YouTube reply must carry the originating broadcast identity. Legacy unbound rows and rows from a different broadcast must be quarantined rather than posted.

**Why:** Restoring a writable YouTube connection can otherwise flush old errors or replies into the current broadcast, creating duplicate or misleading live-chat spam.

**How to apply:** Bind rows when enqueuing, compare that identity again immediately before posting, and treat missing or mismatched identities as stale rather than retryable.