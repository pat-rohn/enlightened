import {
  addMinutes, formatTimeOfDay, minutesSinceMidnight, parseTimeOfDay, timeOfDayOf,
} from './time-of-day';

describe('parseTimeOfDay', () => {
  // Firmware from 2026-09-07 writes "HH:MM"; everything stored by an earlier
  // build carries "H:M", and those devices are still in use.
  it('reads both the padded and the legacy unpadded form', () => {
    expect(parseTimeOfDay('06:05')).toEqual({ hours: 6, minutes: 5 });
    expect(parseTimeOfDay('6:5')).toEqual({ hours: 6, minutes: 5 });
    expect(parseTimeOfDay('6:05')).toEqual({ hours: 6, minutes: 5 });
    expect(parseTimeOfDay('0:0')).toEqual({ hours: 0, minutes: 0 });
    expect(parseTimeOfDay('23:59')).toEqual({ hours: 23, minutes: 59 });
  });

  it('tolerates surrounding blanks', () => {
    expect(parseTimeOfDay('  7:30 ')).toEqual({ hours: 7, minutes: 30 });
  });

  // The same set the firmware refuses. A value the app accepts must be a value
  // the device accepts, or the user gets a 400 they cannot explain.
  it('refuses everything the firmware refuses', () => {
    const rejected = [
      '24:00', '23:60', '-1:00', '', '6', '6:', ':30', '6:5:7', 'ab:cd',
      '006:00', '6:000', '6:5x', '6.5', '0630',
    ];
    for (const candidate of rejected) {
      expect(parseTimeOfDay(candidate)).withContext(candidate).toBeUndefined();
    }
  });

  it('refuses absent input rather than defaulting', () => {
    expect(parseTimeOfDay(null)).toBeUndefined();
    expect(parseTimeOfDay(undefined)).toBeUndefined();
  });
});

describe('formatTimeOfDay', () => {
  it('always pads to HH:MM', () => {
    expect(formatTimeOfDay({ hours: 6, minutes: 5 })).toBe('06:05');
    expect(formatTimeOfDay({ hours: 0, minutes: 0 })).toBe('00:00');
    expect(formatTimeOfDay({ hours: 23, minutes: 59 })).toBe('23:59');
  });

  it('round-trips every minute of the day', () => {
    for (let minute = 0; minute < 1440; minute++) {
      const time = { hours: Math.floor(minute / 60), minutes: minute % 60 };
      expect(parseTimeOfDay(formatTimeOfDay(time))).toEqual(time);
    }
  });
});

describe('addMinutes', () => {
  it('advances within the day', () => {
    expect(addMinutes({ hours: 6, minutes: 10 }, 20)).toEqual({ hours: 6, minutes: 30 });
    expect(addMinutes({ hours: 6, minutes: 50 }, 20)).toEqual({ hours: 7, minutes: 10 });
  });

  // A late alarm with a long sunrise ends the next day.
  it('wraps past midnight', () => {
    expect(addMinutes({ hours: 23, minutes: 50 }, 20)).toEqual({ hours: 0, minutes: 10 });
  });

  it('handles a fractional duration, which the firmware stores as a double', () => {
    expect(addMinutes({ hours: 6, minutes: 0 }, 20.4)).toEqual({ hours: 6, minutes: 20 });
  });
});

describe('minutesSinceMidnight and timeOfDayOf', () => {
  it('converts consistently', () => {
    expect(minutesSinceMidnight({ hours: 6, minutes: 5 })).toBe(365);
    expect(timeOfDayOf(new Date(2026, 8, 7, 6, 5))).toEqual({ hours: 6, minutes: 5 });
  });
});
