# API Simplification Workbook (app side)

## Purpose

The firmware's API is being replaced with a smaller one, and backwards
compatibility is deliberately dropped. This workbook is the app's half of that
change.

It is almost entirely **deletion**. Most of the complexity in
[ledcontrol.service.ts](src/app/services/ledcontrol.service.ts) and the stores
exists to work around API shapes that are going away: a dual write encoding, a
firmware-version probe used as a capability check, a 404 fallback for
`/api/status`, whole-document configuration writes, and a save-then-poll loop
to find out whether a write landed.

Paired document: **[../esp-enlightened/WEB_CONTROL_WORKBOOK.md](../esp-enlightened/WEB_CONTROL_WORKBOOK.md)**
— the firmware half, and the authoritative statement of the contract. Read
together.

Companion: [UX_WORKBOOK.md](UX_WORKBOOK.md), whose findings (`[U*]`) and
firmware companion items (`[F*]`) are referenced here.

## What Changes in the Rules

| `UX_WORKBOOK.md` said | Now |
| --- | --- |
| "The app must keep working against firmware that has none of it" (Firmware Companion Items, compatibility rule) | **Dropped.** The app targets one firmware contract. Mixed versions are unsupported and fail loudly |
| `[F7]` retire the legacy form-urlencoded write path "once the installed base has moved", Phase 7 | Now, in Phase A1. There is no installed base to wait for once the firmware breaks anyway |
| `[F3]`/`[F9]`/`[F10]`/`[F11]` are additive; degrade on 404 | Required. No capability probes, no 404 fallbacks |
| `[F1]` accept both padded and unpadded times "for at least one release" | Padded `HH:MM` only |
| Token sent on writes; reads work without it | **If the device has a token, every request needs it.** Including reads |
| A version mismatch surfaces as a bare `401`/`404` | `/api/status` reports `ApiVersion`; the app checks it once per device and says so plainly |
| No sensor readings in the app | A compact sensor strip, fed by a new `Sensors` block in `/api/status` |

## The Contract

Authoritative version lives in the firmware workbook; this is what the app
codes against.

**Auth.** When the device has a token, `X-Authorization` is required on every
`/api/*` request and `/restart`. Reads included. No token configured on the
device ⇒ nothing is required, which is how first-time setup over the access
point still works.

**Endpoints.**

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `GET` | `/api/status` | — | version, uptime, heap, WiFi, time, **light**, alarm |
| `GET` | `/api/config` | — | stored configuration, secrets omitted |
| `PUT` | `/api/config` | **partial** config | stored configuration + `RestartRequired` |
| `POST` | `/api/led` | **partial** light | the `Light` block |
| `POST` | `/api/alarm/test?seconds=` | — | `{Message, DurationSeconds}` |
| `POST` | `/api/button/1`, `/api/button/2` | — | `{Message}` |
| `POST` | `/restart` | — | `{Message}` |

Gone: `GET /api/version`, `GET /api/time`, `GET`/`PUT /api/led`,
`POST /api/config`, `GET /api/button{1,2}`, `GET /restart`, and the
form-urlencoded body encoding.

**Partial writes.** An absent key keeps its stored value. Arming the alarm is
`{"SunriseSettings":{"IsActivated":true}}`, nothing more. The response is the
stored state, so the client re-renders from it and never has to ask again.

**Secrets.** `WiFiPassword`/`ApiToken` are omitted from `GET /api/config`;
`HasWiFiPassword`/`HasApiToken` say whether one is set `[F6]`. Sending a key
sets it, omitting keeps it, sending `""` clears it.

**`Light` in `/api/status`** carries `HasStrip`, `Red`, `Green`, `Blue`,
`Brightness`, `Mode` and `Owner` (`manual` | `sunrise` | `mqtt` | `button`), so
a screen opens with one request and can say *why* the light is doing what it is
doing. `Owner: mqtt` is a real case, not a theoretical one — the reference
device has `UseMQTT: true`.

