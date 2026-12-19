import { TimeOfDay, addMinutes, minutesSinceMidnight } from './time-of-day';

export type Weekday =
  | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

/** Monday first, matching both the firmware's enum and European convention. */
export const WEEKDAYS: readonly Weekday[] = [
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
];

export const WEEKDAY_LABELS: Readonly<Record<Weekday, string>> = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
};

export const WORKDAYS: readonly Weekday[] = WEEKDAYS.slice(0, 5);
export const WEEKEND: readonly Weekday[] = WEEKDAYS.slice(5);

export interface AlarmDay {
  readonly active: boolean;
  readonly time: TimeOfDay;
}

export interface AlarmSchedule {
  /** The master switch: with this off no day fires, whatever it says. */
  readonly armed: boolean;
  /**
   * How long the sunrise takes, in minutes. The light starts dark **at** the
   * alarm time and reaches full brightness this many minutes later — see
   * `startSunrise()` in the firmware. It is not a fade that finishes when the
   * alarm goes off.
   */
  readonly durationMinutes: number;
  readonly days: Readonly<Record<Weekday, AlarmDay>>;
}

export interface NextAlarm {
  readonly weekday: Weekday;
  /** When the light starts coming up. */
  readonly at: Date;
  /** When it reaches full brightness. */
  readonly fullBrightnessAt: Date;
}

/** `Date.getDay()` is Sunday-based; this maps it onto our Monday-first list. */
export function weekdayOf(date: Date): Weekday {
  return WEEKDAYS[(date.getDay() + 6) % 7];
}

/**
 * The next alarm that will actually fire, or undefined if none will.
 *
 * The screen has to state this outright: working out "which of seven rows
 * applies tomorrow, and is tomorrow's row even switched on" is exactly the
 * arithmetic a user should not be doing at bedtime.
 *
 * Looks eight days ahead so that a schedule with a single active day still
 * resolves, and so that today's alarm is skipped once its minute has passed.
 */
export function nextAlarm(schedule: AlarmSchedule, now: Date): NextAlarm | undefined {
  if (!schedule.armed) return undefined;

  for (let offset = 0; offset <= 7; offset++) {
    const candidate = new Date(
      now.getFullYear(), now.getMonth(), now.getDate() + offset,
      0, 0, 0, 0,
    );
    const weekday = weekdayOf(candidate);
    const day = schedule.days[weekday];
    if (day == null || !day.active) continue;

    candidate.setHours(day.time.hours, day.time.minutes, 0, 0);
    // Strictly in the future: an alarm whose minute is passing right now has
    // either already fired or been missed, and either way is not "next".
    if (candidate.getTime() <= now.getTime()) continue;

    const end = addMinutes(day.time, schedule.durationMinutes);
    const fullBrightnessAt = new Date(candidate);
    // Crossing midnight moves the end into the following day.
    if (minutesSinceMidnight(end) < minutesSinceMidnight(day.time)) {
      fullBrightnessAt.setDate(fullBrightnessAt.getDate() + 1);
    }
    fullBrightnessAt.setHours(end.hours, end.minutes, 0, 0);

    return { weekday, at: candidate, fullBrightnessAt };
  }

  return undefined;
}

/** Whether any day is switched on, regardless of the master switch. */
export function hasActiveDay(schedule: AlarmSchedule): boolean {
  return WEEKDAYS.some((weekday) => schedule.days[weekday]?.active);
}

/**
 * Copies one time onto every currently active day.
 *
 * The seven rows almost always want the same time, which is why the old screen
 * meant typing it seven times.
 */
export function applyTimeToActiveDays(
  schedule: AlarmSchedule,
  time: TimeOfDay,
): AlarmSchedule {
  const days = { ...schedule.days } as Record<Weekday, AlarmDay>;
  for (const weekday of WEEKDAYS) {
    if (days[weekday]?.active) {
      days[weekday] = { ...days[weekday], time };
    }
  }
  return { ...schedule, days };
}

/** Switches exactly the given days on and the rest off, for the presets. */
export function setActiveDays(
  schedule: AlarmSchedule,
  active: readonly Weekday[],
): AlarmSchedule {
  const days = { ...schedule.days } as Record<Weekday, AlarmDay>;
  for (const weekday of WEEKDAYS) {
    days[weekday] = { ...days[weekday], active: active.includes(weekday) };
  }
  return { ...schedule, days };
}
