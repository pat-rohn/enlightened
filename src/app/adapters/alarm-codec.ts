import { DaySetting, SunriseSettings } from '../settings';
import {
  AlarmDay, AlarmSchedule, WEEKDAYS, Weekday,
} from '../domain/alarm-schedule';
import { TimeOfDay, formatTimeOfDay, parseTimeOfDay } from '../domain/time-of-day';

/** The firmware's own default when it has no stored alarm time. */
const FIRMWARE_DEFAULT_TIME: TimeOfDay = { hours: 8, minutes: 30 };
/** The firmware's `SunriseSettings()` default, in minutes. */
const FIRMWARE_DEFAULT_DURATION = 20;

/** The firmware keys days by capitalised English name. */
const WIRE_KEY: Readonly<Record<Weekday, keyof SunriseSettings>> = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
};

export interface DecodedSchedule {
  readonly schedule: AlarmSchedule;
  /**
   * Days whose stored time the device sent in a form we could not read.
   *
   * Reported rather than silently defaulted: on an alarm clock, quietly
   * turning an unreadable stored time into 08:30 is how someone finds out by
   * oversleeping. The screen can say which day needs looking at.
   */
  readonly unreadableDays: readonly Weekday[];
}

/**
 * Wire `SunriseSettings` to the domain schedule.
 *
 * This is the only place that knows the firmware sends times as text, that
 * older builds send them unpadded, or that a day may be missing entirely.
 */
export function toAlarmSchedule(wire: SunriseSettings | undefined): DecodedSchedule {
  const days = {} as Record<Weekday, AlarmDay>;
  const unreadableDays: Weekday[] = [];

  for (const weekday of WEEKDAYS) {
    const dayWire = wire?.[WIRE_KEY[weekday]] as DaySetting | undefined;
    const parsed = parseTimeOfDay(dayWire?.AlarmTime);

    // A missing day is the firmware's own default, not corruption; a present
    // but unreadable one is worth telling the user about.
    if (parsed == null && dayWire?.AlarmTime != null) {
      unreadableDays.push(weekday);
    }

    days[weekday] = {
      active: dayWire?.IsActive === true,
      time: parsed ?? FIRMWARE_DEFAULT_TIME,
    };
  }

  const duration = Number(wire?.SunriseLightTime);

  return {
    schedule: {
      armed: wire?.IsActivated === true,
      durationMinutes: Number.isFinite(duration) && duration > 0
        ? duration
        : FIRMWARE_DEFAULT_DURATION,
      days,
    },
    unreadableDays,
  };
}

/**
 * Domain schedule back onto the wire shape, always sending padded `HH:MM`.
 *
 * `previous` is spread through so fields this app does not model survive the
 * round trip — the firmware merges a whole document, so anything dropped here
 * is a field reset on the device.
 */
/**
 * The schedule as the device's SunriseSettings.
 *
 * `previous` used to be threaded through so a write could not drop wire fields
 * this app does not model. The device merges what it is sent now, so it is
 * optional and only kept for callers that still want to send a full object.
 */
export function toSunriseSettings(
  schedule: AlarmSchedule,
  previous?: SunriseSettings,
): SunriseSettings {
  const wire = {
    ...(previous ?? {}),
    IsActivated: schedule.armed,
    SunriseLightTime: schedule.durationMinutes,
  } as SunriseSettings;

  for (const weekday of WEEKDAYS) {
    const day = schedule.days[weekday];
    (wire as unknown as Record<string, DaySetting>)[WIRE_KEY[weekday] as string] = {
      ...((previous?.[WIRE_KEY[weekday]] as DaySetting | undefined) ?? {}),
      IsActive: day.active,
      AlarmTime: formatTimeOfDay(day.time),
    };
  }

  return wire;
}
