import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { AlarmStore } from './alarm.store';
import { LedcontrolService } from '../services/ledcontrol.service';
import { LocalstorageService } from '../services/localstorage.service';
import { DeviceSettings, SunriseSettings } from '../settings';
import { WORKDAYS } from '../domain/alarm-schedule';

function sunrise(overrides: Partial<SunriseSettings> = {}): SunriseSettings {
  return {
    IsActivated: true,
    SunriseLightTime: 20,
    Monday: { AlarmTime: '06:10', IsActive: true },
    Tuesday: { AlarmTime: '06:10', IsActive: true },
    Wednesday: { AlarmTime: '06:10', IsActive: false },
    Thursday: { AlarmTime: '06:10', IsActive: false },
    Friday: { AlarmTime: '06:10', IsActive: false },
    Saturday: { AlarmTime: '08:30', IsActive: false },
    Sunday: { AlarmTime: '08:30', IsActive: false },
    ...overrides,
  } as SunriseSettings;
}

function settings(overrides: Partial<DeviceSettings> = {}): DeviceSettings {
  return {
    SensorID: 'Schlafzimmer',
    NumberOfLEDs: 30,
    SunriseSettings: sunrise(),
    ...overrides,
  } as unknown as DeviceSettings;
}

describe('AlarmStore', () => {
  let store: AlarmStore;
  let service: jasmine.SpyObj<LedcontrolService>;

  beforeEach(() => {
    service = jasmine.createSpyObj<LedcontrolService>('LedcontrolService', [
      'getStatus', 'getDeviceSettings', 'applyDeviceSettings', 'testAlarm',
    ]);
    service.getStatus.and.returnValue(of(undefined));
    service.getDeviceSettings.and.returnValue(of(settings()));
    service.applyDeviceSettings.and.returnValue(of({}));
    service.testAlarm.and.returnValue(of({}));

    // The store awaits the device bootstrap before its first request, so a
    // stub stands in for the storage service here.
    const storage = {
      ready: Promise.resolve({
        CurrentDevice: { Name: 'Schlafzimmer', Address: '1.2.3.4' },
        KnownDevices: [],
      }),
    } as unknown as LocalstorageService;

    TestBed.configureTestingModule({
      providers: [
        AlarmStore,
        { provide: LedcontrolService, useValue: service },
        { provide: LocalstorageService, useValue: storage },
      ],
    });
    store = TestBed.inject(AlarmStore);
  });

  it('loads the schedule from the device', async () => {
    await store.load();

    expect(store.status()).toBe('ready');
    expect(store.schedule()?.armed).toBeTrue();
    expect(store.schedule()?.days.monday).toEqual(
      { active: true, time: { hours: 6, minutes: 10 } });
  });

  // Old firmware has no /api/status, and that must not stop the screen working.
  it('loads without the status endpoint', async () => {
    await store.load();

    expect(store.clock()).toBeUndefined();
    expect(store.status()).toBe('ready');
  });

  it('reports a failed load rather than showing an empty schedule', async () => {
    service.getDeviceSettings.and.returnValue(throwError(() => ({ status: 0 })));

    await store.load();

    expect(store.status()).toBe('failed');
    expect(store.schedule()).toBeUndefined();
  });

  it('tracks whether there is anything to save', async () => {
    await store.load();
    expect(store.dirty()).toBeFalse();
    expect(store.canSave()).toBeFalse();

    store.setArmed(false);

    expect(store.dirty()).toBeTrue();
    expect(store.canSave()).toBeTrue();
  });

  it('reverts to what the device last confirmed', async () => {
    await store.load();
    store.setDayTime('monday', { hours: 5, minutes: 0 });
    expect(store.dirty()).toBeTrue();

    store.revert();

    expect(store.dirty()).toBeFalse();
    expect(store.schedule()?.days.monday.time).toEqual({ hours: 6, minutes: 10 });
  });

  it('sends padded times and keeps the rest of the config document', async () => {
    await store.load();
    store.setDayTime('monday', { hours: 6, minutes: 5 });

    await store.save();

    const sent = service.applyDeviceSettings.calls.mostRecent().args[0];
    expect(sent.SunriseSettings.Monday.AlarmTime).toBe('06:05');
    // Untouched fields must survive: the firmware merges whole documents.
    expect(sent.SensorID).toBe('Schlafzimmer');
    expect(sent.NumberOfLEDs).toBe(30);
  });

  // The old screen polled six times comparing JSON and then gave up in
  // silence. Confirmation now has a return value the caller must respect.
  it('confirms a save only when the device reads the value back', async () => {
    await store.load();
    store.setDayTime('monday', { hours: 6, minutes: 5 });
    service.getDeviceSettings.and.returnValue(
      of(settings({ SunriseSettings: sunrise({ Monday: { AlarmTime: '06:05', IsActive: true } }) })));

    await expectAsync(store.save()).toBeResolvedTo(true);
    expect(store.dirty()).toBeFalse();
  });

  it('does not confirm a save the device never stored', async () => {
    await store.load();
    store.setDayTime('monday', { hours: 6, minutes: 5 });
    // The device keeps answering with the old value.

    await expectAsync(store.save()).toBeResolvedTo(false);
    // The edit stays on screen, so it is not lost.
    expect(store.schedule()?.days.monday.time).toEqual({ hours: 6, minutes: 5 });
    expect(store.dirty()).toBeTrue();
  });

  it('does not confirm a save the device refused', async () => {
    await store.load();
    store.setArmed(false);
    service.applyDeviceSettings.and.returnValue(throwError(() => ({ status: 400 })));

    await expectAsync(store.save()).toBeResolvedTo(false);
    expect(store.status()).toBe('ready');
  });

  it('applies the workday preset without losing the stored times', async () => {
    await store.load();

    store.applyPreset(WORKDAYS);

    expect(store.schedule()?.days.friday.active).toBeTrue();
    expect(store.schedule()?.days.friday.time).toEqual({ hours: 6, minutes: 10 });
    expect(store.schedule()?.days.saturday.active).toBeFalse();
  });

  // A zero-length sunrise never lights up and the firmware does not refuse it,
  // so the app has to.
  it('keeps the sunrise length usable', async () => {
    await store.load();

    store.setDurationMinutes(0);
    expect(store.schedule()?.durationMinutes).toBe(1);

    store.setDurationMinutes(-5);
    expect(store.schedule()?.durationMinutes).toBe(1);

    store.setDurationMinutes(9999);
    expect(store.schedule()?.durationMinutes).toBe(120);
  });

  it('marks a sunrise as running once a test starts', async () => {
    await store.load();
    expect(store.running()).toBeFalse();

    await expectAsync(store.testAlarm(30)).toBeResolvedTo(true);

    expect(service.testAlarm).toHaveBeenCalledWith(30);
    expect(store.running()).toBeTrue();
  });

  it('reports a refused test', async () => {
    await store.load();
    service.testAlarm.and.returnValue(throwError(() => ({ status: 409 })));

    await expectAsync(store.testAlarm()).toBeResolvedTo(false);
    expect(store.running()).toBeFalse();
  });
});
