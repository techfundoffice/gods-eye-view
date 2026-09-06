# GEV owner live chat

`GEV_OWNER_CHAT_POST` controls finalized Cloudy assistant bubble delivery to the verified owner YouTube live chat. It is enabled by default; set it to `0`, `false`, or `off` and restart the preview to kill posting.

The queue is mounted at `/api/hermes/owner-live-chat` and reports `off`, `ready`, `posting`, `posted`, `quota`, `no-live`, or `error` through `/api/hermes/owner-live-chat/status`. It paces messages at roughly 10 seconds and chunks each YouTube message to 200 characters or fewer.

Posting requires an active homepage-chat binding with a real Data API `liveChatId` and the existing writable `@cloudcomputerai` OAuth authorization. InnerTube-only fallback bindings intentionally remain `no-live`.
