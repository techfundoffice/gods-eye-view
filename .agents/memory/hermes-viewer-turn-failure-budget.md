---
name: Hermes viewer-turn failure budget
description: Prevent YouTube viewer turns from remaining indefinitely in the WORKING state when Hermes or its provider fails.
---

Hermes viewer turns must preserve machine-readable provider failures and share a bounded response budget with the safe fallback.

**Why:** A structured authentication error was coerced to `[object Object]`, so the identity-failure detector missed it and the viewer saw WORKING without a useful reply.

**How to apply:** Recursively extract nested provider messages before classifying failures. Keep the Hermes attempt and fallback individually bounded so their combined wait stays finite, while retaining the immutable channel conversation ID.