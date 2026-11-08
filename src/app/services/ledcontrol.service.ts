import { Injectable } from '@angular/core';
import { Observable, throwError } from 'rxjs';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { catchError, map, timeout, tap } from 'rxjs/operators';

import { LEDStatusJSON } from '../ledstatus';
import { ToastController } from '@ionic/angular';
import { DeviceSettings, Device } from '../settings';
import {
  DeviceError, DeviceErrorContext, classifyDeviceError, describeDeviceError,
} from '../core/device-error';
import { DeviceStore } from '../core/device.store';
import { TOAST_ANCHOR_ID } from '../tabs/toast-anchor';
import { DeviceStatus, SUPPORTED_API_VERSION, toDeviceStatus } from '../adapters/device-status';

/**
 * Every call this app makes to a device.
 *
 * The contract is API version 2, and the app targets exactly that: there are
 * no capability probes, no version comparisons and no 404 fallbacks. What used
 * to live here to paper over older firmware -- two request encodings chosen by
 * a version probe, a `hasStatusEndpoint` flag, a separate clock endpoint and a
 * separate light read -- is gone, because the firmware no longer has two of
 * anything.
 *
 * The one remaining check is `ApiVersion`, and its only job is to produce a
 * sentence a person can act on instead of a bare 404 from a route that was
 * removed.
 */
@Injectable({
  providedIn: 'root'
})
export class LedcontrolService {
  currentDevice?: Device;

  constructor(
    private http: HttpClient,
    public toastController: ToastController,
    private deviceStore: DeviceStore) {
  }

  public setDevice(currentDevice: Device) {
    this.currentDevice = currentDevice;
    this.deviceStore.setDevice(currentDevice);
  }

  // Every device request runs through here, so one place records that the
  // device answered (or did not) for the status indicator to read.
  private track<T>(
    operation: string,
    request: Observable<T>,
    context: DeviceErrorContext = {},
  ): Observable<T> {
    this.deviceStore.markConnecting();
    return request.pipe(
      tap(() => this.deviceStore.markOnline()),
      catchError(this.handleError<T>(operation, context)),
    );
  }

  private url(path: string, device = this.currentDevice): string {
    return `http://${device?.Address}${path}`;
  }

  // Authorization is uniform on the device: with a token set, every request
  // needs it, reads included. So it goes on unconditionally rather than only
  // on writes.
  private requestOptions(device = this.currentDevice, json = false) {
    let headers = new HttpHeaders();
    if (json) {
      headers = headers.set('Content-Type', 'application/json');
    }
    if (device?.ApiToken) {
      headers = headers.set('X-Authorization', device.ApiToken);
    }
    return { headers };
  }

  /**
   * The single read: version, connectivity, clock, light and sensors.
   *
   * A device on a different API version is reported as such and no further
   * requests are made against it, because the routes this app would call may
   * not exist there.
   */
  getStatus(device?: Device): Observable<DeviceStatus> {
    const target = device ?? this.currentDevice;
    const request = this.http.get(this.url('/api/status', target),
                                  this.requestOptions(target)).pipe(
      timeout(2000),
      map((body) => {
        const status = toDeviceStatus(body);
        if (status.apiVersion !== SUPPORTED_API_VERSION) {
          throw new ApiVersionMismatch(status.apiVersion);
        }
        if (device == null) {
          this.deviceStore.setStatus(status);
        }
        return status;
      }),
    );
    // Probing some *other* address (adding a device) must not overwrite the
    // selected device's status.
    return device != null
      ? request.pipe(catchError(this.handleProbeError<DeviceStatus>('Get Status', target)))
      : this.track('Get Status', request);
  }

  getDeviceSettings(device?: Device): Observable<DeviceSettings> {
    const target = device ?? this.currentDevice;
    const request = this.http.get<DeviceSettings>(this.url('/api/config', target),
                                                  this.requestOptions(target)).pipe(
      timeout(2000),
      tap((config) => {
        if (device == null) {
          this.deviceStore.setMeasureIntervalSeconds(config?.MeasureInterval);
        }
      }),
    );
    return device != null
      ? request.pipe(
        catchError(this.handleProbeError<DeviceSettings>('Get Device Settings', target)))
      : this.track('Get Device Settings', request);
  }

  /**
   * Writes only what changed.
   *
   * An absent key keeps its stored value, so this never has to carry fields the
   * app does not model -- which is what the full-document write forced, and why
   * `DeviceSettings` grew five settings nothing in the app reads. The answer is
   * the stored document, so a caller re-renders from it instead of saving and
   * then polling to find out whether it landed.
   */
  applyDeviceSettings(patch: Partial<DeviceSettings>): Observable<DeviceSettings> {
    return this.track('Apply Device Settings',
      this.http.put<DeviceSettings>(this.url('/api/config'), patch,
                                    this.requestOptions(undefined, true)).pipe(
        timeout(3000),
      ), { writes: true });
  }

