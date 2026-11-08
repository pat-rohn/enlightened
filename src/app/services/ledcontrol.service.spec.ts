import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ToastController } from '@ionic/angular';

import { TOAST_ANCHOR_ID } from '../tabs/toast-anchor';
import { firstValueFrom } from 'rxjs';

import { LedcontrolService } from './ledcontrol.service';
import { DeviceStore } from '../core/device.store';
import { SUPPORTED_API_VERSION } from '../adapters/device-status';

/** A minimal but valid /api/status body. */
function statusBody(overrides: Record<string, unknown> = {}) {
  return {
    ApiVersion: SUPPORTED_API_VERSION,
    Version: '2026-09-09-abc1234',
    UpTimeSeconds: 42,
    FreeHeap: 180000,
    SensorID: 'PaddyLight',
    WiFi: { Connected: true, SSID: 'Home', RSSI: -55, IP: '10.0.0.7' },
    Time: { IsSynced: true, Local: '06:05', Weekday: 2 },
    Light: {
      HasStrip: true, Red: 128, Green: 64, Blue: 24,
      Brightness: 50, Mode: 1, Owner: 'manual',
    },
    Alarm: { IsActivated: false, IsRunning: false },
    Sensors: { AgeSeconds: 5, Values: [{ Name: 'CO2', Value: 812, Unit: 'ppm' }] },
    ...overrides,
  };
}

describe('LedcontrolService', () => {
  let service: LedcontrolService;
  let http: HttpTestingController;
  let store: DeviceStore;
  let toast: { create: jasmine.Spy };

  beforeEach(() => {
    toast = {
      create: jasmine.createSpy('create').and.resolveTo({ present: () => Promise.resolve() }),
    };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ToastController, useValue: toast },
      ],
    });

    service = TestBed.inject(LedcontrolService);
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(DeviceStore);
  });

  afterEach(() => http.verify());

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  // A plain bottom toast lands on top of the tab bar and takes the tabs away
  // for the seconds it is up. Anchoring it to the bar keeps it off them.
  it('raises toasts above the tab bar', async () => {
    await service.presentToast('Saved.');

    expect(toast.create).toHaveBeenCalledWith(
      jasmine.objectContaining({ position: 'bottom', positionAnchor: TOAST_ANCHOR_ID }));
  });

  // Selecting a device used to fire a /api/version probe whose only purpose
  // was choosing a request encoding. There is one encoding now.
  it('does not probe the device when it is selected', () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });
    http.expectNone(() => true);
  });

  it('reads everything the app needs from one request', async () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });

    const pending = firstValueFrom(service.getStatus());
    http.expectOne('http://10.0.0.7/api/status').flush(statusBody());
    const status = await pending;

    expect(status.light.owner).toBe('manual');
    expect(status.sensors.values[0]).toEqual({ name: 'CO2', value: 812, unit: 'ppm' });
    expect(status.clock.weekday).toBe(2);
    expect(store.firmware()).toBe('2026-09-09-abc1234');
    expect(store.connection()).toBe('online');
  });

  // Authorization is uniform on the device now, so the header goes on reads
  // too -- a read that omitted it would 401 against a tokened device.
  it('sends the token on reads, not only on writes', () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7', ApiToken: 'secret' });

    firstValueFrom(service.getStatus());
    const request = http.expectOne('http://10.0.0.7/api/status');

    expect(request.request.headers.get('X-Authorization')).toBe('secret');
    request.flush(statusBody());
  });

  // The one capability check left, and its only job is producing a sentence a
  // person can act on instead of a 404 from a route that no longer exists.
  it('reports a device on a different API version as needing new firmware', async () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });

    const pending = firstValueFrom(service.getStatus());
    http.expectOne('http://10.0.0.7/api/status').flush(statusBody({ ApiVersion: 1 }));

    await expectAsync(pending).toBeRejected();
    expect(store.lastError()?.kind).toBe('incompatible');
    expect(store.connection()).toBe('incompatible');
    // Standing state of the device, not something that just went wrong: the
    // header says it continuously, so a toast would only repeat it.
    expect(toast.create).not.toHaveBeenCalled();
  });

  // The inventory sweep asks every known address, one at a time, whether it is
  // there. A household with four devices switched off used to report the
  // selected device -- answering perfectly well -- as not answering four times
  // over, and the tab the user opened next read that stale verdict until its
  // own refresh landed seconds later.
  it('does not let a probe of another address disturb the selected device',
     async () => {
       service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });
       const reading = firstValueFrom(service.getStatus());
       http.expectOne('http://10.0.0.7/api/status').flush(statusBody());
       await reading;
       expect(store.connection()).toBe('online');

       const probe = firstValueFrom(
         service.getDeviceSettings({ Name: 'Other', Address: '10.0.0.9' }));
       http.expectOne('http://10.0.0.9/api/config')
         .error(new ProgressEvent('error'), { status: 0 });

       await expectAsync(probe).toBeRejected();
       expect(store.connection()).toBe('online');
       expect(store.lastError()).toBeUndefined();
       expect(toast.create).not.toHaveBeenCalled();
     });

  it('reports a 401 on a read as an authorization problem', async () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });

    const pending = firstValueFrom(service.getStatus());
    http.expectOne('http://10.0.0.7/api/status')
      .flush({ Message: 'Error: unauthorized' }, { status: 401, statusText: 'Unauthorized' });

    await expectAsync(pending).toBeRejected();
    expect(store.lastError()?.kind).toBe('unauthorized');
    expect(store.connection()).toBe('unauthorized');
  });

  it('writes only the keys it is given', () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });

    firstValueFrom(service.applyDeviceSettings({ SensorID: 'Wohnzimmer' }));
    const request = http.expectOne('http://10.0.0.7/api/config');

    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ SensorID: 'Wohnzimmer' });
    request.flush({ SensorID: 'Wohnzimmer' });
  });

  it('changes one light channel without restating the others', () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });

    firstValueFrom(service.setLight({ Brightness: 40 }));
    const request = http.expectOne('http://10.0.0.7/api/led');

    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ Brightness: 40 });
    request.flush({ Brightness: 40 });
  });

  it('calibrates the CO2 sensor with POST and no reference value', () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });

    firstValueFrom(service.calibrateCo2());
    const request = http.expectOne('http://10.0.0.7/api/sensors/calibrate');

    expect(request.request.method).toBe('POST');
    expect(request.request.body).toBeNull();
    request.flush({ Message: 'Calibration requested', Ppm: 420 });
  });

  // A GET that presses a button is something a link preview can trigger.
  it('presses buttons and restarts with POST', () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });

    firstValueFrom(service.pressButton('1'));
    expect(http.expectOne('http://10.0.0.7/api/button/1').request.method).toBe('POST');
    http.expectNone('http://10.0.0.7/api/button1');

    firstValueFrom(service.restartDevice());
    expect(http.expectOne('http://10.0.0.7/restart').request.method).toBe('POST');
  });

  it('surfaces the firmware refusal reason', async () => {
    service.setDevice({ Name: 'PaddyLight', Address: '10.0.0.7' });

    const pending = firstValueFrom(service.applyDeviceSettings({ SensorID: 'x' }));
    http.expectOne('http://10.0.0.7/api/config').flush(
      { Message: 'Error: Monday: Invalid alarm time: 25:99' },
      { status: 400, statusText: 'Bad Request' });

    await expectAsync(pending).toBeRejected();
    expect(store.lastError()?.detail).toBe('Monday: Invalid alarm time: 25:99');
  });
});
