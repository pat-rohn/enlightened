import { DeviceStore } from './device.store';
import { DeviceError } from './device-error';

function failure(kind: DeviceError['kind']): DeviceError {
  return { kind, message: 'nope', operation: 'test' };
}

describe('DeviceStore', () => {
  let store: DeviceStore;

  beforeEach(() => {
    store = new DeviceStore();
  });

  it('starts out knowing nothing', () => {
    expect(store.connection()).toBe('idle');
    expect(store.device()).toBeUndefined();
    expect(store.lastSeen()).toBeUndefined();
    expect(store.isOnline()).toBeFalse();
  });

  it('records a successful exchange as online, with the time', () => {
    store.setDevice({ Name: 'Lamp', Address: '1.2.3.4' });
    store.markOnline();

    expect(store.connection()).toBe('online');
    expect(store.isOnline()).toBeTrue();
    expect(store.lastSeen()).toBeInstanceOf(Date);
    expect(store.lastError()).toBeUndefined();
  });

  // A 401 means the device is present and talking; reporting it as "not
  // answering" would send the user to check the power supply instead of the
  // token field.
  it('distinguishes an unauthorized device from an unreachable one', () => {
    store.markFailed(failure('unauthorized'));
    expect(store.connection()).toBe('unauthorized');

    store.markFailed(failure('unreachable'));
    expect(store.connection()).toBe('unreachable');

    store.markFailed(failure('rejected'));
    expect(store.connection()).toBe('unreachable');
  });

  it('clears the error once the device answers again', () => {
    store.markFailed(failure('unreachable'));
    expect(store.lastError()).toBeDefined();

    store.markOnline();

    expect(store.lastError()).toBeUndefined();
  });

  // Switching device must not leave the previous device's firmware version and
  // last-seen time on screen under the new device's name.
  it('forgets what it knew when a different device is selected', () => {
    store.setDevice({ Name: 'Lamp', Address: '1.2.3.4' });
    store.setFirmware('2026-05-29-abc1234');
    store.markOnline();

    store.setDevice({ Name: 'Other', Address: '5.6.7.8' });

    expect(store.connection()).toBe('connecting');
    expect(store.lastSeen()).toBeUndefined();
    expect(store.firmware()).toBe('');
    expect(store.deviceName()).toBe('Other');
  });

  // Re-selecting the same device happens on every tab entry, and must not
  // blank a working status line.
  it('keeps what it knows when the same address is set again', () => {
    store.setDevice({ Name: 'Lamp', Address: '1.2.3.4' });
    store.setFirmware('2026-05-29-abc1234');
    store.markOnline();

    store.setDevice({ Name: 'Lamp renamed', Address: '1.2.3.4' });

    expect(store.connection()).toBe('online');
    expect(store.firmware()).toBe('2026-05-29-abc1234');
    expect(store.deviceName()).toBe('Lamp renamed');
  });

  // Requests fire constantly (polling, tab entry, sliders), and a live status
  // line must not flicker because one of them started.
  it('does not report connecting over a device that is answering', () => {
    store.markConnecting();
    expect(store.connection()).toBe('connecting');

    store.markOnline();
    store.markConnecting();
    expect(store.connection()).toBe('online');
  });

  // "Not answering" is a verdict on the attempt that just failed. Leaving it up
  // while the next attempt is in flight is how a screen came to report a device
  // as disconnected for a couple of seconds before it said Connected.
  it('drops a stale unreachable verdict once a new attempt starts', () => {
    store.markFailed(failure('unreachable'));

    store.markConnecting();

    expect(store.connection()).toBe('connecting');
  });

  // Standing facts about the device, not about one request -- and blanking the
  // token state would take the token field away mid-typing.
  it('keeps the token and firmware verdicts while re-checking', () => {
    store.markFailed(failure('unauthorized'));
    store.markConnecting();
    expect(store.connection()).toBe('unauthorized');

    store.markFailed(failure('incompatible'));
    store.markConnecting();
    expect(store.connection()).toBe('incompatible');
  });
});
