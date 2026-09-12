import { TestBed } from '@angular/core/testing';

import { LocalstorageService } from './localstorage.service';
import { LedcontrolService } from './ledcontrol.service';
import { Device, Settings } from '../settings';

describe('LocalstorageService', () => {
  let service: LocalstorageService;
  let ledSvc: jasmine.SpyObj<LedcontrolService>;

  beforeEach(() => {
    ledSvc = jasmine.createSpyObj<LedcontrolService>('LedcontrolService', ['setDevice']);
    TestBed.configureTestingModule({
      providers: [{ provide: LedcontrolService, useValue: ledSvc }],
    });
    service = TestBed.inject(LocalstorageService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  // The stored primary is the device the app *starts* on. It used to reassert
  // itself on every write, so a sweep persisting what it learned was enough to
  // pull the app back off the device the user had opened, mid-session.
  it('does not switch the app back to the stored device when saving', async () => {
    await service.ready;             // startup selection, which is the one that counts
    ledSvc.setDevice.calls.reset();

    await service.writeSettings({
      CurrentDevice: { Name: 'Primary', Address: '1.2.3.4' },
      KnownDevices: [{ Name: 'Primary', Address: '1.2.3.4' }],
    } as Settings);

    expect(ledSvc.setDevice).not.toHaveBeenCalled();
  });

  describe('setApiToken', () => {
    /** Puts a known settings object in place and reports what got written. */
    function withDevices(devices: Device[], current = devices[0]): Settings {
      const settings = { CurrentDevice: current, KnownDevices: devices } as Settings;
      (service as unknown as { settings: Settings }).settings = settings;
      spyOn(service, 'writeSettings').and.resolveTo();
      return settings;
    }

    // Keyed by address: two devices can share a name, never an address.
    it('stores the token against the matching address only', async () => {
      const bedroom: Device = { Name: 'Lamp', Address: '1.2.3.4' };
      const kitchen: Device = { Name: 'Lamp', Address: '5.6.7.8' };
      const settings = withDevices([bedroom, kitchen], bedroom);

      await service.setApiToken('5.6.7.8', 'secret');

      expect(kitchen.ApiToken).toBe('secret');
      expect(bedroom.ApiToken).toBeUndefined();
      expect(settings.CurrentDevice.ApiToken).toBeUndefined();
      expect(service.writeSettings).toHaveBeenCalled();
    });

    it('updates the selected device when it is the one being unlocked', async () => {
      const bedroom: Device = { Name: 'Lamp', Address: '1.2.3.4' };
      const settings = withDevices([bedroom]);
      ledSvc.currentDevice = bedroom;

      await service.setApiToken('1.2.3.4', 'secret');

      expect(settings.CurrentDevice.ApiToken).toBe('secret');
      // The in-flight service copy too, or the next request still 401s.
      expect(ledSvc.currentDevice?.ApiToken).toBe('secret');
    });

    // A blank field means "leave the stored token alone", matching the
    // device's own absent-means-keep rule. Writing it through would lock the
    // user out of a device they had already unlocked.
    it('ignores a blank token', async () => {
      const bedroom: Device = { Name: 'Lamp', Address: '1.2.3.4', ApiToken: 'kept' };
      withDevices([bedroom]);

      await service.setApiToken('1.2.3.4', '');

      expect(bedroom.ApiToken).toBe('kept');
      expect(service.writeSettings).not.toHaveBeenCalled();
    });
  });
});
