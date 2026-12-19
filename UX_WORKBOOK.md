# Enlightened — User Experience Workbook

## Purpose

Make the companion app usable by someone who did not write the firmware.
This workbook records what is unfriendly today (with file references), then
sequences the fixes into phases that each ship on their own.

Firmware work is in scope: several app-side annoyances cannot be fixed in the
app alone (alarm-time format, device discovery, "does this need a restart?").
Those items are marked `[F*]` and are companion changes for
`/home/schusti/workspace/esp-enlightened`, whose own
`WEB_INTERFACE_WORKBOOK.md` already treats this app as a first-class client of
the same HTTP contract. Any endpoint change made here must be checked against
that workbook, and vice versa.

Related documents:

- `esp-enlightened/WEB_INTERFACE_WORKBOOK.md` — device-hosted web UI, API
  contract, refactoring sequence.
- `esp-enlightened/BUGS.md` — firmware defects (`[B*]`, `[D*]`).
- `esp-enlightened/DESGIN.md` — firmware architecture roadmap.

---

## Scope

The app is an **alarm clock first** and a **device configuration tool
second**. It is not a lighting remote and not a Home Assistant replacement.

| Priority | Purpose | Frequency |
| --- | --- | --- |
| 1 | Arm and adjust the sunrise alarm on one lamp | Daily / weekly |
| 2 | Set up and configure devices — lamps *and* sensor nodes | At install, then rarely |
| 3 | Manual light control: verify wiring, tune the physical-button colour presets | Occasionally |

Explicitly out of scope: scenes, controlling several devices at once,
switching devices as a routine act, remote (off-LAN) access, automation rules.

### Scope boundaries that remove work

1. **The alarm runs on the device.** The phone is not in the alarm's
   reliability path — no background scheduling, no notifications, no wake
   locks, no "the app must be running". The app writes the schedule and
   verifies it landed.
2. **One primary device.** The lamp that carries the alarm is chosen once and
   remembered. The Alarm and Light screens always act on it; neither needs a
   device switcher.
3. **A device inventory, not a device switcher.** A list of known devices with
   online/offline status is valuable for diagnostics and as the entry point to
   per-device configuration — not as navigation between control screens.
4. **Alarm correctness is the top quality bar.** An alarm that silently fires
   at the wrong time, or not at all, is the worst defect this app can have.
   `[F1]` and the device-clock drift warning outrank every cosmetic item here.

### The two journeys the app has to serve

1. **First-time setup.** Phone joins the device access point (`Enlighted` /
   `enlighten-me`), no internet, device at `192.168.4.1`. The user needs to
   name the device, hand it Wi-Fi credentials, and confirm it came back.
2. **Daily use.** Set or check tomorrow's alarm; occasionally confirm the lamp
   still answers.

Almost every finding below is a place where the app assumes the author's
knowledge of journey 1 while serving neither journey well.

---

## Current State

Three cached Ionic tabs, each a thin page wrapping one component, all talking
directly to one device over plain HTTP:

| Tab | Page | Component | Job today |
| --- | --- | --- | --- |
| LED | [tab1.page.html](src/app/tab1/tab1.page.html) | [led-detail](src/app/led-detail/led-detail.component.ts) | Colour, brightness, mode, physical-button simulation, light-level presets |
| Sunrise | [tab2.page.html](src/app/tab2/tab2.page.html) | [sunrise](src/app/sunrise/sunrise.component.ts) | Per-weekday alarm times, fade duration |
| Settings | [tab3.page.html](src/app/tab3/tab3.page.html) | [settings-view](src/app/settings-view/settings-view.component.ts) | Device list, plus all 28 firmware config fields |

State lives in two services: [ledcontrol.service.ts](src/app/services/ledcontrol.service.ts)
(HTTP, firmware-version probe, token header) and
[localstorage.service.ts](src/app/services/localstorage.service.ts)
(known devices, current device, per-device API token).

The tab structure mirrors the firmware's endpoints rather than the user's
tasks: the primary purpose (the alarm) is the middle tab, and configuration —
which is per-device and occasional — is a global tab.

What already works and must not regress:

