import { Injectable, computed, signal } from '@angular/core';

import { Device } from '../settings';
import { DeviceError } from './device-error';
import { DeviceStatus, hasFeature } from '../adapters/device-status';

/**
 * What the app currently knows about its ability to talk to the selected
 * device. `connecting` is the state between asking and hearing back, so the UI
 * can distinguish "we have not tried yet" from "we are waiting".
 */
export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'online'
  | 'unreachable'
  | 'unauthorized'
  | 'incompatible';

/**
 * One owner of "which device are we talking to, and is it answering".
 *
 * Before this existed, every component read the stored settings and called
 * `setDevice()` in its own `ngOnInit`, and nothing at all tracked reachability:
 * the closest thing to a connection indicator was the word "No connection"
 * appearing in the LED status message line.
 *
 * Signals rather than a `BehaviorSubject` because the app is zoneless — a
 * signal write schedules change detection on its own, including for replies
 * that land outside Angular's zone.
 */
@Injectable({ providedIn: 'root' })
export class DeviceStore {
  private readonly _device = signal<Device | undefined>(undefined);
  private readonly _connection = signal<ConnectionState>('idle');
  private readonly _lastSeen = signal<Date | undefined>(undefined);
  private readonly _lastError = signal<DeviceError | undefined>(undefined);
  private readonly _firmware = signal<string>('');
  private readonly _status = signal<DeviceStatus | undefined>(undefined);
  private readonly _measureIntervalSeconds = signal(30);

  readonly device = this._device.asReadonly();
  readonly connection = this._connection.asReadonly();
  readonly lastSeen = this._lastSeen.asReadonly();
  readonly lastError = this._lastError.asReadonly();
  /** Firmware version of the selected device. */
  readonly firmware = this._firmware.asReadonly();
  /**
   * The last /api/status. One read now carries the clock, the light and the
   * sensors, so screens that only need to *show* live state read it from here
   * rather than each making their own request.
   */
  readonly status = this._status.asReadonly();
  /** How often the device measures, for deciding when a reading is stale. */
  readonly measureIntervalSeconds = this._measureIntervalSeconds.asReadonly();

  readonly deviceName = computed(() => this._device()?.Name ?? '');
  readonly deviceAddress = computed(() => this._device()?.Address ?? '');
  readonly isOnline = computed(() => this._connection() === 'online');
  /** Light control, presets, buttons. ESP8266 sensor nodes lack it. */
  readonly hasLamp = computed(() => hasFeature(this._status(), 'lamp'));
  readonly hasAlarm = computed(() => hasFeature(this._status(), 'alarm'));

  /** Selecting a device resets everything we knew about the previous one. */
  setDevice(device: Device): void {
    const previous = this._device();
    this._device.set(device);
    if (previous?.Address !== device.Address) {
      this._connection.set('connecting');
      this._lastSeen.set(undefined);
      this._lastError.set(undefined);
      this._firmware.set('');
      this._status.set(undefined);
    }
  }

  setStatus(status: DeviceStatus): void {
    this._status.set(status);
    this._firmware.set(status.version);
  }

  setMeasureIntervalSeconds(seconds: number): void {
    if (Number.isFinite(seconds) && seconds > 0) {
      this._measureIntervalSeconds.set(seconds);
    }
  }

  setFirmware(version: string): void {
    this._firmware.set(version);
  }

  markConnecting(): void {
    // Online stays online: a poll starting while we already know the device is
    // answering should not blank a working status line.
    //
    // `unreachable` does not stay. It is a verdict on the previous attempt,
    // and leaving it up while the next one is in flight is how a screen came
    // to say "Not answering" for a couple of seconds about a device that was
    // about to answer. "Connecting…" is what we actually know at that point.
    //
    // The two standing states -- wrong token, wrong firmware -- stay as well.
    // They describe the device rather than the request, and clearing
    // `unauthorized` would pull the token field out from under someone in the
    // middle of typing into it.
    const connection = this._connection();
    if (connection === 'idle' || connection === 'unreachable') {
      this._connection.set('connecting');
    }
  }

  markOnline(): void {
    this._connection.set('online');
    this._lastSeen.set(new Date());
    this._lastError.set(undefined);
  }

  markFailed(error: DeviceError): void {
    this._lastError.set(error);
    // A 401 means the device is present and talking — it just wants its token.
    // Reporting that as "not answering" would send the user looking at the
    // power supply instead of the token field. A version mismatch is the same
    // shape of mistake: the device is right there, and the fix is its
    // firmware, not its power or its network.
    this._connection.set(
      error.kind === 'unauthorized' ? 'unauthorized'
        : error.kind === 'incompatible' ? 'incompatible'
          : 'unreachable');
  }
}
