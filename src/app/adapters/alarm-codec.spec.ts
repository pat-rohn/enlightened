import { SunriseSettings } from '../settings';
import { toAlarmSchedule, toSunriseSettings } from './alarm-codec';

function wire(overrides: Partial<SunriseSettings> = {}): SunriseSettings {
  return {
    IsActivated: true,
    SunriseLightTime: 20,
    Monday: { AlarmTime: '06:10', IsActive: true },
    Tuesday: { AlarmTime: '06:10', IsActive: true },
    Wednesday: { AlarmTime: '06:10', IsActive: false },
    Thursday: { AlarmTime: '06:10', IsActive: false },
    Friday: { AlarmTime: '07:30', IsActive: true },
    Saturday: { AlarmTime: '08:30', IsActive: false },
    Sunday: { AlarmTime: '08:30', IsActive: false },
    ...overrides,
  } as SunriseSettings;
}

describe('toAlarmSchedule', () => {
  it('decodes the armed flag, duration and each day', () => {
    const { schedule, unreadableDays } = toAlarmSchedule(wire());

    expect(schedule.armed).toBeTrue();
    expect(schedule.durationMinutes).toBe(20);
    expect(schedule.days.monday).toEqual({ active: true, time: { hours: 6, minutes: 10 } });
    expect(schedule.days.friday).toEqual({ active: true, time: { hours: 7, minutes: 30 } });
    expect(schedule.days.wednesday.active).toBeFalse();
    expect(unreadableDays).toEqual([]);
  });

  // Devices running firmware from before the padding fix send "6:5".
  it('decodes legacy unpadded times without complaint', () => {
    const { schedule, unreadableDays } = toAlarmSchedule(
      wire({ Monday: { AlarmTime: '6:5', IsActive: true } }),
    );

    expect(schedule.days.monday.time).toEqual({ hours: 6, minutes: 5 });
    expect(unreadableDays).toEqual([]);
  });

  // Quietly turning a corrupt stored time into 08:30 is how someone finds out
  // by oversleeping, so the day is reported.
  it('reports a stored time it cannot read instead of hiding the default', () => {
    const { schedule, unreadableDays } = toAlarmSchedule(
      wire({ Monday: { AlarmTime: '25:99', IsActive: true } }),
    );

    expect(unreadableDays).toEqual(['monday']);
    expect(schedule.days.monday.time).toEqual({ hours: 8, minutes: 30 });
    expect(schedule.days.monday.active).toBeTrue();
  });

  it('treats a missing day as the firmware default without reporting it', () => {
    const partial = { IsActivated: true, SunriseLightTime: 15 } as SunriseSettings;

    const { schedule, unreadableDays } = toAlarmSchedule(partial);

    expect(unreadableDays).toEqual([]);
    expect(schedule.days.monday).toEqual({ active: false, time: { hours: 8, minutes: 30 } });
  });

  it('survives absent settings entirely', () => {
    const { schedule } = toAlarmSchedule(undefined);

    expect(schedule.armed).toBeFalse();
    expect(schedule.durationMinutes).toBe(20);
    expect(schedule.days.sunday.active).toBeFalse();
  });

  it('falls back to the firmware default for a nonsensical duration', () => {
    expect(toAlarmSchedule(wire({ SunriseLightTime: 0 })).schedule.durationMinutes).toBe(20);
    expect(toAlarmSchedule(wire({ SunriseLightTime: -5 })).schedule.durationMinutes).toBe(20);
    expect(toAlarmSchedule(
      wire({ SunriseLightTime: 'x' as unknown as number }),
    ).schedule.durationMinutes).toBe(20);
  });

  it('keeps a fractional duration, which the firmware stores as a double', () => {
    expect(toAlarmSchedule(wire({ SunriseLightTime: 12.5 })).schedule.durationMinutes).toBe(12.5);
  });
});

describe('toSunriseSettings', () => {
  it('always sends padded HH:MM', () => {
    const { schedule } = toAlarmSchedule(wire({ Monday: { AlarmTime: '6:5', IsActive: true } }));

    const encoded = toSunriseSettings(schedule);

    expect(encoded.Monday.AlarmTime).toBe('06:05');
  });

  it('round-trips a schedule unchanged', () => {
    const original = wire();
    const { schedule } = toAlarmSchedule(original);

    const reDecoded = toAlarmSchedule(toSunriseSettings(schedule, original)).schedule;

    expect(reDecoded).toEqual(schedule);
  });

  // The firmware merges a whole document, so a field this app does not model
  // is a field reset on the device if it is dropped here.
  it('preserves fields the app does not model', () => {
    const original = {
      ...wire(),
      SomeFutureFlag: true,
      Monday: { AlarmTime: '06:10', IsActive: true, FutureDayField: 7 },
    } as unknown as SunriseSettings;
    const { schedule } = toAlarmSchedule(original);

    const encoded = toSunriseSettings(schedule, original) as unknown as Record<string, unknown>;

    expect(encoded['SomeFutureFlag']).toBeTrue();
    expect((encoded['Monday'] as Record<string, unknown>)['FutureDayField']).toBe(7);
  });

  it('encodes the armed flag and every day\'s active state', () => {
    const { schedule } = toAlarmSchedule(wire({ IsActivated: false }));

    const encoded = toSunriseSettings(schedule);

    expect(encoded.IsActivated).toBeFalse();
    expect(encoded.Monday.IsActive).toBeTrue();
    expect(encoded.Wednesday.IsActive).toBeFalse();
  });
});
