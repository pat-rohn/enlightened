import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';

import { DeviceStatusComponent } from './device-status.component';
import { DeviceStore } from '../device.store';

describe('DeviceStatusComponent', () => {
  let fixture: ComponentFixture<DeviceStatusComponent>;
  let component: DeviceStatusComponent;
  let store: DeviceStore;

  beforeEach(() => {
    TestBed.configureTestingModule({
      declarations: [DeviceStatusComponent],
      providers: [DeviceStore],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    });

    fixture = TestBed.createComponent(DeviceStatusComponent);
    component = fixture.componentInstance;
    store = TestBed.inject(DeviceStore);
  });

  function text(): string {
    fixture.detectChanges();
    return fixture.nativeElement.textContent.replace(/\s+/g, ' ').trim();
  }

  it('says so plainly before any device has answered', () => {
    expect(text()).toContain('No device');
    expect(text()).toContain('Not connected yet');
  });

  it('shows the device name, address and connected state', () => {
    store.setDevice({ Name: 'Schlafzimmer', Address: '192.168.1.142' });
    store.markOnline();

    expect(text()).toContain('Schlafzimmer');
    expect(text()).toContain('192.168.1.142');
    expect(text()).toContain('Connected');
    expect(component.color()).toBe('success');
  });

  // The point of the row: an unplugged device is visible without reading a
  // toast that has already gone.
  it('reports an unreachable device with the remedy and the last contact time', () => {
    store.setDevice({ Name: 'Schlafzimmer', Address: '192.168.1.142' });
    store.markOnline();
    store.markFailed({
      kind: 'unreachable',
      message: 'Schlafzimmer is not answering.',
      action: 'Check that it is powered on.',
      operation: 'getLedStatus',
    });

    expect(text()).toContain('Not answering');
    expect(text()).toContain('last answered');
    expect(text()).toContain('Check that it is powered on.');
    expect(component.color()).toBe('danger');
  });

  it('reports a token problem as its own state, not as unreachable', () => {
    store.setDevice({ Name: 'Schlafzimmer', Address: '192.168.1.142' });
    store.markFailed({
      kind: 'unauthorized',
      message: 'refused',
      action: 'Enter the API token.',
      operation: 'applyDeviceSettings',
    });

    expect(text()).toContain('Token required');
    expect(text()).toContain('Enter the API token.');
    expect(component.color()).toBe('warning');
  });

  it('offers retry except while a request is already in flight', () => {
    store.setDevice({ Name: 'Lamp', Address: '1.2.3.4' });
    expect(component.connection()).toBe('connecting');
    expect(component.canRetry()).toBeFalse();

    store.markOnline();
    expect(component.canRetry()).toBeTrue();
  });

  it('emits a retry request rather than fetching anything itself', () => {
    const retried = jasmine.createSpy('retry');
    component.retry.subscribe(retried);

    component.retry.emit();

    expect(retried).toHaveBeenCalled();
  });
});
