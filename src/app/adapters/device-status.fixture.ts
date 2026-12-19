import { DeviceStatus, SUPPORTED_API_VERSION } from './device-status';

/**
 * A plausible `GET /api/status` reply, for specs that need one but are not
 * about its contents.
 *
 * It exists because /api/status is now the app's single read: almost every
 * screen calls it, so almost every spec has to stub it, and hand-rolling a
 * seven-field nested object in each one is how they drift apart.
 */
export function deviceStatus(overrides: Partial<DeviceStatus> = {}): DeviceStatus {
  return {
    apiVersion: SUPPORTED_API_VERSION,
    version: '2026-09-09-abc1234',
    upTimeSeconds: 120,
    freeHeap: 180000,
    sensorId: 'Schlafzimmer',
    wifi: { connected: true, ssid: 'Home', rssi: -55, ip: '192.168.1.31' },
    clock: { synced: true, weekday: 2 },
    alarm: { armed: false, running: false },
    light: {
      hasStrip: true, red: 128, green: 64, blue: 24,
      brightness: 50, mode: 1, owner: 'manual',
    },
    sensors: { ageSeconds: undefined, values: [], co2Calibration: 'none' },
    ...overrides,
  };
}
