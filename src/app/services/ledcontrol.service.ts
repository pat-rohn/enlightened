import { Injectable } from '@angular/core';
import { Observable, throwError, firstValueFrom } from 'rxjs';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { catchError, timeout, tap } from 'rxjs/operators';

import { LEDStatus, LEDStatusJSON } from '../ledstatus';
import { DEFAULT_LED_STATUS } from '../ledstatus-mockup';
import { ToastController } from '@ionic/angular';
import { DeviceSettings, Device } from '../settings';
import { DeviceError, classifyDeviceError, describeDeviceError } from '../core/device-error';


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

  constructor(private http: HttpClient, public toastController: ToastController) {
    this.ledStatus = DEFAULT_LED_STATUS;
    console.log('led message ' + this.ledStatus.message);
  }

  public setDevice(currentDevice: Device) {
    this.currentDevice = currentDevice;
    console.log('ledcontrol:set device' + JSON.stringify(this.currentDevice));
    this.versionProbe = this.probeFirmwareVersion();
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
    return this.http.get<LEDStatusJSON>(url, this.requestOptions()).pipe(
      tap(_ => console.log('fetched led status')),
      catchError(this.handleError<LEDStatusJSON>('getLedStatus'))
    );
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
    return this.http.post(url, ledstatus, this.requestOptions(undefined, this.writeContentType)).pipe(
      timeout(3000),
      tap(_ => console.log(`updated led ` + ledstatus.Message)),
      catchError(this.handleError<any>('saveStatus'))
    );
  }

  pressButton(nr: string): Observable<any> {
    const url = "http://" + this.currentDevice?.Address + "/api/button" + nr
    console.log('Button:' + nr + 'pressed');

    return this.http.get<any>(url, this.requestOptions()).pipe(
      timeout(3000),
      tap(_ => console.log(`updated led `)),
      catchError(this.handleError<any>('pressButton' + nr))
    );
  }


  getDeviceSettings(device?: Device): Observable<DeviceSettings> {
    let url = "http://" + this.currentDevice?.Address + "/api/config";
    if (device != null) {
      url = "http://" + device.Address + "/api/config";
    }
    console.log('get device settings from:' + url);
    return this.http.get<DeviceSettings>(url, this.requestOptions(device)).pipe(
      timeout(2000),
      tap(_ => console.log('fetched device settings')),
      catchError(this.handleError<DeviceSettings>('Get Device Settings'))
    );
  }

  getTime(): Observable<string> {
    const url = "http://" + this.currentDevice?.Address + "/api/time";
    console.log('get time from:' + url);
    return this.http.get(url, { ...this.requestOptions(), responseType: 'text' }).pipe(
      timeout(1000),
      tap(_ => console.log('fetched device settings')),
      catchError(this.handleError<string>('Get Time')));
  }

  applyDeviceSettings(deviceSettings: DeviceSettings): Observable<any> {
    const url = "http://" + this.currentDevice?.Address + "/api/config"
    console.log('set device settings to :' + url);
    console.log(`Apply: ` + JSON.stringify(deviceSettings))
    return this.http.put(url, deviceSettings, this.requestOptions(undefined, this.writeContentType)).pipe(
      catchError(this.handleError<any>('Apply Device Settings'))
    );
  }

  restartDevice(): Observable<any> {
    const url = "http://" + this.currentDevice?.Address + "/restart"
    console.log('restart:' + url);
    return this.http.get(url, this.requestOptions()).pipe(
      timeout(3000),
      catchError(this.handleError<any>('Restart'))
    );
  }

  // no restart of controller
  saveDeviceSettings(deviceSettings: DeviceSettings): Observable<any> {
    const url = "http://" + this.currentDevice?.Address + "/api/config"
    console.log('set device settings to :' + url);
    console.log(`Apply: ` + JSON.stringify(deviceSettings))
    return this.http.put(url, deviceSettings, this.requestOptions(undefined, this.writeContentType)).pipe(
      catchError(this.handleError<any>('Apply Device Settings'))
    );
  }


  // The last classified failure, for a status indicator to read.
  lastError?: DeviceError;

  // Toasts the failure in words a user can act on, then rethrows so callers
  // see an error instead of a bogus `undefined` success emission.
  //
  // What reached the user before was the raw transport string -- e.g.
  // "getLedStatus failed: Http failure response for
  // http://192.168.4.1/api/led: 0 Unknown Error" -- for 1.5 seconds. It named
  // neither the problem nor a remedy.
  private handleError<T>(operation = 'operation') {
    return (error: unknown): Observable<T> => {
      const classified = classifyDeviceError(error, operation, this.currentDevice?.Name);
      this.lastError = classified;
      console.error(`${operation} failed (${classified.kind})`, error);
      this.presentDeviceError(classified);
      return throwError(() => error);
    };
  }

  private presentDeviceError(error: DeviceError) {
    // Every kind still toasts. Once a persistent status indicator reports
    // reachability continuously, the 'unreachable' case should stop toasting
    // there rather than here -- suppressing it now would leave the most common
    // failure with no feedback at all.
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
