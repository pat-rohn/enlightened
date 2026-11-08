import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { AlertController } from '@ionic/angular';
import { of, throwError } from 'rxjs';

import { SettingsViewComponent } from './settings-view.component';
import { LedcontrolService } from '../services/ledcontrol.service';
import { LocalstorageService } from '../services/localstorage.service';
import { Device, DeviceSettings } from '../settings';

describe('SettingsViewComponent', () => {
  let component: SettingsViewComponent;
  let fixture: ComponentFixture<SettingsViewComponent>;
  let ledSvc: jasmine.SpyObj<LedcontrolService>;
  let storageSvc: jasmine.SpyObj<LocalstorageService>;

  const device = { Name: 'test', Address: '1.2.3.4' };
  let alertCtrl: jasmine.SpyObj<AlertController>;

  beforeEach(() => {
    ledSvc = jasmine.createSpyObj<LedcontrolService>('LedcontrolService', [
      'getDeviceSettings', 'applyDeviceSettings', 'restartDevice', 'setDevice',
      'presentToast', 'getStatus', 'calibrateCo2',
    ]);
    ledSvc.getDeviceSettings.and.returnValue(of({ SensorID: 'test' } as any));

    storageSvc = jasmine.createSpyObj<LocalstorageService>(
      'LocalstorageService',
      ['readSettings', 'writeSettings', 'getSettings', 'setApiToken'],
      { settings: { CurrentDevice: device, KnownDevices: [device] } as any },
    );
    storageSvc.readSettings.and.returnValue(Promise.resolve({
      CurrentDevice: device,
      KnownDevices: [device],
    } as any));
    storageSvc.writeSettings.and.returnValue(Promise.resolve());
    alertCtrl = jasmine.createSpyObj<AlertController>('AlertController', ['create']);
    alertCtrl.create.and.returnValue(Promise.resolve({
      present: () => Promise.resolve(),
      onDidDismiss: () => Promise.resolve({}),
    } as never));

    storageSvc.getSettings.and.returnValue({
      CurrentDevice: device,
      KnownDevices: [device],
    } as never);
    // The component awaits the device bootstrap before its first request.
    (storageSvc as unknown as { ready: Promise<unknown> }).ready = Promise.resolve({
      CurrentDevice: device,
      KnownDevices: [device],
    });

    TestBed.configureTestingModule({
      declarations: [SettingsViewComponent],
      providers: [
        { provide: LedcontrolService, useValue: ledSvc },
        { provide: LocalstorageService, useValue: storageSvc },
        { provide: AlertController, useValue: alertCtrl },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    });

    fixture = TestBed.createComponent(SettingsViewComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // 10.2: the returned Promise must resolve only after the refetch finished,
  // so pull-to-refresh spinners don't dismiss early.
  it('clickedRefreshDevice resolves after the config arrived', async () => {
    await component.clickedRefreshDevice();

    expect(component.deviceConfig).toEqual({ SensorID: 'test' } as any);
    expect(component.enableSave).toBeTrue();
  });

  // 10.4: a failed refresh must keep the previous config instead of blanking the form.
  it('keeps the previous device config when the refresh fails', async () => {
    const previous = { SensorID: 'previous' } as any;
    component.deviceConfig = previous;
    ledSvc.getDeviceSettings.and.returnValue(throwError(() => new Error('down')));

    await component.clickedRefreshDevice();

    expect(component.deviceConfig).toBe(previous);
    expect(component.enableSave).toBeTrue();
  });

  // Device selection, the known-device list and removal moved to the Devices
  // screen and DeviceInventoryStore, which own device identity and have their
  // own specs. This component is now one device's configuration only.

  // The firmware token-gates every mutating endpoint, the config PUT included.
  // Persisting the token only after a successful apply was a chicken-and-egg
  // trap: the apply 401s because the token is not stored yet, and the token the
  // user just typed was then discarded, so the app could never authenticate.
  it('persists a newly entered API token even when the apply is rejected', async () => {
    const current: Device = { Name: 'test', Address: '1.2.3.4' };
    ledSvc.currentDevice = current;
    storageSvc.setApiToken.and.resolveTo();
    ledSvc.applyDeviceSettings.and.returnValue(
      throwError(() => ({ status: 401, message: 'unauthorized' })));
    component.deviceConfig = { ApiToken: 'secret-token' } as unknown as DeviceSettings;

    await component.clickedApplyDeviceConfig();

    // Stored before the write, not after: every endpoint is token-gated, so
    // saving only on success is a trap -- the apply itself 401s and the token
    // the user just typed is lost.
    expect(storageSvc.setApiToken).toHaveBeenCalledWith('1.2.3.4', 'secret-token');
    expect(component.enableSave).toBeTrue();
  });

  // --- Validation feedback -----------------------------------------------
  // A refused save used to console.error and re-enable the button, so from
  // the outside pressing Apply simply did nothing.

  it('reports an invalid server address on the field and sends nothing', async () => {
    component.deviceConfig = { ServerAddress: 'not-a-url' } as unknown as DeviceSettings;

    await component.clickedApplyDeviceConfig();

    expect(component.fieldErrors.ServerAddress).toBeDefined();
    expect(ledSvc.applyDeviceSettings).not.toHaveBeenCalled();
    expect(ledSvc.presentToast).toHaveBeenCalled();
    // The form has to stay usable so the value can be corrected.
    expect(component.enableSave).toBeTrue();
    expect(component.busyAction).toBeNull();
  });

  it('reports an invalid button URL the same way', async () => {
    component.deviceConfig = { Button2GetURL: 'ftp://nope' } as unknown as DeviceSettings;

    await component.clickedApplyDeviceConfig();

    expect(component.fieldErrors.Button2GetURL).toBeDefined();
    expect(ledSvc.applyDeviceSettings).not.toHaveBeenCalled();
  });

  it('clears stale field errors on the next attempt', async () => {
    component.deviceConfig = { ServerAddress: 'not-a-url' } as unknown as DeviceSettings;
    await component.clickedApplyDeviceConfig();
    expect(component.fieldErrors.ServerAddress).toBeDefined();

    component.deviceConfig = { ServerAddress: 'http://example.com' } as unknown as DeviceSettings;
    ledSvc.applyDeviceSettings.and.returnValue(of({} as any));
    await component.clickedApplyDeviceConfig();

    expect(component.fieldErrors.ServerAddress).toBeUndefined();
    expect(ledSvc.applyDeviceSettings).toHaveBeenCalled();
  });

  // Changing a light preset takes effect immediately, and the old code still
  // prompted for a reboot afterwards.
  it('asks before calibrating the CO2 sensor', async () => {
    const present = jasmine.createSpy('present');
    let handler: () => void = () => undefined;
    alertCtrl.create.and.callFake(async (options: any) => {
      handler = options.buttons[1].handler;
      return { present } as any;
    });
    ledSvc.calibrateCo2.and.returnValue(of({}));

    await component.confirmCo2Calibration();
    expect(present).toHaveBeenCalled();
    expect(ledSvc.calibrateCo2).not.toHaveBeenCalled();

    handler();
    await fixture.whenStable();
    expect(ledSvc.calibrateCo2).toHaveBeenCalledTimes(1);
    expect(ledSvc.presentToast).toHaveBeenCalled();
  });

  it('does not offer a restart for a change the device applied live', async () => {
    component.deviceConfig = { ServerAddress: 'http://example.com' } as unknown as DeviceSettings;
    ledSvc.applyDeviceSettings.and.returnValue(of({ RestartRequired: false } as any));
    alertCtrl.create.calls.reset();

    await component.clickedApplyDeviceConfig();

    expect(alertCtrl.create).not.toHaveBeenCalled();
    expect(ledSvc.presentToast).toHaveBeenCalled();
  });

  // The device reports whether the change is live, so the restart is offered
  // when it is actually needed rather than after every save.
  it('offers the restart when the device says one is required', async () => {
    component.deviceConfig = { ServerAddress: 'http://example.com' } as unknown as DeviceSettings;
    ledSvc.applyDeviceSettings.and.returnValue(of({ RestartRequired: true } as any));

    await component.clickedApplyDeviceConfig();

    expect(alertCtrl.create).toHaveBeenCalled();
    const options = alertCtrl.create.calls.mostRecent().args[0];
    expect(options?.header).toContain('Restart');
  });

  it('does not offer a restart when the device refused the write', async () => {
    component.deviceConfig = { ServerAddress: 'http://example.com' } as unknown as DeviceSettings;
    ledSvc.applyDeviceSettings.and.returnValue(throwError(() => ({ status: 400 })));

    await component.clickedApplyDeviceConfig();

    expect(alertCtrl.create).not.toHaveBeenCalled();
    expect(component.enableSave).toBeTrue();
  });

  // Re-reading overwrites the form, and it happens on every tab re-entry and
  // pull-to-refresh. Half-typed Wi-Fi credentials used to vanish silently.
  it('asks before a refresh would discard unsaved edits', async () => {
    component.deviceConfig = { ServerAddress: 'http://example.com' } as unknown as DeviceSettings;
    // Make the form dirty relative to what the device last confirmed.
    await component.clickedRefreshDevice();
    component.deviceConfig!.ServerAddress = 'http://changed.example.com';
    expect(component.dirty).toBeTrue();
    alertCtrl.create.calls.reset();

    await component.clickedRefreshDevice();

    const options = alertCtrl.create.calls.mostRecent().args[0];
    expect(options?.header).toContain('Discard');
  });
});
