/**
 * A wall-clock time of day, with no date and no timezone.
 *
 * Exists so that the firmware's loose textual form is converted exactly once,
 * at the boundary, instead of every screen re-deriving hours and minutes from
 * a string it hopes is well formed.
 */
export interface TimeOfDay {
  readonly hours: number;
  readonly minutes: number;
}

export const MIDNIGHT: TimeOfDay = { hours: 0, minutes: 0 };

/**
 * Parses the firmware's alarm-time text, returning undefined for anything it
 * cannot read.
 *
 * Accepts `HH:MM` and the unpadded `H:M`: firmware from 2026-09-07 onwards
 * writes padded times, but every configuration stored by an earlier build
 * carries unpadded ones, and the app has to keep reading those.
 *
 * The rules deliberately mirror `parseTimeOfDay()` in the firmware
 * (`esp-enlightened: src/domain/configuration_codec.cpp`) so that a value the
 * app accepts is a value the device will accept. Both refuse out-of-range
 * numbers, non-digits, a missing or repeated colon, fields longer than two
 * digits, and trailing junk.
 */
export function parseTimeOfDay(text: string | null | undefined): TimeOfDay | undefined {
  if (text == null) return undefined;

  const match = /^\s*(\d{1,2}):(\d{1,2})\s*$/.exec(text);
  if (match == null) return undefined;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return undefined;

  return { hours, minutes };
}

/** Always `HH:MM`, which is the only form the app sends. */
export function formatTimeOfDay(time: TimeOfDay): string {
  const hours = String(time.hours).padStart(2, '0');
  const minutes = String(time.minutes).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/** Minutes since midnight, for comparing and ordering times. */
export function minutesSinceMidnight(time: TimeOfDay): number {
  return time.hours * 60 + time.minutes;
}

export function isSameTimeOfDay(a: TimeOfDay, b: TimeOfDay): boolean {
  return a.hours === b.hours && a.minutes === b.minutes;
}

/**
 * The wall-clock time `minutes` after `time`, wrapping past midnight.
 * Used to say when a sunrise that starts at the alarm time finishes.
 */
export function addMinutes(time: TimeOfDay, minutes: number): TimeOfDay {
  const total = ((minutesSinceMidnight(time) + Math.round(minutes)) % 1440 + 1440) % 1440;
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/** The time of day of a `Date`, in local time. */
export function timeOfDayOf(date: Date): TimeOfDay {
  return { hours: date.getHours(), minutes: date.getMinutes() };
}
