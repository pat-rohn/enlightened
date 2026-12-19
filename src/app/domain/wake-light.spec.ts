import { WakeLightSettings } from '../settings';
import { canWrite, clampChannel, clampFade, duplicateTimes, freeTime, sortSchedule } from './wake-light';

function wake(overrides: Partial<WakeLightSettings> = {}): WakeLightSettings {
  return {
    Leds: 2,
    Red: { Red: 24, Green: 0, Blue: 0 },
    Orange: { Red: 64, Green: 24, Blue: 0 },
    Green: { Red: 0, Green: 48, Blue: 0 },
    Schedule: [
      { At: '19:30', State: 'red', FadeMinutes: 15 },
      { At: '07:30', State: 'green', FadeMinutes: 15 },
    ],
    ...overrides,
  };
}

describe('wake light schedule', () => {
  it('sorts by time of day, reading the legacy unpadded form too', () => {
    const sorted = sortSchedule([
      { At: '19:30', State: 'red' }, { At: '7:05', State: 'green' }, { At: '06:45', State: 'orange' },
    ]);
    expect(sorted.map((entry) => entry.At)).toEqual(['06:45', '7:05', '19:30']);
  });

  it('finds times used twice, as the device would refuse them', () => {
    expect(duplicateTimes(wake().Schedule)).toEqual([]);
    expect(duplicateTimes([{ At: '07:00', State: 'red' }, { At: '7:00', State: 'green' }]))
      .toEqual(['07:00']);
  });

  it('only writes what the device accepts', () => {
    expect(canWrite(wake())).toBeTrue();
    expect(canWrite(wake({ Schedule: [{ At: '07:00', State: 'red' }, { At: '07:00', State: 'green' }] })))
      .toBeFalse();
    expect(canWrite(wake({ Schedule: [{ At: '25:00', State: 'red' }] }))).toBeFalse();
    const nine = Array.from({ length: 9 }, (_, i) => ({ At: `0${i}:00`, State: 'red' as const }));
    expect(canWrite(wake({ Schedule: nine }))).toBeFalse();
  });

  it('offers the first free half hour from noon for a new entry', () => {
    expect(freeTime(wake().Schedule)).toBe('12:00');
    expect(freeTime([{ At: '12:00', State: 'red' }, { At: '12:30', State: 'red' }])).toBe('13:00');
  });

  it('clamps fades and colour channels to the firmware limits', () => {
    expect(clampFade(-3)).toBe(0);
    expect(clampFade(500)).toBe(120);
    expect(clampFade(14.6)).toBe(15);
    expect(clampChannel(300)).toBe(255);
    expect(clampChannel(Number.NaN)).toBe(0);
  });
});