**`ApiVersion`** is an integer in `/api/status`, bumped on every breaking
change; this contract is version `2`. The app reads it once per device and
refuses politely on a mismatch instead of showing a bare 404.

**`Sensors`** in `/api/status` is a cached snapshot: `AgeSeconds` plus a
`Values` list of `{Name, Value, Unit}`. A list rather than fixed keys, because
which sensors exist is discovered at runtime. Empty or absent on a device with
no sensors — which the reference device at `192.168.1.31` currently is, every
sensor pin being `-1`. The firmware grows a build-flag dummy CO2 sensor so this
strip can be verified end to end without wiring hardware.

## What Gets Deleted

Concretely, from [ledcontrol.service.ts](src/app/services/ledcontrol.service.ts):

| Delete | Because |
| --- | --- |
| `useRawJson`, `writeContentType` and both encodings | One encoding: JSON. This is `[F7]`, now |
| `probeFirmwareVersion()`, `versionProbe`, `getFirmwareVersion()` as a probe | `/api/version` is gone; `status.Version` is a plain field, not a capability signal |
| `hasStatusEndpoint` and the 404-to-`of(undefined)` branch in `getStatus()` | `/api/status` is required. A failure is a failure |
| `getTime()` | `status.Time` replaces it |
| `getLedStatus()` | `status.Light` replaces it |
| `saveDeviceSettings()` | Byte-identical duplicate of `applyDeviceSettings()`; keep one, named for what it does |
| The `DeviceStatus \| undefined` return type | Always present now, so every caller's `?.` and fallback goes too |

From [alarm.store.ts](src/app/alarm/alarm.store.ts):

| Delete | Because |
| --- | --- |
| The three-attempt read-back loop with 400 ms sleeps | The write response *is* the stored state |
| `deviceSettings` held "so a save cannot drop fields we do not model" | Partial writes cannot drop anything |
| The two-call `load()` (status, then config) | One `/api/status` for live state; config only for the schedule |
| The `try/catch` that tolerates a missing status endpoint | It cannot be missing |

From [settings.ts](src/app/settings.ts): `DeviceSettings` becomes
`Partial<DeviceSettings>` at every write boundary, and the app stops needing to
model fields it does not use just to avoid resetting them — the reason
`AnalogSensorPin0/1`, `OneWirePin`, `DeepSleepTime`, `BufferedValues` and
`MeasureInterval` were added in the first place.

## Status

All three phases are implemented; 139 tests pass, `ng build` and `ng lint` are
clean. The firmware half is done and verified on hardware — see the paired
workbook.

One thing changed while implementing: `DeviceSettings` keeps its full field
list. The workbook expected it to shrink, but the fields it grew to avoid
resetting (`AnalogSensorPin0/1`, `OneWirePin`, `DeepSleepTime`,
`BufferedValues`, `MeasureInterval`) are now genuinely rendered by the settings
screen. What went away is the *reason* they were mandatory: writes are partial,
so nothing is reset by omission any more.

## Phases

Each is independently shippable **against the new firmware**, and the three
together are one app release.

### Phase A1 — Adopt the contract in the service layer

1. Delete everything in the table above.
2. Replace the version *probe* with an `ApiVersion` *check*: on `setDevice()`,
   read `/api/status` once; a missing or mismatched `ApiVersion` puts the
   device into an "needs a firmware update" state with that wording, and no
   further requests are attempted. This is the one capability check that
   survives, and it exists to produce a good message rather than to branch
   behaviour.
3. `requestOptions()` always attaches `X-Authorization` when the device has a
   token — it already does; the change is that reads now depend on it, so a
   `401` on a read must be classified as an auth failure and not as
   "unreachable".
4. Add an `auth` kind to [device-error.ts](src/app/core/device-error.ts) so a
   `401` reads as "this device needs its token" rather than "rejected the
   change", and route it to the token prompt instead of a toast.
5. Rewrite the write methods to take partials and return the device's stored
   state: `applyConfig(patch: Partial<DeviceSettings>)`,
   `setLight(patch: Partial<LEDStatusJSON>)`.
