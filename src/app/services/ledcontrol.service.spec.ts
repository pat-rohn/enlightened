import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ToastController } from '@ionic/angular';
import { firstValueFrom } from 'rxjs';

import { LedcontrolService } from './ledcontrol.service';
import { DeviceStore } from '../core/device.store';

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

  /** Selects a device and answers the firmware probe it fires off. */
  async function selectDevice(address = '10.0.0.7'): Promise<void> {
    service.setDevice({ Name: 'PaddyLight', Address: address });
    http.expectOne(`http://${address}/api/version`)
      .flush('Not Found', { status: 404, statusText: 'Not Found' });
    await service.getFirmwareVersion();
  }

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  // Firmware older than 2026-09-07 has no /api/status, and the alarm screen
  // asks for it on every visit. Until the 404 was caught inside the tracked
  // request, opening that tab toasted "PaddyLight rejected the change" and
  // marked a perfectly healthy device as failed.
  it('treats a missing /api/status as an absent capability, not a refusal', async () => {
    await selectDevice();

    const pending = firstValueFrom(service.getStatus());
    http.expectOne('http://10.0.0.7/api/status')
      .flush('Not Found', { status: 404, statusText: 'Not Found' });

    await expectAsync(pending).toBeResolvedTo(undefined);
    expect(toast.create).not.toHaveBeenCalled();
    expect(store.lastError()).toBeUndefined();
    expect(store.connection()).toBe('online');
  });

  it('stops asking for /api/status once a device has answered 404', async () => {
    await selectDevice();

    const first = firstValueFrom(service.getStatus());
    http.expectOne('http://10.0.0.7/api/status')
      .flush('Not Found', { status: 404, statusText: 'Not Found' });
    await first;

    await expectAsync(firstValueFrom(service.getStatus())).toBeResolvedTo(undefined);
    http.expectNone('http://10.0.0.7/api/status');
  });

  // Only a 404 means "this firmware does not have it". Anything else is a real
  // failure and still has to reach the user.
  it('still reports a status endpoint that refuses the request', async () => {
    await selectDevice();

    const pending = firstValueFrom(service.getStatus());
    http.expectOne('http://10.0.0.7/api/status')
      .flush({ Message: 'Error: unauthorized' }, { status: 401, statusText: 'Unauthorized' });

    await expectAsync(pending).toBeRejected();
    expect(store.lastError()?.kind).toBe('unauthorized');
    expect(toast.create).toHaveBeenCalled();
  });
});
