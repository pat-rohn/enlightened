import { assessClock, hasFeature, toDeviceStatus } from './device-status';

describe('toDeviceStatus', () => {
  it('decodes the firmware document', () => {
    const status = toDeviceStatus({
      Version: '2026-09-07-dc2a828',
      UpTimeSeconds: 3600,
      FreeHeap: 45678,
      SensorID: 'Schlafzimmer',
      WiFi: { Connected: true, SSID: 'home', RSSI: -55, IP: '192.168.1.142' },
      Time: { IsSynced: true, Local: '22:31', Weekday: 0, Utc: '2026-09-07T20:31:05.000Z' },
      Alarm: { IsActivated: true, IsRunning: false },
    });

    expect(status.version).toBe('2026-09-07-dc2a828');
    expect(status.wifi.rssi).toBe(-55);
    expect(status.clock.synced).toBeTrue();
    expect(status.clock.local).toEqual({ hours: 22, minutes: 31 });
    expect(status.clock.utc).toEqual(new Date('2026-09-07T20:31:05.000Z'));
    expect(status.alarm.armed).toBeTrue();
  });

  it('survives a document with nothing in it', () => {
    const status = toDeviceStatus({});

    expect(status.clock.synced).toBeFalse();
    expect(status.clock.utc).toBeUndefined();
    expect(status.wifi.connected).toBeFalse();
    expect(status.alarm.armed).toBeFalse();
  });

  it('ignores an unparseable timestamp instead of producing an Invalid Date', () => {
    const status = toDeviceStatus({ Time: { IsSynced: true, Utc: 'not a date' } });

    expect(status.clock.utc).toBeUndefined();
  });
});

describe('hasFeature', () => {
  it('reads the reported feature list', () => {
    const status = toDeviceStatus({ Features: ['sensors', 'leds'] });
    expect(status.sensors.co2Calibration).toBe('none');
    expect(toDeviceStatus({ Sensors: { Co2Calibration: 'ready' } }).sensors.co2Calibration).toBe('ready');
    expect(toDeviceStatus({ Sensors: { Co2Calibration: 'settling' } }).sensors.co2Calibration).toBe('settling');
    expect(toDeviceStatus({ Sensors: { Co2Calibration: 'odd' } }).sensors.co2Calibration).toBe('none');

    expect(status.features).toEqual(['sensors', 'leds']);
    expect(hasFeature(status, 'leds')).toBeTrue();
    expect(hasFeature(status, 'lamp')).toBeFalse();
    expect(hasFeature(status, 'alarm')).toBeFalse();
  });

  it('treats firmware without a feature list as having everything', () => {
    const status = toDeviceStatus({});

    expect(status.features).toBeUndefined();
    expect(hasFeature(status, 'lamp')).toBeTrue();
    expect(hasFeature(undefined, 'alarm')).toBeTrue();
  });

  it('drops entries that are not strings', () => {
    const status = toDeviceStatus({ Features: ['lamp', 3, null] });

    expect(status.features).toEqual(['lamp']);
  });
});

describe('assessClock', () => {
  const now = new Date('2026-09-07T20:31:05.000Z');

  it('is quiet when the clock agrees', () => {
    const assessment = assessClock(
      { synced: true, utc: new Date('2026-09-07T20:31:20.000Z') }, now);

    expect(assessment.kind).toBe('ok');
    expect(assessment.message).toBeUndefined();
  });

  // The device owns the alarm. A clock that never synced will not wake anyone,
  // and nothing else in the app would reveal it.
  it('warns loudly when the clock was never set', () => {
    const assessment = assessClock({ synced: false }, now);

    expect(assessment.kind).toBe('never-synced');
    expect(assessment.message).toContain('not been set');
  });

  it('reports drift in whichever direction, in readable units', () => {
    const ahead = assessClock(
      { synced: true, utc: new Date('2026-09-07T20:39:05.000Z') }, now);
    expect(ahead.kind).toBe('drifting');
    expect(ahead.message).toContain('8 minutes ahead of');

    const behind = assessClock(
      { synced: true, utc: new Date('2026-09-07T18:31:05.000Z') }, now);
    expect(behind.kind).toBe('drifting');
    expect(behind.message).toContain('2 hours behind');
  });

  it('says nothing at all when there is no status endpoint to ask', () => {
    expect(assessClock(undefined, now).kind).toBe('unknown');
    expect(assessClock({ synced: true }, now).kind).toBe('unknown');
  });

  it('respects the tolerance boundary', () => {
    const drift = new Date(now.getTime() + 121_000);

    expect(assessClock({ synced: true, utc: drift }, now, 120).kind).toBe('drifting');
    expect(assessClock({ synced: true, utc: drift }, now, 180).kind).toBe('ok');
  });
});
