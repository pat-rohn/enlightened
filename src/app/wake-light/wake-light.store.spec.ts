import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { WakeLightStore } from './wake-light.store';
import { LedcontrolService } from '../services/ledcontrol.service';
import { LocalstorageService } from '../services/localstorage.service';
import { DeviceSettings, WakeLightSettings } from '../settings';
import { deviceStatus } from '../adapters/device-status.fixture';
import { toDeviceStatus } from '../adapters/device-status';

function wake(overrides: Partial<WakeLightSettings> = {}): WakeLightSettings {
  return {
    Leds: 0,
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

function settings(overrides: Partial<DeviceSettings> = {}): DeviceSettings {
  return { SensorID: 'AnnaLight', NumberOfLEDs: 44, WakeLight: wake(), ...overrides } as unknown as DeviceSettings;
}

describe('WakeLightStore', () => {
  let store: WakeLightStore;
  let service: jasmine.SpyObj<LedcontrolService>;

  beforeEach(() => {
    service = jasmine.createSpyObj<LedcontrolService>('LedcontrolService', [
      'getStatus', 'getDeviceSettings', 'applyDeviceSettings',
    ]);
    service.getStatus.and.returnValue(of(deviceStatus({ wakeLight: { state: 'red', fading: false } })));
    service.getDeviceSettings.and.returnValue(of(settings()));
    service.applyDeviceSettings.and.callFake((patch) => of(settings(patch)));
    const storage = { ready: Promise.resolve({}) } as unknown as LocalstorageService;

    TestBed.configureTestingModule({
      providers: [
        WakeLightStore,
        { provide: LedcontrolService, useValue: service },
        { provide: LocalstorageService, useValue: storage },
      ],
    });
    store = TestBed.inject(WakeLightStore);
  });

  it('loads the settings in time order, with the live state', async () => {
    await store.load();
    expect(store.status()).toBe('ready');
    expect(store.settings()?.Schedule.map((entry) => entry.At)).toEqual(['07:30', '19:30']);
    expect(store.live()).toEqual({ state: 'red', fading: false });
    expect(store.stripLeds()).toBe(44);
    expect(store.dirty()).toBeFalse();
  });

  it('has nothing to edit on firmware without the wake light', async () => {
    service.getDeviceSettings.and.returnValue(of(settings({ WakeLight: undefined })));
    await store.load();
    expect(store.settings()).toBeUndefined();
  });

  it('writes only WakeLight and adopts what the device stored', async () => {
    await store.load();
    store.setLeds(2);
    store.add();
    expect(store.dirty()).toBeTrue();

    expect(await store.save()).toBeTrue();
    const patch = service.applyDeviceSettings.calls.mostRecent().args[0];
    expect(Object.keys(patch)).toEqual(['WakeLight']);
    expect(patch.WakeLight?.Leds).toBe(2);
    expect(patch.WakeLight?.Schedule.map((entry) => entry.At)).toEqual(['07:30', '12:00', '19:30']);
    expect(store.dirty()).toBeFalse();
  });

  it('keeps the LED count within the strip', async () => {
    await store.load();
    store.setLeds(100);
    expect(store.settings()?.Leds).toBe(44);
    store.setLeds(-1);
    expect(store.settings()?.Leds).toBe(0);
  });

  it('will not save two entries at the same time', async () => {
    await store.load();
    store.setTime(0, '19:30');
    expect(store.valid()).toBeFalse();
    expect(store.canSave()).toBeFalse();
    expect(await store.save()).toBeFalse();
    expect(service.applyDeviceSettings).not.toHaveBeenCalled();
  });

  it('keeps the edits when the write fails', async () => {
    await store.load();
    service.applyDeviceSettings.and.returnValue(throwError(() => new Error('400')));
    store.setFade(0, 30);
    expect(await store.save()).toBeFalse();
    expect(store.settings()?.Schedule[0].FadeMinutes).toBe(30);
    expect(store.dirty()).toBeTrue();
  });

  it('goes back to the stored settings on revert', async () => {
    await store.load();
    store.setChannel('Red', 'Red', 300);
    expect(store.settings()?.Red.Red).toBe(255);
    store.revert();
    expect(store.settings()?.Red.Red).toBe(24);
  });
});

describe('wake light in the device status', () => {
  it('reads the state and ignores what it does not know', () => {
    expect(toDeviceStatus({ WakeLight: { State: 'green', Fading: true } }).wakeLight)
      .toEqual({ state: 'green', fading: true });
    expect(toDeviceStatus({ WakeLight: { State: 'purple' } }).wakeLight).toBeUndefined();
    expect(toDeviceStatus({}).wakeLight).toBeUndefined();
  });
});