6. `POST` for buttons and restart. Restart keeps its "a killed request is not
   evidence of unreachability" handling.

**Done when:** the service compiles with no capability flags and no encoding
branch; its spec covers a `401` on a read and an `ApiVersion` mismatch; the
device-status adapter no longer has an "old firmware" path.

### Phase A2 — Simplify the stores

1. `AlarmStore.save()` writes `{SunriseSettings: …}` and adopts the response.
   The retry loop, the sleeps and the JSON-string comparison against a
   re-fetched document all go.
2. `AlarmStore.load()` reads `/api/status` for the clock and running state and
   `/api/config` for the schedule, both required.
3. `DeviceStore` gets `RestartRequired` from write responses, so the
   restart prompt appears exactly when it matters `[F4]` instead of being
   inferred from which field changed `[U33]`.
4. The light screen reads `status.Light` — including `Owner`, which replaces
   inferring "the alarm controls the light" from `Alarm.IsActivated`, and
   `HasStrip`, which replaces reading `NumberOfLEDs` out of the configuration.
5. A compact sensor strip from `status.Sensors`, in
   [device-status.component.html](src/app/core/device-status/device-status.component.html)
   so every tab gets it: one line of `Name value unit`, greyed past twice
   `MeasureInterval`, and rendered as nothing at all when the list is empty.

**Done when:** saving an alarm makes exactly one request; the existing store
specs pass with the polling assertions removed rather than relaxed.

### Phase A3 — Token as a first-class device property

Auth is now all-or-nothing per device, which the UI should reflect.

1. A device that answers `401` renders a locked state with one token field, not
   a toast. Unlocking retries the pending request.
2. Token entry moves into the device row in
   [devices.component.html](src/app/devices/devices.component.html), where
   `Device.ApiToken` already lives, rather than being buried in the settings
   form — it is now needed to read anything at all, including during setup.
3. Adding a device probes `GET /api/status`; a `401` means "found it, needs a
   token", which is a materially better message than "not reachable".

**Done when:** a tokened device can be added, unlocked and used without
visiting the settings screen; a wrong token says so.

## Landing Sequence

1. Firmware D1 + D2 merge, contract tests green.
2. This app release merges.
3. Flash the device, then update the app. In between the app fails loudly —
   `401` or `404`, both already classified — instead of silently writing
   nothing, which is exactly what the old dual-encoding path did on a mismatch.

Do not ship A1 without the firmware. There is no fallback by design.

## Acceptance Checklist

- [ ] No capability probe and no 404 fallback anywhere in the app. The single
      `ApiVersion` check exists only to word the failure well.
- [ ] A device on the wrong firmware says so in those words, and is not
      reported as unreachable or as rejecting the change.
- [ ] The sensor strip is absent, not empty, on a device with no sensors.
- [ ] One write encoding (JSON) and one write shape (partial).
- [ ] No store polls the device to find out whether its own write landed.
- [ ] `401` is its own error kind and leads to a token prompt, on reads as well
      as writes.
- [ ] The restart prompt is driven by `RestartRequired`, never guessed.
- [ ] The light screen states *why* the light is as it is, from `Light.Owner`.
- [ ] Alarm times are `HH:MM` only; an unparseable one is reported, never
      silently rewritten.
- [ ] The app models only the configuration fields it actually uses.
- [ ] Existing specs pass with obsolete assertions deleted, not weakened.

## Open Questions

1. **Does the device inventory need a per-device "locked" state**, or is the
   existing online/offline indicator plus a lock icon enough? Leaning: extend
   the existing indicator rather than add a third state machine.
2. **Config field metadata `[F5]`** — one source shared with the device's own
   page would stop two hardcoded field groupings from drifting. Bigger than
   this workbook; deferred, not rejected.
3. **Should the app keep `[F10]` `POST /api/identify` on the roadmap?** It is
   unimplemented in the firmware and unrelated to this simplification, but it
   is the one remaining companion item the new contract does not cover.
