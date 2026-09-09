import { Injectable } from '@angular/core';
import { Observable, throwError, firstValueFrom, of } from 'rxjs';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { catchError, map, timeout, tap } from 'rxjs/operators';

import { LEDStatus, LEDStatusJSON } from '../ledstatus';
import { DEFAULT_LED_STATUS } from '../ledstatus-mockup';
import { ToastController } from '@ionic/angular';
import { DeviceSettings, Device } from '../settings';
import {
  DeviceError, DeviceErrorContext, classifyDeviceError, describeDeviceError,
} from '../core/device-error';
import { DeviceStore } from '../core/device.store';
import { DeviceStatus, toDeviceStatus } from '../adapters/device-status';


@Injectable({
  providedIn: 'root'
})
export class LedcontrolService {
  currentDevice?: Device;
  ledStatus: LEDStatus;

  // Firmware version of the current device, e.g. "2026-05-29-89634f2".
  // Empty while unknown or when the device runs old firmware.
  firmwareVersion = '';
  // Build date parsed from firmwareVersion. Not used for anything yet.
  firmwareDate?: Date;
  private useRawJson = false;
  private versionProbe: Promise<string> = Promise.resolve('');
  // Capability flags rather than version comparisons at call sites. Undefined
  // means "not asked yet"; false means this device answered 404 and the app
  // should stop asking and fall back.
  private hasStatusEndpoint?: boolean;

  constructor(
    private http: HttpClient,
    public toastController: ToastController,
    private deviceStore: DeviceStore) {
    this.ledStatus = DEFAULT_LED_STATUS;
    console.log('led message ' + this.ledStatus.message);
  }

