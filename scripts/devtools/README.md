# Screenshot harness

Drives the running app against a stand-in device, so screens can be looked at
without hardware. This is how the current README screenshots were made, and it
is worth reaching for whenever a screen changes: it caught the app issuing
requests to `http://undefined/` when the alarm screen became the landing
screen, which no unit test would have noticed.

```bash
# 1. a stand-in device
node scripts/devtools/fake-device.js                       # port 8099
FAKE_DRIFT_SECONDS=-2700 FAKE_PORT=8100 node scripts/devtools/fake-device.js
FAKE_SYNCED=false FAKE_PORT=8101 node scripts/devtools/fake-device.js

# 2. the app
npm start -- --port 4290

# 3. a browser to drive
google-chrome --headless --disable-gpu --no-sandbox \
  --remote-debugging-port=9222 about:blank

# 4. shoot
OUT=/tmp SCHEME=dark HEIGHT=1200 DEVICE=localhost:8099 \
  node scripts/devtools/screenshot.js /tabs/tab2 /tabs/tab1 /tabs/tab3
```

`screenshot.js` seeds the stored device through the page's own origin before
each navigation, because the app reads it from Capacitor Preferences
(`localStorage` on the web) at start-up.

Environment: `ORIGIN` (default `http://localhost:4290`), `DEVICE`
(`localhost:8099`), `OUT` (`.`), `SCHEME` (`dark` or `light`), `HEIGHT` (844 —
raise it to capture a screen taller than a phone).

`fake-device.js` serves `/api/version`, `/api/config`, `/api/status`,
`/api/time`, `/api/led` and `/api/alarm/test` with permissive CORS.
`FAKE_DRIFT_SECONDS` and `FAKE_SYNCED=false` exercise the device-clock
warnings, which are otherwise hard to reach.

Note: renders taller than a real phone viewport can show stray paint artifacts
from the tab bar. Use `HEIGHT=844` when judging appearance.