  /** Partial too: `{ Brightness }` leaves colour and mode alone. */
  setLight(patch: Partial<LEDStatusJSON>): Observable<LEDStatusJSON> {
    return this.track('Set Light',
      this.http.post<LEDStatusJSON>(this.url('/api/led'), patch,
                                    this.requestOptions(undefined, true)).pipe(
        timeout(3000),
      ), { writes: true });
  }

  pressButton(nr: string): Observable<unknown> {
    return this.track('pressButton' + nr,
      this.http.post(this.url(`/api/button/${nr}`), null,
                     this.requestOptions()).pipe(timeout(3000)),
      { writes: true });
  }

  /** Runs the sunrise now for a few seconds, leaving the schedule alone. */
  testAlarm(seconds = 30): Observable<unknown> {
    return this.track('Test Alarm',
      this.http.post(this.url(`/api/alarm/test?seconds=${seconds}`), null,
                     this.requestOptions()).pipe(timeout(3000)),
      { writes: true });
  }

  /**
   * Tells the CO2 sensor that the air around it is fresh (about 420 ppm). The
   * sensor keeps this, so a caller should ask first.
   */
  calibrateCo2(): Observable<unknown> {
    return this.track('Calibrate CO2 sensor',
      this.http.post(this.url('/api/sensors/calibrate'), null,
                     this.requestOptions()).pipe(timeout(3000)),
      { writes: true });
  }

  restartDevice(): Observable<unknown> {
    // A restart kills the request mid-flight by design, so a failure here is
    // not evidence the device is unreachable -- do not let it set that status.
    return this.http.post(this.url('/restart'), null, this.requestOptions()).pipe(
      timeout(3000),
      catchError(this.handleError<unknown>('Restart', { writes: true }))
    );
  }

  // Toasts the failure in words a user can act on, then rethrows so callers
  // see an error instead of a bogus `undefined` success emission.
  private handleError<T>(operation = 'operation', context: DeviceErrorContext = {}) {
    return (error: unknown): Observable<T> => {
      const classified = error instanceof ApiVersionMismatch
        ? error.asDeviceError(operation, this.currentDevice?.Name)
        : classifyDeviceError(error, operation, this.currentDevice?.Name, context);
      this.deviceStore.markFailed(classified);
      console.error(`${operation} failed (${classified.kind})`, error);
      this.presentDeviceError(classified);
      return throwError(() => error);
    };
  }

  /**
   * A probe asks some *other* address whether anything is there.
   *
   * What it hears says nothing about the selected device, so it moves neither
   * the status indicator nor a toast. It used to do both: sweeping five known
   * devices with four of them switched off reported the selected device --
   * answering perfectly well on another screen -- as not answering, four times
   * over, and the tab the user switched to next read that stale verdict until
   * its own refresh landed. The caller sees the original error either way.
   */
  private handleProbeError<T>(operation: string, device?: Device) {
    return (error: unknown): Observable<T> => {
      console.warn(`${operation} failed for ${device?.Address}`, error);
      return throwError(() => error);
    };
  }

  private presentDeviceError(error: DeviceError) {
    // The status indicator reports reachability continuously and every screen
    // shows it, so toasting each failed request as well would mean three
    // toasts for one refresh saying what the header already says. The same
    // goes for a version mismatch, which is a standing state of the device
    // rather than a thing that just went wrong.
    if (error.kind === 'unreachable' || error.kind === 'incompatible') {
      return;
    }
    this.presentToast(describeDeviceError(error), error.kind === 'rejected' ? 5000 : 3500);
  }

  async presentToast(message: string, duration = 3500) {
    const toast = await this.toastController.create({
      message: message,
      duration: duration,
      // A bottom toast covers the tab bar, so a message about a failed write
      // takes the tabs away for as long as it is up. Anchoring it to the tab
      // bar keeps it within thumb reach but lifts it clear of the buttons.
      // The bar is mounted on every route, so the anchor is always there.
      position: 'bottom',
      positionAnchor: TOAST_ANCHOR_ID,
    });
    toast.present();
  }
}

/** A device speaking a contract this build does not implement. */
export class ApiVersionMismatch extends Error {
  constructor(readonly reported: number) {
    super(`device reports API version ${reported}, expected ${SUPPORTED_API_VERSION}`);
    this.name = 'ApiVersionMismatch';
  }

  asDeviceError(operation: string, deviceName?: string): DeviceError {
    const subject = deviceName && deviceName.length > 0 ? deviceName : 'This device';
    return {
      kind: 'incompatible',
      message: Number.isFinite(this.reported) && this.reported > 0
        ? `${subject} speaks a different version of the device API (${this.reported}).`
        : `${subject} is running firmware that is too old for this app.`,
      action: 'Update its firmware to use it with this version of the app.',
      operation,
    };
  }
}