- Old-firmware compatibility. `/api/version` is probed and writes default to
  form-urlencoded encoding until it answers
  ([ledcontrol.service.ts:43-85](src/app/services/ledcontrol.service.ts#L43-L85));
  new firmware accepts both encodings, verified on hardware in `342cde9`.
- Tab re-entry refetches, so switching device on Settings updates the other
  tabs ([tab1.page.ts:18-24](src/app/tab1/tab1.page.ts#L18-L24) and siblings).
- Per-device API token is stored locally and sent as `X-Authorization`, and is
  persisted *before* the config write so a 401 cannot strand the user
  ([settings-view.component.ts:154-160](src/app/settings-view/settings-view.component.ts#L154-L160)).

Baseline at the time of writing: `ng lint` reports 0 errors / 46 warnings;
`ng test` reports 18 of 18 passing.

---

## Target Architecture

Four rings, dependencies pointing inward. The current code has no state ring
at all, which is the root cause of most duplication below: every component
owns its own HTTP calls, its own dirty-state tracking, and its own refresh
policy.

**Domain** — pure TypeScript, no Angular, no HTTP. `Rgb`, `TimeOfDay`,
`Brightness`, `LightState`, `AlarmSchedule`, `DeviceConfig`, plus pure
functions: next-alarm computation, `HH:MM` parse/format, config validation,
colour conversion. Unit-testable without `TestBed`. The firmware's loose
formats are normalised here exactly once — an unpadded `6:5` becomes a
`TimeOfDay` at the boundary and never appears again.

**Adapters** — a hard codec boundary. Wire DTOs never escape past
`toDomain()` / `toWire()`; all firmware quirks live here (legacy
form-urlencoded writes, unpadded times, redacted secrets). `Transport`
classifies every failure into a typed union —
`Unreachable | Unauthorized | Rejected(message) | Malformed` — so no component
ever handles an `HttpErrorResponse`. `DeviceRepository` owns Capacitor
Preferences.

**State** — signal stores, root-provided, each owning its own
optimistic-update, debounce and reconcile policy in one place:

- `DeviceStore` — known devices, the primary device, per-device reachability.
- `DeviceSession` — for the primary device only: capability flags from one
  probe (`hasStatus`, `needsLegacyEncoding`, `paddedTimes`, `requiresToken`),
  a foreground poller driving the connection indicator, a serialized write
  queue, and a cached last-known state.
- `AlarmStore` / `LightStore` / `ConfigStore` — `data`, `status`, `dirty`, and
  intent methods (`armAlarm`, `setBrightness`, `saveConfig`).

Capability flags rather than version comparisons at call sites; a single write
queue per device because the other end is one async HTTP server with very
little RAM, and a slider drag must not interleave with a config `PUT`.

The device inventory is deliberately *not* session machinery: it is a one-shot
parallel sweep of known addresses with short timeouts, read-only, no queue.

**UI** — standalone components (no NgModule per component), routed feature
pages, presentational children taking inputs and emitting outputs. Two rules:
no component injects `HttpClient` or `Preferences`; no wire DTO appears in a
template.

Signals throughout, not `ChangeDetectorRef`. The app is already zoneless and
[led-detail](src/app/led-detail/led-detail.component.ts) already demonstrates
the signal pattern; the other two components still sprinkle
`cdr.markForCheck()`.

Cached last-known state per device is what removes most of the "clumsy" feel:
a screen opens instantly showing cached values marked with their age, then
reconciles — instead of rendering blank until HTTP returns.

Deliberately **not** adopted: NgRx or any Redux variant (three domains and one
device do not need it), Angular Material (one design system), an offline sync
engine (this is LAN request/response, not a distributed system).

---

## Target Layout

Tabs become tasks rather than endpoints, and the app opens on the alarm.

| Tab | Screen | Contents |
| --- | --- | --- |
| 1 | **Alarm** (home) | Armed toggle, next alarm, fade duration, device-clock drift warning, weekday rows, test alarm |
| 2 | **Light** | On/off, brightness, colour, the three physical-button presets |
| 3 | **Devices** | Inventory with online/offline status, add/scan, primary-device marker; a row opens that device's configuration |

Per-device configuration is reached through the Devices tab, not through a
global Settings tab: it belongs behind the device it configures. The Alarm and
Light screens act on the primary device and show its name as a status line
that can be tapped to change it — no switcher in the header.

```
Alarm  (home)                    Devices
┌────────────────────────────┐   ┌────────────────────────────┐
│ Armed          [ ●──]      │   │ ONLINE                     │
│ Next: tomorrow 06:10       │   │ ● Schlafzimmer   ★ primary │
│ Full brightness 06:30      │   │   192.168.1.142 · 2026-05… │
│                            │   │ ● Terrasse                 │
│ ⚠ Device clock is 4 min    │   │   192.168.1.153 · sensors  │
│   behind — alarm may drift │   ├────────────────────────────┤
├────────────────────────────┤   │ OFFLINE                    │
│ [Weekdays] [Weekend] [All] │   │ ○ Garage                   │
│                            │   │   last seen 3 days ago     │
│ Mon    [ ●──]     06:10 ›  │   ├────────────────────────────┤
│ Tue    [ ●──]     06:10 ›  │   │ + Add device               │
│ …                          │   │   ⟳ Scan network           │
│ Sat    [──● ]        —     │   └────────────────────────────┘
├────────────────────────────┤
│ Fade in over  20 min       │   tap a row → that device's
│ ▸ Test alarm now           │   configuration
└────────────────────────────┘
```

Layout principles, in priority order:

1. **State above controls.** The top of every screen answers "what is it doing
   right now" before offering actions.
2. **One primary control per screen.** Today's LED tab has eleven controls of
   equal visual weight.
3. **Progressive disclosure by audience.** Owner fields flat and visible;
   installer fields (pins, intervals, deep sleep) behind one explicit
   *Advanced* gate.
4. **No icon without a label** in the same row.
5. **Destructive actions in a Danger group at the bottom**, never above the
   fields they would overwrite.
6. **Ionic components and ionicons only**, nothing fetched at runtime — the
   setup journey has no internet.

Setup is a full-screen modal wizard, not a tab: a one-time flow must not be
reachable by an accidental tap.

---

## Findings

IDs are stable; phases reference them. "Fix direction" is a constraint, not a
final design.

### A. Onboarding and device connection

**U1 — No first run.** Storage is seeded with a fabricated device
`Default / 192.168.4.1` ([localstorage.service.ts:13-16](src/app/services/localstorage.service.ts#L13-L16)),
so a fresh install looks configured and then fails to connect. The AP name and
password appear exactly once in the whole app: inside the *Reset Wi-Fi*
confirmation text ([settings-view.component.html:58-64](src/app/settings-view/settings-view.component.html#L58-L64)).
*Fix direction:* an explicit setup wizard when no device has ever answered;
seed nothing, or mark the seeded entry as "not yet connected".

**U2 — Adding a device is a silent, unlabeled text field.** A bare
`ion-input` with placeholder "New Device Address" that fires on `ionBlur` only
([settings-view.component.html:24-33](src/app/settings-view/settings-view.component.html#L24-L33)).
No Connect action, no spinner, no result. A malformed address is dropped with
no message at all (`isValidDeviceAddress` guard,
[settings-view.component.ts:267-270](src/app/settings-view/settings-view.component.ts#L267-L270)),
and a connection failure only reaches the console — the code says so:
`// todo improve` ([settings-view.component.ts:321-327](src/app/settings-view/settings-view.component.ts#L321-L327)).

**U3 — Devices are listed twice.** An `ion-select` for choosing and a separate
"Known Devices" list for deleting, both rendering `Name (Address)`
([settings-view.component.html:10-47](src/app/settings-view/settings-view.component.html#L10-L47)).
*Fix direction:* one inventory list; the primary device is marked, an overflow
or swipe action deletes.

**U4 — Devices are keyed by name.** `compareDevice`, `findDevice` and
`removeDevice` all match on `Name`
([settings-view.component.ts:108-110](src/app/settings-view/settings-view.component.ts#L108-L110),
[369-380](src/app/settings-view/settings-view.component.ts#L369-L380),
[396-406](src/app/settings-view/settings-view.component.ts#L396-L406)),
and `Name` is the firmware `SensorID` — which defaults to `Test1` and which
users may leave identical on two devices. Two devices with the same name
collide; renaming a device loses its stored token. *Fix direction:* key on
address, display the name.

**U5 — Connection state is invisible.** Nothing shows connected / offline /
last-seen. The closest thing is the LED status message line, which reads
`No connection` after a failed refresh
([led-detail.component.ts:182](src/app/led-detail/led-detail.component.ts#L182)).

**U6 — No discovery, and no way to see which devices are up.** Finding a
device on the home network is entirely the user's problem (router admin page,
IP scanner). The firmware sets a Wi-Fi hostname but advertises nothing — there
is no mDNS responder anywhere in it
(`esp-enlightened: src/main.cpp:113-117`). Needs `[F2]`.

### B. Feedback and status

**U7 — Errors are raw transport text, for 1.5 seconds.** The single
user-visible error channel is a toast built from the exception message
([ledcontrol.service.ts:199-215](src/app/services/ledcontrol.service.ts#L199-L215)),
producing lines like
`getLedStatus failed: Http failure response for http://192.168.4.1/api/led: 0 Unknown Error`.
*Fix direction:* map to three cases — unreachable, unauthorized (401), rejected
(400 with the firmware's own message) — and say what to do next.

**U8 — No loading state; controls vanish instead.** `enableSave` gates the
save area with `*ngIf`, so during any write the buttons disappear and then
reappear ([settings-view.component.html:85](src/app/settings-view/settings-view.component.html#L85),
[sunrise.component.html:196](src/app/sunrise/sunrise.component.html#L196)).

**U9 — The primary actions are not buttons.** Save and restart are bare
`ion-icon` elements with click handlers, positioned by `margin-left: 50%`
([settings-view.component.scss:1-5](src/app/settings-view/settings-view.component.scss#L1-L5),
[settings-view.component.html:85-96](src/app/settings-view/settings-view.component.html#L85-L96)).
No hit target, no ripple, no disabled state, no label, no keyboard or
screen-reader semantics. A floppy-disk glyph and a `sync-circle-outline`
glyph are the entire vocabulary for "apply configuration" and "reboot the
device".

**U10 — Two different confirmation styles.** Sunrise uses the browser
`confirm()` ([sunrise.component.ts:60-64](src/app/sunrise/sunrise.component.ts#L60-L64));
Settings uses Ionic `AlertController`
([settings-view.component.ts:332-352](src/app/settings-view/settings-view.component.ts#L332-L352)).

**U11 — Settings loses unsaved edits without asking.** Re-entering the tab or
pulling to refresh overwrites `deviceConfig` from the device
([tab3.page.ts:68-74](src/app/tab3/tab3.page.ts#L68-L74) →
[clickedRefreshDevice](src/app/settings-view/settings-view.component.ts#L123-L139)),
while Sunrise guards the same situation. Half-typed Wi-Fi credentials
disappear on a stray tab tap.

**U12 — Validation rejects silently.** Invalid `ServerAddress` or
`Button2GetURL` aborts the save with a `console.error` and re-enables the
button ([settings-view.component.ts:144-153](src/app/settings-view/settings-view.component.ts#L144-L153)).
From the outside, saving simply does nothing.

**U13 — No success feedback for configuration writes.** For light changes the
lamp itself is the feedback; for config and alarms there is none.

### C. Light control

Reduced in scope by the alarm-clock framing: this screen exists to verify the
lamp works and to tune the colour presets the *physical* buttons use. It is
not a remote.

**U14 — Four unlabeled sliders, one repeated icon.** Brightness, red, green
and blue all render as `ion-range` with the same `sunny-outline` end icon and
no label ([led-detail.component.html:48-94](src/app/led-detail/led-detail.component.html#L48-L94));
they are distinguishable only by bar colour, and brightness is a grey bar
among them.

**U15 — No colour preview; the only shortcut is random.** Nothing displays the
resulting colour. A `repeat-outline` icon picks one of six hardcoded colours at
random ([led-detail.component.ts:137-149](src/app/led-detail/led-detail.component.ts#L137-L149)) —
an unexplained button with a non-deterministic result. *Fix direction:* show
the current colour as a swatch; drop the random button or label it honestly.
Scene presets are out of scope.

**U16 — Mode picker leaks the wire format.** Options render as
`{{mode.id}} {{mode.label}}` → "0 on", "1 off", "2 campfire"
([led-detail.component.html:40-42](src/app/led-detail/led-detail.component.html#L40-L42)).
Numeric ids, lowercase labels, and a Material `mat-select` dropped into an
Ionic list.

**U17 — Two identical bulb buttons.** Button1 and Button2 are the same icon,
side by side, unlabeled ([led-detail.component.html:96-101](src/app/led-detail/led-detail.component.html#L96-L101)).
They simulate the device's physical inputs, and Button2 may instead fire the
configured `Button2GetURL` — none of which the UI mentions.

**U18 — "Activate Level Config" is jargon for the feature that matters most
here.** A checkbox reveals a picker of "0 first / 1 second / 2 third"
([led-detail.component.html:104-121](src/app/led-detail/led-detail.component.html#L104-L121)),
which edits `LightLow` / `LightMedium` / `LightHigh` — the colour presets the
*physical* buttons cycle through. Given that the physical buttons are how the
lamp is actually used day to day, this is the Light screen's real purpose and
it is hidden behind opaque naming. *Fix direction:* three named slots showing
their stored colours, each with an explicit "save current colour here".

**U19 — Alarm-active state is a dead end.** When the sunrise alarm is armed
the mode picker is hidden ([led-detail.component.html:32](src/app/led-detail/led-detail.component.html#L32))
but the colour sliders stay live, and the warning row
([led-detail.component.html:14-19](src/app/led-detail/led-detail.component.html#L14-L19))
offers no way to disarm.

**U20 — Power state is not shown.** `onPower` toggles mode between off and on
([led-detail.component.ts:132-135](src/app/led-detail/led-detail.component.ts#L132-L135))
but the icon and the screen look identical either way.

**U21 — Device name occupies the best row and is inert.** A readonly
`ion-input` that looks editable ([led-detail.component.html:3-13](src/app/led-detail/led-detail.component.html#L3-L13)),
where connection status belongs. The same field is *editable* on the Sunrise
tab ([sunrise.component.html:7-19](src/app/sunrise/sunrise.component.html#L7-L19)),
so renaming a device is an undocumented side effect of saving an alarm.

**U22 — Build version is on the main screen.** `build {{version}}` at the
bottom of the LED tab ([led-detail.component.html:136-138](src/app/led-detail/led-detail.component.html#L136-L138));
belongs in an About section next to the firmware version.

### D. Alarm

The primary purpose of the app, currently its least finished screen.

**U23 — Alarm times are free text, and the device writes them malformed.**
Each day has a text input with an `HH:MM` placeholder and no validation
([sunrise.component.html:52-195](src/app/sunrise/sunrise.component.html#L52-L195)).
The firmware serializes times unpadded —
`std::to_string(Hours) + ":" + std::to_string(Minutes)`
(`esp-enlightened: src/domain/configuration_codec.cpp:131-138`) — so 06:05
comes back as `6:5`, and parsing uses bare `toInt()` with no range check
(`configuration_codec.cpp:323-342`), so `25:99` is accepted and silently
becomes a nonsense alarm. **Highest-severity item in this workbook**: for an
alarm clock, a silently mis-parsed time is the worst possible failure. Needs
`[F1]`; a native time picker is pointless until the round-trip is stable.

**U24 — Seven copy-pasted day blocks.** ~145 lines of duplicated markup
([sunrise.component.html:52-195](src/app/sunrise/sunrise.component.html#L52-L195)),
no weekday/weekend presets, no "apply to all", no per-row summary.

**U25 — "Light Time" has no unit and no meaning.** A number field
([sunrise.component.html:36-45](src/app/sunrise/sunrise.component.html#L36-L45))
that is the sunrise duration in minutes (firmware default 20.0,
`configuration.h:44-56`).

Which side of the alarm time it falls on matters to anyone using this as an
alarm clock, and the firmware answers it plainly: `startSunrise()` runs at the
moment the alarm time is reached and sets
`m_AlarmEndTime = millis() + SunriseLightTime * 60 * 1000`
(`esp-enlightened: src/led/sunrise_alarm.cpp:45-52, 75-87`). The light
therefore **starts** at the alarm time and reaches full brightness
`SunriseLightTime` minutes **later** — it is not a fade that completes when the
alarm goes off. *Fix direction:* "Brightens from the alarm time over N
minutes", and show the resulting full-brightness time.

**U26 — Nothing says when the next alarm fires, or whether the device clock is
right.** The device clock is a readonly text field showing whatever
`/api/time` returned ([sunrise.component.html:20-32](src/app/sunrise/sunrise.component.html#L20-L32)),
with no comparison against the phone and no "next: tomorrow 06:10". Since the
alarm runs on the device, a wrong or unsynced device clock is the most likely
cause of a missed alarm and is currently undiagnosable. Needs `[F3]`/`[F9]`.

**U27 — Saving is a blind 3-second poll.** After the write the component
refetches up to six times at 500 ms, comparing serialized JSON
([sunrise.component.ts:95-109](src/app/sunrise/sunrise.component.ts#L95-L109)).
No progress indication; if the comparison never matches, the loop just ends
and the UI says nothing.

**U27a — The alarm fires only on an exact minute match.** `run()` compares
hours and minutes for equality against the device clock
(`esp-enlightened: src/led/sunrise_alarm.cpp:45-47`), so a device that does not
evaluate that particular minute — a blocked loop, a clock step from a late NTP
sync — skips the alarm for that day entirely and says nothing. Nothing the app
can fix alone, but it is the reason the device-clock warning `[F9]` is worth
more than any cosmetic item here, and a candidate firmware fix in its own
right (trigger on "reached or passed within the last minute" rather than on
equality).

**U28 — No dirty state.** The save icon is always visible and `enableSave`
starts `true`, so there is no way to tell whether edits are pending or stored.

**U29 — No way to test the alarm.** Verifying wiring, brightness and colour
means setting an alarm for a few minutes ahead and waiting, then undoing it.
Needs `[F11]`.

### E. Device configuration

**U30 — 28 firmware fields with code identifiers as labels.** One flat list
built from `fieldDefs` ([settings-view.component.ts:26-60](src/app/settings-view/settings-view.component.ts#L26-L60)):
`DhtPin`, `SerialRX`, `AnalogSensorPin0`, `BufferedValues`, `IsConfigured`.
No groups, no help text, no units, no defaults, and no separation between what
an owner sets (name, Wi-Fi, server) and what an installer sets (pins,
intervals, deep sleep). The device's own web UI already groups its fields
(`esp-enlightened: src/web_assets.generated.h:40` carries e.g.
`'Automation and light'`), so the app is behind the page it replaced. Since
configuration is the app's second purpose — and covers sensor nodes, not just
lamps — this list is the second-highest-value screen to fix.

**U31 — Secrets read as "not set".** The firmware redacts `WiFiPassword` and
`ApiToken` on GET, and reports `HasWiFiPassword` / `HasApiToken` instead —
both are in the model ([settings.ts:45-46](src/app/settings.ts#L45-L46)) and
neither is ever displayed. An empty password field looks like an open network,
and there is no hint that leaving it blank preserves the stored value.

**U32 — Reset Wi-Fi is destructive, prominent, and lies about the server.** A
one-tap outline button above the fields
([settings-view.component.html:58-64](src/app/settings-view/settings-view.component.html#L58-L64)),
whose handler also rewrites `ServerAddress` to `http://localhost:3000`
([settings-view.component.ts:204-224](src/app/settings-view/settings-view.component.ts#L204-L224)) —
meaningless on the device and silently discards the user's real backend
address.

**U33 — Restart is an unexplained icon.** `sync-circle-outline` next to save
([settings-view.component.html:91-95](src/app/settings-view/settings-view.component.html#L91-L95)),
no confirmation. The app never explains that only alarm settings apply live
and that Wi-Fi/pin/LED changes need the reboot — knowledge that currently
exists only in the firmware workbook. Needs `[F4]`.

**U34 — `ion-title` used as a section header.** Inside `ion-item` at
[settings-view.component.html:7-9](src/app/settings-view/settings-view.component.html#L7-L9),
[34-36](src/app/settings-view/settings-view.component.html#L34-L36),
[48-50](src/app/settings-view/settings-view.component.html#L48-L50) and
[sunrise.component.html:8](src/app/sunrise/sunrise.component.html#L8) and
[:21](src/app/sunrise/sunrise.component.html#L21).
`ion-list-header` / `ion-item-divider` is the intended component; the current
choice is why headers and rows share the same weight.

### F. Platform, theming, offline, accessibility

**U35 — The app fetches fonts from the internet.** Roboto and Material Icons
are `<link>`ed from Google's CDN
([index.html:20-22](src/index.html#L20-L22)). During journey 1 the phone is on
the device AP with no route to the internet, so those requests stall and every
Material control renders with fallback metrics — on the one screen where the
app must look trustworthy. Both links exist only for Angular Material; removing
Material removes the dependency entirely (ionicons are already bundled locally
via [angular.json](angular.json#L28-L32)).

**U36 — Two design systems, one of them pinned to light.** Ionic components
and Angular Material selects coexist, with the fixed `deeppurple-amber`
prebuilt Material theme in the build
([angular.json:38-42](angular.json#L38-L42), and again at
[120-124](angular.json#L120-L124)), while
[variables.scss:79](src/theme/variables.scss#L79) defines a
`prefers-color-scheme: dark` block. In dark mode the Ionic surfaces go dark and
the Material dropdowns stay light. Only three usages exist
([led-detail.component.html:33-44](src/app/led-detail/led-detail.component.html#L33-L44),
[109-120](src/app/led-detail/led-detail.component.html#L109-L120)), so
dropping Material is cheap.

**U37 — App title is `Ionic App`.** [index.html:6](src/index.html#L6).

**U38 — No accessible names on any icon-only control.** Power, random colour,
both bulbs, save, restart, delete: no `aria-label`, no tooltip, no text.
Unusable with a screen reader and ambiguous for everyone else.

**U39 — Pull-to-refresh is dead on two of three tabs. (Confirmed.)**
`ion-refresher slot="fixed"` sits inside the child component's wrapper `<div>`
([sunrise.component.html:2-4](src/app/sunrise/sunrise.component.html#L2-L4),
[settings-view.component.html:2-4](src/app/settings-view/settings-view.component.html#L2-L4)),
not as a direct child of `ion-content`. Ionic itself reports this — the
baseline `ng test` run logs
`ERROR: '<ion-refresher> must be used inside ion-content.'` The LED tab does it
correctly, at page level
([tab1.page.html:10-12](src/app/tab1/tab1.page.html#L10-L12)).

**U40 — Tab and title vocabulary.** Header "LED Status" over a large "LED"
title; tab labels `LED / Sunrise / Settings` with a wrench icon for what is
mostly device configuration ([tabs.page.html:13-16](src/app/tabs/tabs.page.html#L13-L16)).
The target layout renames these to *Alarm / Light / Devices*.

---

## Firmware Companion Items

Each is a change in `esp-enlightened` that unblocks or simplifies app work.

| ID | Change | Why the app needs it | Phase |
| --- | --- | --- | --- |
| `[F1]` | Zero-pad and range-validate alarm times; emit `HH:MM`, reject out-of-range on parse (`configuration_codec.cpp:131-138`, `323-342`) | U23 — **blocking, highest severity.** A time picker cannot round-trip `6:5`, and an invalid time must fail loudly instead of silently becoming 00:00 on an alarm clock | 3 |
| `[F3]` | `GET /api/status`: uptime, SSID, RSSI, IP, free heap, LED mode, alarm armed, next alarm timestamp, restart-required | U5, U26 — one cheap call behind the connection indicator and the "next alarm" line | 1 (basic), 3 (next alarm) |
| `[F9]` | Time-sync status and a machine-readable device clock. **Implemented inside `/api/status` rather than by reshaping `/api/time`**: that endpoint returns free-form text which existing clients display as-is, so changing it would break them for no gain | U26 — the device owns the alarm, so an unsynced or drifting device clock is the likeliest cause of a missed alarm and must be diagnosable | 1 / 3 |
| `[F11]` | Trigger the sunrise sequence on demand — a compressed test run (e.g. 30 s) that does not disturb the stored schedule | U29 — "Test alarm now" is how wiring, brightness and colour get verified without setting a 06:00 alarm and waiting | 3 |
| `[F2]` | mDNS responder + service advertisement (`_enlightened._tcp`, `<SensorID>.local`) | U6 — powers "Scan network" in the device inventory | 4 |
| `[F10]` | `POST /api/identify` — blink the strip for a few seconds | U6 — answers "which device is this?" during setup and in a multi-device inventory | 4 |
| `[F6]` | Keep `HasWiFiPassword` / `HasApiToken` on every GET and document blank-means-keep semantics | U31 — lets the app say "password set — leave blank to keep" | 4 |
| `[F4]` | Return a `RestartRequired` flag from `PUT /api/config` (the firmware already knows only `AlarmSettings` re-applies live) | U33 — prompt for a restart exactly when it matters | 5 |
| `[F5]` | Publish config field metadata (group, label, unit, range, requires-restart) — ideally one source shared with the device's own web UI grouping in `web_assets.generated.h` | U30 — otherwise the app hardcodes a second copy that drifts | 5 |
| `[F7]` | Retire the legacy form-urlencoded write path once the app requires `/api/version` | Removes the dual-encoding branch in [writeContentType](src/app/services/ledcontrol.service.ts#L74-L85) and one class of "the write silently did nothing" failure on old firmware. Not urgent: new firmware accepts both encodings (measured against 2026-09-07-dc2a828 in `342cde9`), so the pre-probe window is harmless | 7 |
| `[F8]` | Narrow CORS from `*` on mutating routes (firmware `[D2]`) | Not app UX, but it gates treating the shared contract as complete | 7 |

Compatibility rule for all of the above: the app must keep working against
firmware that has none of it. `[F3]`, `[F9]`, `[F10]` and `[F11]` are
additive; the app degrades to today's behaviour on 404. `[F1]` changes an
existing payload, so the app must accept both padded and unpadded times for at
least one release.

> **Superseded.** That compatibility rule no longer holds. The firmware API is
> being replaced with a smaller one and backwards compatibility is dropped by
> decision; the app targets a single contract and mixed versions fail loudly.
> `[F4]`, `[F6]`, `[F7]` and `[F8]` are absorbed into that change, and `[F5]`
> and `[F10]` are the only companion items it leaves open. See
> [API_SIMPLIFICATION_WORKBOOK.md](API_SIMPLIFICATION_WORKBOOK.md) and its
> firmware pair,
> [../esp-enlightened/WEB_CONTROL_WORKBOOK.md](../esp-enlightened/WEB_CONTROL_WORKBOOK.md).

---

## Phases

Each phase is independently shippable and ends with a verifiable outcome.
Ordering follows the scope priorities: alarm first, configuration second,
light control third.

### Phase 0 — Foundations (no intentional visual change) ✅ Implemented

> Landed in `6e5a9ce` (Material and CDN removal) and `2fac58c` (action
> buttons, list headers, refresher, accessible names), with `30f7f31`
> pinning the select behaviour first.

**Goal:** stop fighting the toolkit, so later phases are edits and not
rewrites.

App work:

- Drop Angular Material: replace the three `mat-select` usages with
  `ion-select`, remove `MatFormFieldModule` / `MatSelectModule` /
  `MatButtonModule` from [app.module.ts](src/app/app.module.ts), and remove the
  prebuilt theme from both `styles` arrays in [angular.json](angular.json)
  `[U36, U16]`.
- Remove both Google Fonts `<link>`s and the `mat-typography` body class, which
  exist only for Material; set a real document title `[U35, U37]`. No bundled
  font replaces them: Ionic's default stack resolves to the platform font,
  which on Android is already Roboto, so shipping a copy would be dead weight.
- Add `aria-label` (and a visible label where there is room) to every
  icon-only control `[U38]`.
- Introduce one shared action-bar/save-button pattern — real `ion-button`s with
  labels, disabled and busy states — and delete the `margin-left: 50%` icon
  hack from both component stylesheets `[U9, U8]`.
- Replace `ion-title`-as-header with `ion-list-header` `[U34]`.
- Move `ion-refresher` up to [tab2.page.html](src/app/tab2/tab2.page.html) and
  [tab3.page.html](src/app/tab3/tab3.page.html) `[U39]`.

Firmware work: none.

Done when:

- [x] Cold start with no internet route renders with the intended typography
      and no failed asset requests. *(Built `www/index.html` contains no
      external reference; ionicons were already bundled locally.)*
- [x] No `@angular/material` import remains in `src/`. *(Packages uninstalled
      too, along with `@angular/cdk` and `@angular/animations`.)*
- [x] Every interactive control has an accessible name.
- [x] Pull-to-refresh works on all three tabs, and the Ionic
      `must be used inside ion-content` error is gone from the test log.
      *(Error gone; the gesture itself still wants an on-device check.)*
- [ ] Dark mode shows no light-themed control. **Needs a device** — the known
      offender (Material's fixed light theme) is gone, but confirming the
      result is a visual check.
- [x] `ng lint` has no new warnings (46, unchanged) and `ng test` stays green
      (22 passing, up from 18).

Risk: low. The Material→Ionic swap touches `[(ngModel)]`/`compareWith`
plumbing in [led-detail.component.ts](src/app/led-detail/led-detail.component.ts);
cover mode and level selection with specs before the swap.

### Phase 1 — Connection and feedback ✅ Implemented

> Landed in `f7adefb` (typed errors), `776cde1` (`DeviceStore` and the
> status row) and `c65f070` (save/refusal/discard feedback). `[F3]`/`[F9]`
> are served by `/api/status`, added firmware-side in `8da1d4f`.

**Goal:** the app always answers "am I talking to the device, and did that
work?"

App work:

- `DeviceStore` + `DeviceSession`: one owner of the selected device, its
  connection state, its firmware capabilities and its last-seen time. Remove
  the per-component `readSettings()` + `setDevice()` duplication.
- A persistent status line per screen: device name and one of
  *connected · connecting · unreachable · unauthorized*, with last contact and
  a retry affordance `[U5]`.
- Typed error classification in the transport layer: transport failure / 401 /
  400-with-firmware-message → a human sentence plus a suggested action. Stop
  toasting raw `HttpErrorResponse` text `[U7]`.
- Busy states instead of disappearing controls `[U8]`.
- Confirmations through `AlertController` everywhere; remove `confirm()`
  `[U10]`.
- Inline validation messages on the offending field `[U12]`.
- Success confirmation for writes with no physical feedback `[U13]`.
- Consume `GET /api/status` and the extended `/api/time` when present; fall
  back to today's calls on 404 `[F3, F9]`.

Firmware work: `[F3]`, `[F9]`.

Done when:

- [ ] Unplugging the device changes the status line within one poll interval on
      every screen.
- [ ] A wrong API token produces "This device needs its API token" and points
      at the token field — not a transport error string.
- [ ] No user-visible message contains the substring `Http failure response`.
- [ ] Every write shows progress and a terminal state.
- [ ] No component injects `HttpClient` or `Preferences`.

### Phase 2 — Domain, codecs and stores 🟡 Partly implemented

> Alarm slice landed in `a635a56` (time-of-day, schedule, codec). The
> remaining slices — light and config domain, standalone migration, the
> `ChangeDetectorRef` removal in `settings-view` — are still open.

**Goal:** land the state and domain rings before redesigning screens, so each
screen is rewritten once rather than twice.

App work:

- Extract the domain ring: `TimeOfDay`, `Rgb`, `Brightness`, `AlarmSchedule`,
  `LightState`, `DeviceConfig`, next-alarm computation, `HH:MM` parse/format,
  validation. Pure functions, no `TestBed`.
- Extract codecs: wire DTOs and `toDomain()`/`toWire()` behind `DeviceApi`;
  firmware quirks (legacy encoding, unpadded times, redacted secrets) live
  only here.
- `AlarmStore`, `LightStore`, `ConfigStore` with `data` / `status` / `dirty`
  and intent methods; per-device serialized write queue; cached last-known
  state rendered immediately with its age.
- Migrate the remaining two components off `ChangeDetectorRef` to signals.
- Migrate to standalone components and delete the per-component NgModules.
- Contract tests per endpoint against recorded firmware responses, in **both**
  old- and new-firmware shapes.

Firmware work: none.

Done when:

- [ ] Alarm-time round-trip, next-alarm computation and config merge are
      covered by pure unit tests with no Angular in scope.
- [ ] No wire DTO appears in any template; no `$any(...)` field indexing.
- [ ] A screen opens from cache with an age label and reconciles afterwards.
- [ ] Concurrent slider drags and a config save cannot interleave.

### Phase 3 — Alarm (primary purpose) ✅ Implemented

> Landed in `e7ba8bf`, on firmware `[F1]` (`d35022f`) and `[F3]`/`[F9]`/`[F11]`
> (`8da1d4f`).

**Goal:** an alarm clock. It is obvious what will happen tomorrow morning, and
whether the device agrees.

App work:

- Make Alarm the first tab and the app's landing screen `[U40]`.
- Summary card at the top: armed toggle, next alarm ("tomorrow 06:10, full
  brightness by 06:30"), device clock with a **drift and sync warning** when it
  disagrees with the phone or reports no NTP sync `[U26, F3, F9]`.
- Native time pickers per day; accept both `H:M` and `HH:MM` from the device
  and always send `HH:MM` `[U23, F1]`.
- Replace the seven duplicated blocks with one repeated day row over a weekday
  array; add weekday/weekend/all presets and "apply this time to all active
  days" `[U24]`.
- Rename "Light Time" to a sentence with a unit `[U25]`.
- Explicit dirty state and a real Save button; replace the blind poll with a
  bounded confirm-and-report that says whether the device stored the change
  `[U27, U28]`.
- "Test alarm now" `[U29, F11]`.
- Remove the editable device-name field from this screen `[U21]`.

Firmware work: `[F1]` (blocking), `[F3]` next-alarm field, `[F9]` sync status,
`[F11]` test trigger.

Done when:

- [ ] A time set to 06:05 displays as 06:05 after a full save/reload cycle on
      new firmware, and is not corrupted on old firmware.
- [ ] An out-of-range time is refused by the app and by the device.
- [ ] The screen states the next alarm without arithmetic by the user.
- [ ] A device clock that is unsynced, or wrong by more than a few minutes, is
      called out with what to do about it.
- [ ] The alarm can be tested end to end without changing the schedule.

### Phase 4 — Devices: inventory and setup 🟡 Partly implemented

> Inventory, address keying, primary device and the first-run card landed in
> `236ece6`. The full setup wizard, mDNS scanning `[F2]` and Identify `[F10]`
> are still open.

**Goal:** see which devices are up, add a new one without knowing its IP, and
get a factory device onto Wi-Fi without reading firmware source.

App work:

- Devices tab: one inventory list grouped online / offline, each row showing
  name, address, firmware and role; the primary device marked; a row opens that
  device's configuration `[U3]`.
- Parallel reachability sweep with short timeouts and a pull-to-refresh; no
  session machinery `[U5, U6]`.
- Primary-device concept: chosen once, remembered, changed from this tab only
  `[U3]`.
- "Add device" as an explicit action with a Connect button, spinner and a
  named failure — no `ionBlur` magic `[U2]`.
- "Scan network" via mDNS where the platform allows it, manual entry always
  available `[U6, F2]`.
- Key devices by address; carry the token with the address `[U4]`.
- First-run setup wizard as a full-screen modal: join the AP (state SSID and
  password), confirm the device answered, name it, enter home Wi-Fi, restart,
  reconnect on the new address. Remove or clearly mark the fabricated seed
  device `[U1]`.
- Per-device "Identify" action `[F10]`.

Firmware work: `[F2]`, `[F10]`, `[F6]`.

Done when:

- [ ] A factory device reaches a working home-network state using only
      on-screen instructions.
- [ ] The inventory distinguishes online from offline within a few seconds and
      shows a last-seen time for offline devices.
- [ ] Two devices sharing a `SensorID` can both be stored, selected and
      deleted independently.
- [ ] A failed add says which address failed and why.

### Phase 5 — Device configuration (secondary purpose) ✅ Implemented

> Landed in `79869ef`. `[F5]` (device-provided field metadata) not taken:
> the app's own grouping is in `settings-view/device-fields.ts`. `[F4]` not
> needed yet — every field on the screen requires a restart, so the blanket
> statement is accurate.

**Goal:** the fields an owner touches are findable; installer fields stay
available without being in the way. Must serve sensor nodes as well as lamps.

App work:

- Per-device configuration screen reached from the inventory, replacing the
  global Settings tab.
- Groups with human labels, units and help text: *Identity*, *Network*
  (Wi-Fi, server address, offline mode, token), *Light* (LED pin, count,
  presets), *Buttons*, *Sensors*, *Reporting* (MQTT, interval, buffering,
  deep sleep), *Danger zone* `[U30]`.
- Pin and timing fields behind an "Advanced / installer" disclosure, collapsed
  by default, showing firmware defaults `[U30]`.
- "Wi-Fi password set — leave blank to keep", same for the token `[U31, F6]`.
- Move Reset Wi-Fi into the Danger zone with a stronger confirmation, and stop
  rewriting `ServerAddress` to `localhost` `[U32]`.
- Mark fields that need a restart; after a save that changed one, offer the
  restart with a confirmation and a reconnect wait `[U33, F4]`.
- Warn on exit and on refresh when the form is dirty `[U11]`.
- An About group: app build, firmware version, device address `[U22]`.
- If `[F5]` lands, drive labels and grouping from device-provided metadata,
  keeping the local `fieldDefs` as the old-firmware fallback `[F5]`.

Firmware work: `[F4]`, optionally `[F5]`.

Done when:

- [ ] Renaming a device and changing Wi-Fi credentials requires no scrolling
      past a pin number.
- [ ] Every field shows its unit or allowed range where one exists.
- [ ] A change that needs a reboot always ends in a restart prompt; one that
      does not, never does.
- [ ] Leaving the screen with unsaved edits asks first.

### Phase 6 — Light (tertiary purpose) ✅ Implemented

> Landed in `2708f39`.

**Goal:** confirm the lamp works, and make the physical-button presets
comprehensible. Not a remote.

App work:

- State above controls: on/off state and the current colour as a real swatch;
  power as a stateful toggle `[U15, U20]`.
- Labelled brightness slider with a value readout, separated from the labelled
  R/G/B controls `[U14]`.
- Mode picker with human labels and no ids `[U16]`.
- Recast "Activate Level Config" as **Physical button presets**: three named
  slots (Low / Medium / High) showing their stored colours, each with an
  explicit "save current colour here", and a sentence explaining that the
  physical buttons cycle through them `[U18]`.
- Rename the button simulators to what they do and show Button 2's configured
  target URL when set `[U17]`.
- When the alarm is armed, say so once and offer "Disarm" and "Open alarm"
  inline; disabled controls look disabled rather than absent `[U19]`.
- Replace the inert device-name row with the Phase 1 status line; move `build`
  to About `[U21, U22]`.

Firmware work: none.

Done when:

- [ ] The three physical-button presets can be seen and set without guessing
      what "level" means.
- [ ] Every control has a label whose meaning does not require firmware
      knowledge.
- [ ] Arming the alarm never leaves a control that looks live but is ignored.

### Phase 7 — Polish and debt

App work:

- Tab and title vocabulary consistent with the new structure `[U40]`.
- Verify dark mode end to end on device; fix contrast on the slider palette in
  [led-detail.component.scss](src/app/led-detail/led-detail.component.scss).
- Haptics on the armed toggle and power.
- Decide on localisation (see open questions).
- Once the installed base has moved, require `/api/version` and remove the
  legacy write encoding and its probe wait `[F7]`.

Firmware work: `[F7]`, `[F8]`.

Done when:

- [ ] Screenshots in [README.md](README.md) are regenerated and match the app.
- [ ] No control renders in the wrong theme in either colour scheme.
- [ ] The legacy write path is gone, or the decision to keep it is recorded
      here with a reason.

---

## Cross-cutting rules

1. **Journey 1 works offline.** No runtime dependency on any network the
   device's access point cannot serve — no CDN fonts, icons, scripts or styles.
2. **The phone is never in the alarm's reliability path.** The device owns the
   schedule and the clock; the app writes and verifies.
3. **Old firmware stays usable.** Every new endpoint is probed and degrades to
   current behaviour on 404/timeout, the way `/api/version` already does.
4. **Config writes stay whole-document.** The firmware merges a full document
   and redacts secrets; never send a partial config, and never overwrite a
   redacted secret with a blank unless the user explicitly cleared it.
5. **No silent failure.** Every rejected, dropped or unauthorized action
   produces a message a non-author can act on.
6. **One design system.** Ionic. New UI does not reintroduce Material.
7. **Contract changes are two-sided.** An endpoint or schema change is not done
   until both this workbook and
   `esp-enlightened/WEB_INTERFACE_WORKBOOK.md` reflect it.

---

## Acceptance checklist (whole workbook)

- [ ] Alarm times round-trip exactly, out-of-range values are refused on both
      sides, and the next alarm is stated on screen.
- [ ] An unsynced or drifting device clock is surfaced before it causes a
      missed alarm.
- [ ] The alarm can be tested without waiting for it.
- [ ] A user who has never seen the project can set up a factory device using
      only what is on screen.
- [ ] The device inventory shows which devices are online.
- [ ] Owner-facing settings are reachable without passing installer fields.
- [ ] No user-facing string contains a code identifier, a wire-format id or a
      raw HTTP error.
- [ ] Every write ends in a stated outcome: applied, rejected (with reason) or
      unreachable.
- [ ] The app is fully functional on the device access point with no internet.
- [ ] Icon-only controls have accessible names; the app is navigable with a
      screen reader.
- [ ] Dark and light mode are both correct throughout.
- [ ] Existing devices and stored settings keep working after upgrade, with no
      manual re-entry of tokens or credentials.

---

## Open questions

1. **Discovery mechanism.** Does mDNS browsing work well enough on Android via
   Capacitor to be the primary path, or is a subnet sweep of `/api/version` the
   pragmatic fallback? Decides how much of `[F2]` pays off.
2. **Field metadata ownership.** Device-provided schema `[F5]` or hardcoded in
   the app? Device-provided avoids drift and helps the on-device web UI too,
   but costs flash on the ESP8266.
3. **Localisation.** German is likely the primary language for this user base;
   worth deciding before the phases rewrite most of the strings, since
   retrofitting i18n is far more work than starting with it.

### Resolved

4. ~~Multi-device: scenes and "all off"?~~ **Resolved 2026-09-07:** out of
   scope. One primary device carries the alarm and the light controls; other
   devices appear in a read-only inventory that links to their configuration.
   No switcher, no scenes, no cross-device actions.
5. ~~Colour control: wheel/HSV or labelled R/G/B?~~ **Resolved 2026-09-07:**
   labelled R/G/B. The Light screen's job is tuning three presets the firmware
   stores as RGB, so a wheel adds conversion and no value.

---

## Status log

| Date | Phase | Note |
| --- | --- | --- |
| 2026-09-07 | — | Workbook created from a review of the app and the firmware HTTP contract. |
| 2026-09-07 | — | Baseline recorded: lint 0 errors / 46 warnings, tests 18/18. U39 confirmed by the Ionic error in the test log. |
| 2026-09-08 | 7 | README rewritten around the actual purpose, with screenshots regenerated from the running app against a fake device. A reusable screenshot harness lives in the session scratchpad (fake device + CDP driver); worth committing to `scripts/` if it earns its keep. |
| 2026-09-08 | 2/4 | Firmware `[F2]` implemented: the device answers to `<SensorID>.local` and advertises `_enlightened._tcp`, so it is reachable by name today. Browsing for the service from the app still needs the native-plugin decision in question 1. |
| 2026-09-08 | 6 | Light screen implemented: state and colour swatch first, labelled brightness and RGB with readouts, human mode names, the physical-button presets made explicit, and the armed-alarm warning given actions. |
| 2026-09-08 | 5 | Device configuration implemented: grouped plain-language fields with help and units, installer fields behind a disclosure, secret state surfaced from `HasWiFiPassword`/`HasApiToken`, a restart offer after saving, a dirty guard, and Reset Wi-Fi moved to a danger zone that no longer clobbers `ServerAddress`. |
| 2026-09-08 | 4 | Devices tab implemented: parallel reachability sweep, address-keyed identity, explicit primary device, verified add, per-device config on a child route, first-run card. Setup wizard, `[F2]` and `[F10]` still open. |
| 2026-09-08 | 3 | Alarm screen implemented as the landing tab, on the new domain and codec. Firmware `[F1]`, `[F3]`, `[F9]`, `[F11]` implemented and building for ESP32 and ESP8266. Found and fixed a bootstrap gap the screenshot harness exposed: device selection had been each component's own `ngOnInit` job, so the new landing screen issued requests to `http://undefined/`. |
| 2026-09-08 | 2 | Alarm domain and codec implemented (`time-of-day`, `alarm-schedule`, `alarm-codec`) with 36 TestBed-free specs. |
| 2026-09-08 | 1 | Connection and feedback implemented: typed error classification, `DeviceStore`, a status row on every screen, busy states, Ionic confirmations, inline validation, save confirmation. |
| 2026-09-07 | 3 | Correction: the sunrise **starts** at the alarm time and brightens over `SunriseLightTime` minutes; it does not finish at the alarm time. The earlier "fade starts 05:50" wording in the layout sketch, U25 and Phase 3 was wrong and is fixed. Added U27a on the exact-minute trigger. |
| 2026-09-07 | 0 | Implemented. Angular Material, its prebuilt theme and the two Google Fonts links removed; selects moved to Ionic; action rows became real buttons with per-action busy state; `ion-title` section headers became `ion-list-header`; both broken refreshers moved to their pages; accessible names added to every icon-only control. Two visual checks (dark mode, refresh gesture) still want a device. |
| 2026-09-07 | — | Scope settled: alarm clock first, configuration second, light control third; single primary device plus a read-only inventory. Layout retargeted to Alarm / Light / Devices, phases re-sequenced, `[F11]` added, `[F9]` extended with clock-sync status, questions 4 and 5 resolved. |