  public setDevice(currentDevice: Device) {
    this.currentDevice = currentDevice;
    console.log('ledcontrol:set device' + JSON.stringify(this.currentDevice));
    this.deviceStore.setDevice(currentDevice);
    this.hasStatusEndpoint = undefined;
    this.versionProbe = this.probeFirmwareVersion();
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

  // Resolves to the firmware version of the current device ('' for old firmware).
  public getFirmwareVersion(): Promise<string> {
    return this.versionProbe;
  }

  private probeFirmwareVersion(): Promise<string> {
    const url = "http://" + this.currentDevice?.Address + "/api/version";
    this.firmwareVersion = '';
    this.firmwareDate = undefined;
    this.useRawJson = false;
    // Send the auth header too: on firmware that requires a token an
    // unauthenticated probe would 401, and we would wrongly fall back to the
    // legacy encoding. setDevice() assigns currentDevice before probing.
    return firstValueFrom(
      this.http.get(url, { ...this.requestOptions(), responseType: 'text' }).pipe(timeout(2000)))
      .then(version => {
        // Expected form: "YYYY-MM-DD-<githash>". Anything else (e.g. a catch-all
        // HTML page) must not switch the request format.
        const match = version.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (match == null) {
          console.warn('unexpected /api/version answer: ' + version);
          return '';
        }
        this.firmwareVersion = version.trim();
        this.firmwareDate = new Date(+match[1], +match[2] - 1, +match[3]);
        this.useRawJson = true;
        this.deviceStore.setFirmware(this.firmwareVersion);
        console.log('firmware ' + this.firmwareVersion + ' — using raw JSON requests');
        return this.firmwareVersion;
      })
      .catch(() => {
        console.log('no /api/version — old firmware, using legacy request format');
        return '';
      });
  }

  // Content-Type for body-carrying requests, per detected firmware.
  //
  // OLD firmware (no /api/version) only exposes a request body as a POST param
  // when the Content-Type is application/x-www-form-urlencoded; with any other
  // Content-Type the body is dropped and the firmware silently writes nothing.
  // So legacy stays the default until the probe answers.
  //
  // NEW firmware reads raw request bodies and is detected via /api/version.
  // It accepts BOTH encodings (verified against 2026-09-07-dc2a828), so the
  // pre-probe window is harmless and no request needs to wait on the probe.
  private get writeContentType(): string {
    return this.useRawJson ? 'application/json' : 'application/x-www-form-urlencoded';
  }

  private requestOptions(device = this.currentDevice, contentType?: string) {
    let headers = new HttpHeaders();
    if (contentType) {
      headers = headers.set('Content-Type', contentType);
    }
    if (device?.ApiToken) {
      headers = headers.set('X-Authorization', device.ApiToken);
    }
    return { headers };
  }

  getLedStatus(): Observable<LEDStatusJSON> {
    const url = "http://" + this.currentDevice?.Address + "/api/led";
    console.log('get led status from:' + url);
    return this.track('getLedStatus', this.http.get<LEDStatusJSON>(url, this.requestOptions()).pipe(
      tap(_ => console.log('fetched led status')),
    ));
  }

  saveStatus(ledstatus: LEDStatusJSON): Observable<any> {
    const url = "http://" + this.currentDevice?.Address + "/api/led"
    console.log('get led status from:' + url);
    console.log(`Save: ` + ledstatus.Message + " mode: " + ledstatus.Mode + " Colors:[" +
      ledstatus.Brightness +
      "," + ledstatus.Red +
      "," + ledstatus.Green +
      "," + ledstatus.Blue +
      "]")
    return this.track('saveStatus', this.http.post(url, ledstatus, this.requestOptions(undefined, this.writeContentType)).pipe(
      timeout(3000),
      tap(_ => console.log(`updated led ` + ledstatus.Message)),
    ), { writes: true });
  }

  pressButton(nr: string): Observable<any> {
    const url = "http://" + this.currentDevice?.Address + "/api/button" + nr
    console.log('Button:' + nr + 'pressed');

    return this.track('pressButton' + nr, this.http.get<any>(url, this.requestOptions()).pipe(
      timeout(3000),
      tap(_ => console.log(`updated led `)),
    ), { writes: true });
  }


  getDeviceSettings(device?: Device): Observable<DeviceSettings> {
    let url = "http://" + this.currentDevice?.Address + "/api/config";
    if (device != null) {
      url = "http://" + device.Address + "/api/config";
    }
    console.log('get device settings from:' + url);
    // A probe of some *other* address (adding a device) must not overwrite the
    // selected device's status, so only the current-device path is tracked.
    const request = this.http.get<DeviceSettings>(url, this.requestOptions(device)).pipe(
      timeout(2000),
      tap(_ => console.log('fetched device settings')),
    );
    return device != null
      ? request.pipe(catchError(this.handleError<DeviceSettings>('Get Device Settings')))
      : this.track('Get Device Settings', request);
  }

  // GET /api/status, or undefined when the device does not serve it (any
  // firmware older than 2026-09-07). Not an error: the caller falls back to
  // /api/config plus /api/time.
  getStatus(): Observable<DeviceStatus | undefined> {
    if (this.hasStatusEndpoint === false) {
      return of(undefined);
    }
    const url = "http://" + this.currentDevice?.Address + "/api/status";
    // The 404 has to be turned into an answer *inside* the request, before
    // track() wraps it: track() classifies and toasts whatever fails, so a
    // catchError() bolted on afterwards still lets the user see "rejected the
    // change" for a capability the firmware simply does not have.
    const request = this.http.get(url, this.requestOptions()).pipe(
      timeout(2000),
      map(body => {
        this.hasStatusEndpoint = true;
        return toDeviceStatus(body);
      }),
      catchError((error: unknown) => {
        // Only a 404 proves the endpoint is missing. A timeout means the device
        // is unreachable, and must not permanently disable the capability.
        if (error instanceof HttpErrorResponse && error.status === 404) {
          this.hasStatusEndpoint = false;
          return of(undefined);
        }
        return throwError(() => error);
      }),
    );
    return this.track('Get Status', request);
  }

  // Runs the sunrise now for a few seconds, leaving the schedule alone.
  testAlarm(seconds = 30): Observable<unknown> {
    const url = "http://" + this.currentDevice?.Address + "/api/alarm/test?seconds=" + seconds;
    return this.track('Test Alarm', this.http.post(url, null, this.requestOptions()).pipe(
      timeout(3000),
    ), { writes: true });
  }

  getTime(): Observable<string> {
    const url = "http://" + this.currentDevice?.Address + "/api/time";
    console.log('get time from:' + url);
    return this.track('Get Time', this.http.get(url, { ...this.requestOptions(), responseType: 'text' }).pipe(
      timeout(1000),
      tap(_ => console.log('fetched device time')),
    ));
  }

  applyDeviceSettings(deviceSettings: DeviceSettings): Observable<any> {
    const url = "http://" + this.currentDevice?.Address + "/api/config"
    console.log('set device settings to :' + url);
    console.log(`Apply: ` + JSON.stringify(deviceSettings))
    return this.track('Apply Device Settings', this.http.put(url, deviceSettings, this.requestOptions(undefined, this.writeContentType)), { writes: true });
  }

  restartDevice(): Observable<any> {
    const url = "http://" + this.currentDevice?.Address + "/restart"
    console.log('restart:' + url);
    // A restart kills the request mid-flight by design, so a failure here is
    // not evidence the device is unreachable -- do not let it set that status.
    return this.http.get(url, this.requestOptions()).pipe(
      timeout(3000),
      catchError(this.handleError<any>('Restart', { writes: true }))
    );
  }

  // no restart of controller
  saveDeviceSettings(deviceSettings: DeviceSettings): Observable<any> {
    const url = "http://" + this.currentDevice?.Address + "/api/config"
    console.log('set device settings to :' + url);
    console.log(`Apply: ` + JSON.stringify(deviceSettings))
    return this.track('Apply Device Settings', this.http.put(url, deviceSettings, this.requestOptions(undefined, this.writeContentType)), { writes: true });
  }


  // Toasts the failure in words a user can act on, then rethrows so callers
  // see an error instead of a bogus `undefined` success emission.
  //
  // What reached the user before was the raw transport string -- e.g.
  // "getLedStatus failed: Http failure response for
  // http://192.168.4.1/api/led: 0 Unknown Error" -- for 1.5 seconds. It named
  // neither the problem nor a remedy.
  private handleError<T>(operation = 'operation', context: DeviceErrorContext = {}) {
    return (error: unknown): Observable<T> => {
      const classified = classifyDeviceError(
        error, operation, this.currentDevice?.Name, context,
      );
      this.deviceStore.markFailed(classified);
      console.error(`${operation} failed (${classified.kind})`, error);
      this.presentDeviceError(classified);
      return throwError(() => error);
    };
  }

  private presentDeviceError(error: DeviceError) {
    // The status indicator reports reachability continuously and every screen
    // shows it, so toasting each failed request as well would mean three
    // toasts for one refresh saying what the header already says.
    if (error.kind === 'unreachable') {
      return;
    }
    this.presentToast(describeDeviceError(error), error.kind === 'rejected' ? 5000 : 3500);
  }

  async presentToast(message: string, duration = 3500) {
    const toast = await this.toastController.create({
      message: message,
      duration: duration,
    });
    toast.present();
  }

}
