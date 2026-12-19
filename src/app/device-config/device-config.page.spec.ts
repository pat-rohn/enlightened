import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';

import { DeviceConfigPage } from './device-config.page';
import { DeviceInventoryStore, InventoryEntry } from '../devices/device-inventory.store';
import { LedcontrolService } from '../services/ledcontrol.service';
import { Device } from '../settings';

describe('DeviceConfigPage', () => {
  const opened: Device = { Name: 'flamelight', Address: '192.168.1.192' };

  let fixture: ComponentFixture<DeviceConfigPage>;
  let page: DeviceConfigPage;
  let service: jasmine.SpyObj<LedcontrolService>;
  let loaded: () => void;

  function configure(address: string | null, entry?: InventoryEntry) {
    service = jasmine.createSpyObj<LedcontrolService>('LedcontrolService', ['setDevice']);
    const inventory = {
      // Held open so the test can look at the page mid-load, which is where
      // the form used to get created.
      load: () => new Promise<void>((resolve) => { loaded = resolve; }),
      entryFor: () => entry,
    } as unknown as DeviceInventoryStore;

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      declarations: [DeviceConfigPage],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        { provide: DeviceInventoryStore, useValue: inventory },
        { provide: LedcontrolService, useValue: service },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => address } } } },
      ],
    });
    fixture = TestBed.createComponent(DeviceConfigPage);
    page = fixture.componentInstance;
  }

  const form = () => fixture.nativeElement.querySelector('app-settings-view');

  // The form reads its device as soon as it is created, and it used to be
  // created alongside this page -- before the page had worked out which device
  // it was for. So opening any non-primary device showed the *primary*
  // device's settings under the opened device's name, and saving wrote those
  // values onto the device that was open.
  it('does not create the form until the device is selected', async () => {
    configure('192.168.1.192', { device: opened, state: 'online' } as InventoryEntry);

    fixture.detectChanges();
    expect(form()).toBeNull();
    expect(service.setDevice).not.toHaveBeenCalled();

    loaded();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(service.setDevice).toHaveBeenCalledWith(opened);
    expect(page.device()).toEqual(opened);
    expect(form()).not.toBeNull();
  });

  // A link to a device that has since been removed. Showing an empty form
  // pointed at whatever was selected before is the wrong answer.
  it('says so when the address is not in the inventory', async () => {
    configure('10.0.0.9', undefined);

    fixture.detectChanges();
    loaded();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(page.unknown()).toBeTrue();
    expect(page.device()).toBeUndefined();
    expect(service.setDevice).not.toHaveBeenCalled();
    expect(form()).toBeNull();
  });
});
