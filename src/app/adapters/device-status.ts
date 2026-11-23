import { TimeOfDay, parseTimeOfDay } from '../domain/time-of-day';

/** The API contract this app speaks. A device reporting anything else is not
 * one this build can talk to, and says so rather than failing per-request. */
export const SUPPORTED_API_VERSION = 2;

/**
 * What `GET /api/status` reports, in domain terms.
 *
 * This is the app's single read: version, connectivity, clock, light and
 * sensors all arrive together, so opening a screen costs one request.
 */
export interface DeviceStatus {
  readonly apiVersion: number;
  readonly version: string;
  readonly upTimeSeconds: number;
  readonly freeHeap: number;
  readonly sensorId: string;
  /**
   * What the firmware build can do (`Features`). Undefined for firmware that
   * does not report it, which has everything; see {@link hasFeature}.
   */
  readonly features?: readonly DeviceFeature[];
  readonly wifi: {
    readonly connected: boolean;
    readonly ssid: string;
    readonly rssi: number;
    readonly ip: string;
  };
  readonly clock: DeviceClock;
  readonly alarm: {
    readonly armed: boolean;
    readonly running: boolean;
  };
  readonly light: DeviceLight;
  readonly sensors: DeviceSensors;
  /** Undefined on firmware without the wake light. */
  readonly wakeLight?: DeviceWakeLight;
}

/** What the wake light shows now. `no-clock` shows red. */
export type WakeLightStatus = 'disabled' | 'no-clock' | 'off' | 'red' | 'orange' | 'green';

export interface DeviceWakeLight {
  readonly state: WakeLightStatus;
  /** Moving towards the next state in the schedule. */
  readonly fading: boolean;
}

const WAKE_STATUSES: readonly WakeLightStatus[] =
  ['disabled', 'no-clock', 'off', 'red', 'orange', 'green'];

function toWakeLight(wire: unknown): DeviceWakeLight | undefined {
  if (wire == null || typeof wire !== 'object') return undefined;
  const doc = wire as Record<string, unknown>;
  const state = WAKE_STATUSES.find((candidate) => candidate === doc['State']);
  return state === undefined ? undefined : { state, fading: doc['Fading'] === true };
}

/** Capabilities a firmware build may report. ESP8266 sensor nodes lack
 * `lamp`, `alarm`, `ota` and `display`. */
export type DeviceFeature = 'sensors' | 'leds' | 'lamp' | 'alarm' | 'ota' | 'display';

/**
 * Whether the device's firmware has `feature`. A device that reports no
 * feature list is older firmware and has them all, and so does a device whose
 * status has not arrived yet: hiding controls on a guess would be worse.
 */
export function hasFeature(status: DeviceStatus | undefined, feature: DeviceFeature): boolean {
  const features = status?.features;
  return features === undefined || features.includes(feature);
}

/**
 * What the strip is doing, and which of the device's writers last set it.
 *
 * `owner` is why the light screen can say *why* a change was overwritten. Five
 * things drive the strip -- this app, the sunrise, a sensor reading in pulse
 * mode, MQTT and the physical buttons -- and without this the app could only
 * guess from whether the alarm happened to be armed.
 */
export interface DeviceLight {
  readonly hasStrip: boolean;
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly brightness: number;
  readonly mode: number;
  readonly owner: 'manual' | 'sunrise' | 'mqtt' | 'button' | 'sensor';
}

export interface SensorReading {
  readonly name: string;
  readonly value: number;
  readonly unit: string;
}

/** `none` also covers older firmware, which does not report this. */
export type Co2Calibration = 'none' | 'settling' | 'ready';

export interface DeviceSensors {
  /** Age of the cached readings, or undefined when nothing has been measured. */
  readonly ageSeconds?: number;
  readonly values: readonly SensorReading[];
  /** Whether the device's CO2 sensor can be calibrated now. */
  readonly co2Calibration: Co2Calibration;
}

export interface DeviceClock {
  /** Whether NTP has ever answered. A device that never synced will not wake anyone. */
  readonly synced: boolean;
  /** The device's local wall-clock time — what the alarm is compared against. */
  readonly local?: TimeOfDay;
  /** Device weekday, Monday = 0, matching the firmware's enum. */
  readonly weekday?: number;
  /** Device time in UTC, used to measure drift independently of timezone. */
  readonly utc?: Date;
}

function asNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Wire status to domain, tolerating any field being absent. */
export function toDeviceStatus(wire: unknown): DeviceStatus {
  const doc = (wire ?? {}) as Record<string, unknown>;
  const wifi = (doc['WiFi'] ?? {}) as Record<string, unknown>;
  const time = (doc['Time'] ?? {}) as Record<string, unknown>;
  const alarm = (doc['Alarm'] ?? {}) as Record<string, unknown>;
  const light = (doc['Light'] ?? {}) as Record<string, unknown>;
  const sensors = (doc['Sensors'] ?? {}) as Record<string, unknown>;
  // -1 is the firmware's "never measured", which is not an age.
  const age = asNumber(sensors['AgeSeconds'], -1);

  const utcText = asString(time['Utc']);
  const utcMillis = utcText.length > 0 ? Date.parse(utcText) : NaN;

  return {
    apiVersion: asNumber(doc['ApiVersion']),
    version: asString(doc['Version']),
    upTimeSeconds: asNumber(doc['UpTimeSeconds']),
    freeHeap: asNumber(doc['FreeHeap']),
    sensorId: asString(doc['SensorID']),
    features: Array.isArray(doc['Features'])
      ? (doc['Features'] as unknown[]).filter(
          (feature): feature is DeviceFeature => typeof feature === 'string')
      : undefined,
    wifi: {
      connected: wifi['Connected'] === true,
      ssid: asString(wifi['SSID']),
      rssi: asNumber(wifi['RSSI']),
      ip: asString(wifi['IP']),
    },
    clock: {
      synced: time['IsSynced'] === true,
      local: parseTimeOfDay(asString(time['Local'])),
      weekday: time['Weekday'] == null ? undefined : asNumber(time['Weekday']),
      utc: Number.isFinite(utcMillis) ? new Date(utcMillis) : undefined,
    },
    alarm: {
      armed: alarm['IsActivated'] === true,
      running: alarm['IsRunning'] === true,
    },
    light: {
      hasStrip: light['HasStrip'] === true,
      red: asNumber(light['Red']),
      green: asNumber(light['Green']),
      blue: asNumber(light['Blue']),
      brightness: asNumber(light['Brightness']),
      mode: asNumber(light['Mode']),
      owner: asOwner(light['Owner']),
    },
    sensors: {
      ageSeconds: age < 0 ? undefined : age,
      values: Array.isArray(sensors['Values'])
        ? (sensors['Values'] as unknown[]).reduce<SensorReading[]>(
            (kept, wire) => kept.concat(toReading(wire)), [])
        : [],
      co2Calibration: asCo2Calibration(sensors['Co2Calibration']),
    },
    wakeLight: toWakeLight(doc['WakeLight']),
  };
}

const OWNERS = ['manual', 'sunrise', 'mqtt', 'button', 'sensor'] as const;

function asCo2Calibration(value: unknown): Co2Calibration {
  return value === 'settling' || value === 'ready' ? value : 'none';
}

function asOwner(value: unknown): DeviceLight['owner'] {
  return (OWNERS as readonly string[]).includes(value as string)
    ? (value as DeviceLight['owner'])
    : 'manual';
}

/** Drops a reading rather than rendering "NaN undefined" in the sensor strip. */
function toReading(wire: unknown): SensorReading[] {
  const entry = (wire ?? {}) as Record<string, unknown>;
  const name = asString(entry['Name']);
  const value = Number(entry['Value']);
  if (name.length === 0 || !Number.isFinite(value)) return [];
  return [{ name, value, unit: asString(entry['Unit']) }];
}

/** Readings older than twice the measurement interval are shown as stale. */
export function sensorsAreStale(
  sensors: DeviceSensors, measureIntervalSeconds: number,
): boolean {
  return sensors.ageSeconds != null
    && sensors.ageSeconds > Math.max(measureIntervalSeconds, 1) * 2;
}

/** How wrong the device clock is, and whether that is worth saying out loud. */
export interface ClockAssessment {
  readonly kind: 'ok' | 'unknown' | 'never-synced' | 'drifting';
  readonly driftSeconds?: number;
  readonly message?: string;
}

/**
 * A device clock that is unset or wrong is the likeliest reason an alarm does
 * not go off, and the firmware makes it worse by triggering only on an exact
 * hour-and-minute match — miss the minute and the day is skipped silently.
 *
 * Drift is measured against the device's UTC timestamp rather than its local
 * wall clock, so a phone in a different timezone to the device's hardcoded CET
 * does not produce a spurious warning.
 */
export function assessClock(
  clock: DeviceClock | undefined,
  now: Date,
  toleranceSeconds = 120,
): ClockAssessment {
  if (clock == null) {
    return { kind: 'unknown' };
  }

  if (!clock.synced) {
    return {
      kind: 'never-synced',
      message: 'The device clock has not been set from the internet, so alarms may not go off at the right time.',
    };
  }

  if (clock.utc == null) {
    return { kind: 'unknown' };
  }

  const driftSeconds = Math.round((clock.utc.getTime() - now.getTime()) / 1000);
  if (Math.abs(driftSeconds) <= toleranceSeconds) {
    return { kind: 'ok', driftSeconds };
  }

  const minutes = Math.round(Math.abs(driftSeconds) / 60);
  const amount = minutes >= 60
    ? `${Math.round(minutes / 60)} hour${Math.round(minutes / 60) === 1 ? '' : 's'}`
    : `${minutes} minute${minutes === 1 ? '' : 's'}`;

  return {
    kind: 'drifting',
    driftSeconds,
    message: `The device clock is ${amount} ${driftSeconds > 0 ? 'ahead of' : 'behind'} this phone, so alarms will go off at the wrong time.`,
  };
}
