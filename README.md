# Enlightened
Sunrise alarm clock and configuration app for ESP32/ESP8266 devices over HTTP.
Compatible with [esp-enlightened](https://github.com/pat-rohn/esp-enlightened).
Uses Angular and Ionic with Capacitor.

The app is an alarm clock first and a device configuration tool second. The
alarm runs on the device, so the phone is never part of whether it goes off —
the app sets the schedule and checks that the device stored it.

## Features
 - **Alarm** — per-weekday sunrise times with weekday/weekend presets, the next
   alarm stated outright, a test run that does not touch the schedule, and a
   warning when the device's own clock is unsynced or drifting
 - **Light** — brightness and colour, and the three colour presets the device's
   physical buttons cycle through
 - **Devices** — which of your devices are answering, and per-device
   configuration: Wi-Fi, backend address, sensors, pins and reporting
 - Sends sensor readings to an [edge-server/backend](https://github.com/pat-rohn/go-iotedge)

Works on the device's own access point with no internet connection, which is
what first-time setup needs.

![The alarm screen](https://raw.githubusercontent.com/pat-rohn/enlightened/main/example-alarm.png)
![The light screen](https://raw.githubusercontent.com/pat-rohn/enlightened/main/example-led-control.png)
![The device list](https://raw.githubusercontent.com/pat-rohn/enlightened/main/example-settings.png)

Planned work and the reasoning behind the current structure are in
[UX_WORKBOOK.md](UX_WORKBOOK.md).

## Get started

Install dependencies:
```bash
npm install
```

Reference: [Ionic with Capacitor](https://capacitorjs.com/docs/getting-started/with-ionic)

### Develop
```bash
ng serve
```

### Test
```bash
npm test -- --watch=false
npm run lint
npm run check:protocol   # device API model vs. ../enlightened-protocol; skips if absent
```

### Open in Android Studio
```bash
npm run build && npx cap sync
npx cap open android
```

### Build APK in Android Studio

- Allow HTTP in `AndroidManifest.xml`:
```xml
<application
    ...
    android:usesCleartextTraffic="true">
</application>
```

- Optional: change the launcher icon (source: `icon.xcf`, export as 1024×1024 `icon.png`)
    - Right-click `app/src/main/res` → New → Image Asset
    - Choose file for foreground layer and a color for background layer
    - Click Next and Finish

- Navigate to Build → Build Bundle(s)/APK(s) → Build APK(s)
