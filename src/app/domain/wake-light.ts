import { WakeLightSettings, WakeState, WakeSwitch } from '../settings';
import { addMinutes, formatTimeOfDay, minutesSinceMidnight, parseTimeOfDay } from './time-of-day';

/** The firmware's limits; a value outside them is refused with a 400. */
export const WAKE_SWITCHES_MAX = 8;
export const WAKE_FADE_MINUTES_MAX = 120;
export const WAKE_STATES: readonly WakeState[] = ['off', 'red', 'orange', 'green'];

function minutesOf(entry: WakeSwitch): number {
  const time = parseTimeOfDay(entry.At);
  return time == null ? -1 : minutesSinceMidnight(time);
}

/** In time order, as the device applies them. */
export function sortSchedule(schedule: readonly WakeSwitch[]): WakeSwitch[] {
  return [...schedule].sort((a, b) => minutesOf(a) - minutesOf(b));
}

/** Times used by more than one entry; the device refuses such a schedule. */
export function duplicateTimes(schedule: readonly WakeSwitch[]): string[] {
  const seen = new Map<number, number>();
  for (const entry of schedule) {
    const minutes = minutesOf(entry);
    seen.set(minutes, (seen.get(minutes) ?? 0) + 1);
  }
  return [...seen.entries()]
    .filter(([minutes, count]) => count > 1 && minutes >= 0)
    .map(([minutes]) => formatTimeOfDay({ hours: Math.floor(minutes / 60), minutes: minutes % 60 }));
}

/** The first free half hour from noon on, for a new entry. */
export function freeTime(schedule: readonly WakeSwitch[]): string {
  const used = new Set(schedule.map(minutesOf));
  let time = { hours: 12, minutes: 0 };
  for (let step = 0; step < 48 && used.has(minutesSinceMidnight(time)); step++) {
    time = addMinutes(time, 30);
  }
  return formatTimeOfDay(time);
}

export function clampFade(minutes: number): number {
  return Math.min(WAKE_FADE_MINUTES_MAX, Math.max(0, Math.round(Number(minutes) || 0)));
}

export function clampChannel(value: number): number {
  return Math.min(255, Math.max(0, Math.round(Number(value) || 0)));
}

/** Whether the schedule can be written as it is. */
export function canWrite(settings: WakeLightSettings): boolean {
  return settings.Schedule.length <= WAKE_SWITCHES_MAX
    && duplicateTimes(settings.Schedule).length === 0
    && settings.Schedule.every((entry) => minutesOf(entry) >= 0);
}
