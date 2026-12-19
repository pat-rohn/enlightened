import {
  AlarmSchedule, WEEKDAYS, Weekday, WEEKEND, WORKDAYS,
  applyTimeToActiveDays, hasActiveDay, nextAlarm, setActiveDays, weekdayOf,
} from './alarm-schedule';

function schedule(overrides: Partial<AlarmSchedule> = {}): AlarmSchedule {
  const days = {} as Record<Weekday, { active: boolean; time: { hours: number; minutes: number } }>;
  for (const weekday of WEEKDAYS) {
    days[weekday] = { active: false, time: { hours: 8, minutes: 30 } };
  }
  return { armed: true, durationMinutes: 20, days, ...overrides };
}

function withDays(
  active: readonly Weekday[],
  time = { hours: 6, minutes: 10 },
  overrides: Partial<AlarmSchedule> = {},
): AlarmSchedule {
  const base = schedule(overrides);
  const days = { ...base.days };
  for (const weekday of active) {
    days[weekday] = { active: true, time };
  }
  return { ...base, days };
}

// 2026-09-07 is a Monday.
const mondayMorning = new Date(2026, 8, 7, 5, 0);

describe('weekdayOf', () => {
  it('maps a Sunday-based getDay() onto a Monday-first week', () => {
    expect(weekdayOf(new Date(2026, 8, 7))).toBe('monday');
    expect(weekdayOf(new Date(2026, 8, 12))).toBe('saturday');
    expect(weekdayOf(new Date(2026, 8, 13))).toBe('sunday');
  });
});

describe('nextAlarm', () => {
  it('finds today when its time has not passed yet', () => {
    const next = nextAlarm(withDays(['monday']), mondayMorning);

    expect(next?.weekday).toBe('monday');
    expect(next?.at).toEqual(new Date(2026, 8, 7, 6, 10));
  });

  // The light starts dark at the alarm time and brightens over
  // durationMinutes, so full brightness lands after it -- not before.
  it('reports full brightness after the alarm time, not before it', () => {
    const next = nextAlarm(withDays(['monday']), mondayMorning);

    expect(next?.fullBrightnessAt).toEqual(new Date(2026, 8, 7, 6, 30));
  });

  it('rolls a sunrise that crosses midnight into the next day', () => {
    const next = nextAlarm(
      withDays(['monday'], { hours: 23, minutes: 50 }),
      new Date(2026, 8, 7, 12, 0),
    );

    expect(next?.at).toEqual(new Date(2026, 8, 7, 23, 50));
    expect(next?.fullBrightnessAt).toEqual(new Date(2026, 8, 8, 0, 10));
  });

  // An alarm whose minute is passing right now has already fired or been
  // missed; either way it is not the *next* one.
  it('skips today once the alarm time has passed', () => {
    const next = nextAlarm(withDays(['monday']), new Date(2026, 8, 7, 6, 10));

    expect(next?.at).toEqual(new Date(2026, 8, 14, 6, 10));
  });

  it('finds the next active day later in the week', () => {
    const next = nextAlarm(withDays(['thursday']), mondayMorning);

    expect(next?.weekday).toBe('thursday');
    expect(next?.at).toEqual(new Date(2026, 8, 10, 6, 10));
  });

  it('wraps into next week when the only active day is behind us', () => {
    // Sunday is the day before this Monday in a Monday-first week.
    const next = nextAlarm(withDays(['sunday']), mondayMorning);

    expect(next?.at).toEqual(new Date(2026, 8, 13, 6, 10));
  });

  it('picks the earliest of several active days, each with its own time', () => {
    let s = withDays(['monday'], { hours: 7, minutes: 0 });
    s = { ...s, days: { ...s.days, wednesday: { active: true, time: { hours: 6, minutes: 0 } } } };

    const next = nextAlarm(s, mondayMorning);

    // Monday 07:00 is sooner than Wednesday 06:00.
    expect(next?.weekday).toBe('monday');
    expect(next?.at).toEqual(new Date(2026, 8, 7, 7, 0));
  });

  // The master switch has to win, otherwise the screen promises an alarm that
  // the device will not fire.
  it('reports nothing when the schedule is disarmed', () => {
    expect(nextAlarm(withDays(['monday'], { hours: 6, minutes: 10 }, { armed: false }), mondayMorning))
      .toBeUndefined();
  });

  it('reports nothing when no day is active', () => {
    expect(nextAlarm(schedule(), mondayMorning)).toBeUndefined();
  });
});

describe('schedule editing', () => {
  it('knows whether any day is switched on', () => {
    expect(hasActiveDay(schedule())).toBeFalse();
    expect(hasActiveDay(withDays(['friday']))).toBeTrue();
  });

  // The seven rows nearly always want the same time; typing it seven times was
  // the old screen's real cost.
  it('copies a time onto the active days only', () => {
    const s = withDays(['monday', 'tuesday'], { hours: 6, minutes: 10 });

    const updated = applyTimeToActiveDays(s, { hours: 7, minutes: 45 });

    expect(updated.days.monday.time).toEqual({ hours: 7, minutes: 45 });
    expect(updated.days.tuesday.time).toEqual({ hours: 7, minutes: 45 });
    // Untouched, so switching Sunday on later does not inherit a surprise.
    expect(updated.days.sunday.time).toEqual({ hours: 8, minutes: 30 });
    expect(updated.days.sunday.active).toBeFalse();
  });

  it('applies the workday and weekend presets', () => {
    const workdays = setActiveDays(schedule(), WORKDAYS);
    expect(WORKDAYS.every((d) => workdays.days[d].active)).toBeTrue();
    expect(WEEKEND.some((d) => workdays.days[d].active)).toBeFalse();

    const weekend = setActiveDays(workdays, WEEKEND);
    expect(WORKDAYS.some((d) => weekend.days[d].active)).toBeFalse();
    expect(WEEKEND.every((d) => weekend.days[d].active)).toBeTrue();
  });

  it('keeps each day\'s time when toggling which days are active', () => {
    const s = withDays(['monday'], { hours: 6, minutes: 10 });

    const updated = setActiveDays(s, ['monday', 'saturday']);

    expect(updated.days.monday.time).toEqual({ hours: 6, minutes: 10 });
    expect(updated.days.saturday.active).toBeTrue();
  });

  it('does not mutate the schedule it was given', () => {
    const s = withDays(['monday'], { hours: 6, minutes: 10 });

    applyTimeToActiveDays(s, { hours: 9, minutes: 0 });
    setActiveDays(s, WEEKEND);

    expect(s.days.monday.time).toEqual({ hours: 6, minutes: 10 });
    expect(s.days.saturday.active).toBeFalse();
  });
});
