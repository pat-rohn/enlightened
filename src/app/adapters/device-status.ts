import { TimeOfDay, parseTimeOfDay } from '../domain/time-of-day';

/**
 * What `GET /api/status` reports, in domain terms.
 *
 * Only firmware from 2026-09-07 onwards serves it; older devices answer 404
 * and the app carries on without it.
 */
export interface DeviceStatus {
  readonly version: string;
  readonly upTimeSeconds: number;
  readonly freeHeap: number;
  readonly sensorId: string;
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

  const utcText = asString(time['Utc']);
  const utcMillis = utcText.length > 0 ? Date.parse(utcText) : NaN;

  return {
    version: asString(doc['Version']),
    upTimeSeconds: asNumber(doc['UpTimeSeconds']),
    freeHeap: asNumber(doc['FreeHeap']),
    sensorId: asString(doc['SensorID']),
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
  };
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
