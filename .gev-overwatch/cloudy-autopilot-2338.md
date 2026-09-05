# Cloudy auto-pilot overwatch 2026-09-05 23:38-44 UTC

- Hermes: OK — Nous Portal logged in, model x-ai/grok-4.6 (access exp ~00:21 UTC, refresh yes)
- App: Vite :5000 HTTP 200; hermes dashboard :8000; box-chat ping OK
- Host: killed 3 hung `node --test hermesBoxChat/autoPilotDirector` trees (load was ~14, RAM ~671Mi avail). After kill load ~8-9, ~0.75Gi avail.
- Auto-pilot was RUNNING (ep3 gen1) with variety Auckland/Seoul/Mumbai + surveillance/military/earthquakes BUT every city fly returned ok:false ("Could not lock … — skipping ahead") via query/geocode deferred path.
- Live patch: `src/autoPilotDirector.js` prefer seed lat/lon for overview/street (+ hook coords for Times Square/Eiffel/Shibuya/Golden Gate); backup `autoPilotDirector.js.bak-overwatch-coordfly-2338`; node --check OK; planEpisode test pass.
- Left auto-pilot ON; verifying coord fly via browser.
