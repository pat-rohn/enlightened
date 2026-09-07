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

  beforeEach(() => {
    ledSvc = jasmine.createSpyObj<LedcontrolService>('LedcontrolService', [
      'getDeviceSettings', 'applyDeviceSettings', 'restartDevice', 'setDevice',
      'getFirmwareVersion', 'presentToast',
    ]);
    ledSvc.getDeviceSettings.and.returnValue(of({ SensorID: 'test' } as any));
    ledSvc.getFirmwareVersion.and.returnValue(Promise.resolve(''));

    storageSvc = jasmine.createSpyObj<LocalstorageService>(
      'LocalstorageService',
      ['readSettings', 'writeSettings'],
      { settings: { CurrentDevice: device, KnownDevices: [device] } as any },
    );
    storageSvc.readSettings.and.returnValue(Promise.resolve({
      CurrentDevice: device,
      KnownDevices: [device],
    } as any));
    storageSvc.writeSettings.and.returnValue(Promise.resolve());

    TestBed.configureTestingModule({
      declarations: [SettingsViewComponent],
      providers: [
        { provide: LedcontrolService, useValue: ledSvc },
        { provide: LocalstorageService, useValue: storageSvc },
        { provide: AlertController, useValue: jasmine.createSpyObj('AlertController', ['create']) },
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

  // 10.3: selecting a known device persists it via writeSettings.
  it('persists the device selection', async () => {
    component.settings = { CurrentDevice: device, KnownDevices: [device] } as any;
    component.connectedDevice = { ...device };

    await component.onSelect();

    expect(storageSvc.writeSettings).toHaveBeenCalledWith(
      jasmine.objectContaining({ CurrentDevice: device }));
  });

  // 10.3: an unknown selection must not fall back to an empty device.
  it('ignores selection of an unknown device', async () => {
    component.settings = { CurrentDevice: device, KnownDevices: [device] } as any;
    component.connectedDevice = { Name: 'ghost', Address: '9.9.9.9' };

    await component.onSelect();

    expect(storageSvc.writeSettings).not.toHaveBeenCalled();
    expect(component.settings.CurrentDevice).toEqual(device);
  });

  // The firmware token-gates every mutating endpoint, the config PUT included.
  // Persisting the token only after a successful apply was a chicken-and-egg
  // trap: the apply 401s because the token is not stored yet, and the token the
  // user just typed was then discarded, so the app could never authenticate.
  it('persists a newly entered API token even when the apply is rejected', async () => {
    const current: Device = { Name: 'test', Address: '1.2.3.4' };
    ledSvc.currentDevice = current;
    component.settings = { CurrentDevice: current, KnownDevices: [current] } as any;
    ledSvc.applyDeviceSettings.and.returnValue(
      throwError(() => ({ status: 401, message: 'unauthorized' })));
    component.deviceConfig = { ApiToken: 'secret-token' } as any;

    await component.clickedApplyDeviceConfig();

    expect(current.ApiToken).toBe('secret-token');
    expect(component.settings.CurrentDevice.ApiToken).toBe('secret-token');
    expect(storageSvc.writeSettings).toHaveBeenCalled();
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
    ledSvc.applyDeviceSettings.and.returnValue(of({}));
    await component.clickedApplyDeviceConfig();

    expect(component.fieldErrors.ServerAddress).toBeUndefined();
    expect(ledSvc.applyDeviceSettings).toHaveBeenCalled();
  });

  // Applying settings changes nothing visible on the device, so success has to
  // be stated rather than inferred.
  it('confirms a successful apply', async () => {
    component.deviceConfig = { ServerAddress: 'http://example.com' } as unknown as DeviceSettings;
    ledSvc.applyDeviceSettings.and.returnValue(of({}));

    await component.clickedApplyDeviceConfig();

    expect(ledSvc.presentToast).toHaveBeenCalledWith('Settings applied to the device.', 2000);
  });

  it('does not claim success when the device refused the write', async () => {
    component.deviceConfig = { ServerAddress: 'http://example.com' } as unknown as DeviceSettings;
    ledSvc.applyDeviceSettings.and.returnValue(throwError(() => ({ status: 400 })));

    await component.clickedApplyDeviceConfig();

    expect(ledSvc.presentToast).not.toHaveBeenCalled();
    expect(component.enableSave).toBeTrue();
  });
});
