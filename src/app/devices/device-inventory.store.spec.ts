import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { DeviceInventoryStore, isValidDeviceAddress } from './device-inventory.store';
import { LedcontrolService } from '../services/ledcontrol.service';
import { LocalstorageService } from '../services/localstorage.service';
import { Device, DeviceSettings, Settings } from '../settings';

function config(overrides: Partial<DeviceSettings> = {}): DeviceSettings {
  return { SensorID: 'Schlafzimmer', NumberOfLEDs: 30, ...overrides } as unknown as DeviceSettings;
}

describe('DeviceInventoryStore', () => {
  let store: DeviceInventoryStore;
  let service: jasmine.SpyObj<LedcontrolService>;
  let written: Settings[];

  const lamp: Device = { Name: 'Schlafzimmer', Address: '1.2.3.4' };
  const sensor: Device = { Name: 'Terrasse', Address: '5.6.7.8' };

  function configure(devices: Device[] = [lamp, sensor], current: Device = lamp) {
    written = [];
    service = jasmine.createSpyObj<LedcontrolService>('LedcontrolService', ['getDeviceSettings']);
    service.getDeviceSettings.and.returnValue(of(config()));

    const storage = {
      ready: Promise.resolve({ CurrentDevice: current, KnownDevices: devices } as Settings),
      writeSettings: (settings: Settings) => { written.push(settings); return Promise.resolve(); },
    } as unknown as LocalstorageService;

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        DeviceInventoryStore,
        { provide: LedcontrolService, useValue: service },
        { provide: LocalstorageService, useValue: storage },
      ],
    });
    store = TestBed.inject(DeviceInventoryStore);
  }

  beforeEach(() => configure());

  it('loads the known devices with the primary one marked', async () => {
    await store.load();

    expect(store.entries().length).toBe(2);
    expect(store.primaryAddress()).toBe('1.2.3.4');
  });

  it('splits the devices that answered from those that did not', async () => {
    await store.load();
    service.getDeviceSettings.and.callFake((device?: Device) =>
      device?.Address === '1.2.3.4' ? of(config()) : throwError(() => ({ status: 0 })));

    await store.sweep();

    expect(store.online().map((e) => e.device.Address)).toEqual(['1.2.3.4']);
    expect(store.offline().map((e) => e.device.Address)).toEqual(['5.6.7.8']);
  });

  // "last answered 3 days ago" is the useful thing to show for a device that
  // is switched off, so a failed probe must not erase it.
  it('keeps the last-seen time of a device that has stopped answering', async () => {
    configure([{ ...lamp, LastSeenIso: '2026-09-01T06:00:00.000Z' }], lamp);
    await store.load();
    service.getDeviceSettings.and.returnValue(throwError(() => ({ status: 0 })));

    await store.sweep();

    expect(store.offline()[0].lastSeen).toEqual(new Date('2026-09-01T06:00:00.000Z'));
  });

  it('reports the LED count so a lamp can be told from a sensor node', async () => {
    configure([lamp], lamp);
    await store.load();
    service.getDeviceSettings.and.returnValue(of(config({ NumberOfLEDs: 0 })));

    await store.sweep();

    expect(store.online()[0].ledCount).toBe(0);
  });

  // Storing an address that never answered is how the fabricated 192.168.4.1
  // default came to sit in the list looking like a working device.
  it('refuses to add an address that nothing answers at', async () => {
    configure([lamp], lamp);
    await store.load();
    service.getDeviceSettings.and.returnValue(throwError(() => ({ status: 0 })));

    const error = await store.add('9.9.9.9');

    expect(error).toContain('9.9.9.9');
    expect(store.entries().length).toBe(1);
  });

  it('rejects a malformed address before trying to reach it', async () => {
    await store.load();

    expect(await store.add('http://1.2.3.4')).toContain('does not look like an address');
    expect(await store.add('has space')).toBeDefined();
    expect(service.getDeviceSettings).not.toHaveBeenCalledWith(
      jasmine.objectContaining({ Address: 'has space' }));
  });

  it('rejects an address that is already in the list', async () => {
    await store.load();

    expect(await store.add('1.2.3.4')).toContain('already in the list');
  });

  it('adds a device that answers, naming it from the device itself', async () => {
    configure([], lamp);
    await store.load();
    service.getDeviceSettings.and.returnValue(of(config({ SensorID: 'Wohnzimmer' })));

    expect(await store.add(' 1.2.3.9 ')).toBeUndefined();

    expect(store.entries()[0].device.Name).toBe('Wohnzimmer');
    expect(store.entries()[0].device.Address).toBe('1.2.3.9');
    // The first device to answer has to become primary, or every other screen
    // points at nothing.
    expect(store.primaryAddress()).toBe('1.2.3.9');
  });

  // Devices are keyed by address because Name is the firmware SensorID, which
  // defaults to Test1 and which two devices can easily share.
  it('keeps two devices that share a name distinct', async () => {
    configure([
      { Name: 'Test1', Address: '1.1.1.1', ApiToken: 'first' },
      { Name: 'Test1', Address: '2.2.2.2', ApiToken: 'second' },
    ], { Name: 'Test1', Address: '1.1.1.1' });
    await store.load();

    await store.remove('1.1.1.1');

    expect(store.entries().length).toBe(1);
    expect(store.entries()[0].device.Address).toBe('2.2.2.2');
    expect(store.entries()[0].device.ApiToken).toBe('second');
  });

  it('hands the primary role on when the primary device is removed', async () => {
    await store.load();

    await store.remove('1.2.3.4');

    expect(store.primaryAddress()).toBe('5.6.7.8');
  });

  it('persists the token and last-seen time alongside the address', async () => {
    configure([{ ...lamp, ApiToken: 'secret' }], lamp);
    await store.load();

    await store.sweep();

    const saved = written[written.length - 1];
    expect(saved.KnownDevices[0].ApiToken).toBe('secret');
    expect(saved.KnownDevices[0].LastSeenIso).toBeDefined();
  });

  it('changes which device is primary only to one it knows', async () => {
    await store.load();

    await store.setPrimary('5.6.7.8');
    expect(store.primaryAddress()).toBe('5.6.7.8');

    await store.setPrimary('9.9.9.9');
    expect(store.primaryAddress()).toBe('5.6.7.8');
  });
  // Authorization is all-or-nothing per device now, so a device with a token
  // refuses even a read. Reporting that as "not answering" sends someone to
  // check the power supply for a token problem.
  describe('a device that wants its token', () => {
    it('is added as locked rather than refused', async () => {
      service.getDeviceSettings.and.returnValue(throwError(() => ({ status: 401 })));

      await expectAsync(store.add('10.0.0.9')).toBeResolvedTo(undefined);

      const entry = store.entries().find((e) => e.device.Address === '10.0.0.9');
      expect(entry?.state).toBe('locked');
      // Reachable, so it belongs with the devices that answered.
      expect(store.online().some((e) => e.device.Address === '10.0.0.9')).toBeTrue();
    });

    it('is reported as locked by a sweep, not offline', async () => {
      service.getDeviceSettings.and.returnValue(of(config({ SensorID: 'Lamp' })));
      await store.add('10.0.0.9');
      service.getDeviceSettings.and.returnValue(throwError(() => ({ status: 401 })));

      await store.sweep();

      const entry = store.entries().find((e) => e.device.Address === '10.0.0.9');
      expect(entry?.state).toBe('locked');
      expect(entry?.lastSeen).toBeDefined();
    });
  });
});

describe('isValidDeviceAddress', () => {
  it('accepts addresses, hostnames and ports', () => {
    expect(isValidDeviceAddress('192.168.1.42')).toBeTrue();
    expect(isValidDeviceAddress('192.168.1.42:8080')).toBeTrue();
    expect(isValidDeviceAddress('enlightened.local')).toBeTrue();
  });

  it('rejects schemes, paths and whitespace', () => {
    expect(isValidDeviceAddress('http://192.168.1.42')).toBeFalse();
    expect(isValidDeviceAddress('192.168.1.42/api')).toBeFalse();
    expect(isValidDeviceAddress('192.168.1.42 ')).toBeFalse();
    expect(isValidDeviceAddress('')).toBeFalse();
  });

});
