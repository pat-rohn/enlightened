import { Component, OnInit, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DeviceStore } from '../core/device.store';
import { DeviceSettings } from '../settings';
import { Co2Calibration } from '../adapters/device-status';
import { LocalstorageService } from '../services/localstorage.service'
import { LedcontrolService } from '../services/ledcontrol.service';
import { AlertController } from '@ionic/angular';
import { APP_VERSION } from '../../environments/version';
import { FIELD_GROUPS, FieldDef } from './device-fields';

const DEFAULT_WIFI_SSID = 'Enlighted';
const DEFAULT_WIFI_PASSWORD = 'enlighten-me';

/**
 * One device's configuration.
 *
 * Device identity -- the list, adding, removing, choosing the primary one --
 * belongs to the Devices screen. This screen edits the configuration of the
 * device it was opened for.
 */
@Component({
  standalone: false,
  selector: 'app-settings-view',
  templateUrl: './settings-view.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./settings-view.component.scss'],
})
export class SettingsViewComponent implements OnInit {
  deviceConfig?: DeviceSettings;
  enableSave = true;
  // Which long-running action is in flight, so the action row can put a
  // spinner on the button that is actually working rather than hiding the
  // whole row.
  busyAction: 'apply' | 'restart' | 'refresh' | null = null;
  // Validation messages by field key, rendered under the offending field.
  // Refusing a save with only a console.error meant the button looked broken.
  fieldErrors: Partial<Record<keyof DeviceSettings, string>> = {};
  // Firmware version of the connected device; '' means old firmware (no /api/version).
  firmwareVersion = '';
  /** Installer fields -- pins and timings -- stay collapsed until asked for. */
  showAdvanced = false;

  readonly appVersion = APP_VERSION;
  readonly groups = FIELD_GROUPS;

  /** What the device last confirmed, for dirty-checking. */
  private savedConfigJson?: string;

  constructor(
    private localStorage: LocalstorageService,
    private ledcontrolService: LedcontrolService,
    private alertController: AlertController,
    private cdr: ChangeDetectorRef,
    private deviceStore: DeviceStore) {
  }

  async ngOnInit() {
    // The device this screen edits is selected by whoever opened it; on a cold
    // start that is the stored primary device.
    await this.localStorage.ready;
    try {
      const config = await firstValueFrom(this.ledcontrolService.getDeviceSettings());
      if (config != null) {
        this.adopt(config);
      }
    } catch (err) {
      console.error(err);
    }
    try {
      // For the calibration below, which is live state rather than a setting.
      await firstValueFrom(this.ledcontrolService.getStatus());
    } catch (err) {
      console.error(err);
    }
    this.firmwareVersion = this.deviceStore.firmware();
    this.cdr.markForCheck();
  }

  /** The CO2 sensor's calibration, shown only on a device that can do it. */
  get co2Calibration(): Co2Calibration {
    return this.deviceStore.status()?.sensors.co2Calibration ?? 'none';
  }

  async confirmCo2Calibration() {
    const alert = await this.alertController.create({
      header: 'Calibrate the CO2 sensor?',
      message: 'Only do this when the sensor has been in fresh air for at least '
        + 'two minutes, for example at an open window. It will treat the air '
        + 'around it as 420 ppm from now on, so doing this indoors makes every '
        + 'later reading too low.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Calibrate', handler: () => { void this.calibrateCo2(); } },
      ],
    });
    await alert.present();
  }

  async calibrateCo2() {
    try {
      await firstValueFrom(this.ledcontrolService.calibrateCo2());
      this.ledcontrolService.presentToast('Calibration sent to the sensor.', 2500);
    } catch (err) {
      // The service has already said what went wrong.
      console.error(err);
    }
  }

  /**
   * The form is empty. Say why, rather than leaving "pull down to try again"
   * as the only explanation for a device that is switched off or wants a
   * token -- pulling down will not fix either.
   *
   * The page stays put rather than bouncing back to the list: a device that
   * answered with a 401 needs its token typed in, and the field for that is
   * on this screen.
   */
  get noConfigTitle(): string {
    return this.deviceStore.connection() === 'connecting'
      ? 'Reading the settings…'
      : 'No settings loaded';
  }

  get noConfigReason(): string {
    switch (this.deviceStore.connection()) {
      case 'connecting':
        return '';
      case 'unauthorized':
        return 'This device will not hand over its settings without its API '
          + 'token. Enter it above.';
      case 'incompatible':
        return 'This device runs firmware this app does not speak. Update the '
          + 'device and open it again.';
      case 'unreachable':
        return 'This device is not answering. It may be switched off, or on a '
          + 'different network than this phone.';
      default:
        return 'The device has not sent its settings. Pull down to try again.';
    }
  }

  private adopt(config: DeviceSettings) {
    this.deviceConfig = config;
    this.savedConfigJson = JSON.stringify(config);
  }

  /** Whether the form holds edits the device has not confirmed. */
  get dirty(): boolean {
    if (this.savedConfigJson == null || this.deviceConfig == null) return false;
    return JSON.stringify(this.deviceConfig) !== this.savedConfigJson;
  }

  isFieldVisible(field: FieldDef): boolean {
    if (field.advanced && !this.showAdvanced) return false;
    if (!field.showWhen || !this.deviceConfig) return true;
    const val = (this.deviceConfig as unknown as Record<string, unknown>)[field.showWhen.field];
    if (field.showWhen.greaterThan !== undefined) return (val as number) > field.showWhen.greaterThan;
    return !!val;
  }

  /** True when any group member is showing, so empty headers stay hidden. */
  hasVisibleField(fields: readonly FieldDef[]): boolean {
    return fields.some((field) => this.isFieldVisible(field));
  }

  /**
   * The firmware blanks `WiFiPassword` and `ApiToken` on read and reports
   * whether one is stored. Without surfacing that, an empty password field
   * looked like an open network, and nothing said that leaving it blank keeps
   * the stored value.
   */
  secretHint(field: FieldDef): string {
    if (field.secretFlag == null || this.deviceConfig == null) return '';
    const stored = (this.deviceConfig as unknown as Record<string, unknown>)[field.secretFlag];
    return stored === true
      ? 'Already set on the device. Leave blank to keep it.'
      : 'Not set.';
  }

  handleRefresh(event: { target: { complete: () => void } }) {
    this.clickedRefreshDevice().finally(() => {
      event.target.complete();
      this.cdr.markForCheck();
    });
  }

  async clickedRefreshDevice() {
    // Re-reading overwrites the form, so unsaved edits must not vanish
    // silently the way they did on every tab re-entry.
    if (this.dirty && !await this.confirmDiscard()) return;

    this.enableSave = false;
    this.busyAction = 'refresh';
    this.cdr.markForCheck();
    try {
      const res = await firstValueFrom(this.ledcontrolService.getDeviceSettings());
      if (res != null) {
        this.adopt(res);
      }
    } catch (err) {
      console.log(err);
    }
    this.firmwareVersion = this.deviceStore.firmware();
    this.enableSave = true;
    this.busyAction = null;
    this.cdr.markForCheck();
  }

  async clickedApplyDeviceConfig() {
    this.enableSave = false;
    this.busyAction = 'apply';
    this.fieldErrors = {};

    if (this.deviceConfig?.ServerAddress && !this.isValidUrl(this.deviceConfig.ServerAddress)) {
      this.fieldErrors.ServerAddress = 'Enter a full address starting with http:// or https://';
    }
    if (this.deviceConfig?.Button2GetURL && !this.isValidUrl(this.deviceConfig.Button2GetURL)) {
      this.fieldErrors.Button2GetURL = 'Enter a full address starting with http:// or https://';
    }
    if (Object.keys(this.fieldErrors).length > 0) {
      this.enableSave = true;
      this.busyAction = null;
      this.ledcontrolService.presentToast(
        'Nothing was sent: check the highlighted fields.', 3000);
      this.cdr.markForCheck();
      return;
    }

    const apiToken = this.deviceConfig!.ApiToken;
    // Store the token locally BEFORE the write. Every mutating endpoint is
    // token-gated, so persisting only after a successful apply is a
    // chicken-and-egg trap: the apply itself 401s, and the token the user
    // just typed is never saved -- leaving no way to ever authenticate.
    await this.persistApiToken(apiToken);
    let applied = false;
    let restartRequired = false;
    try {
      // The write answers with the stored document, so there is nothing to
      // re-read, and it carries RestartRequired -- the device knows which of
      // its settings it can pick up live, and now says so.
      const stored = await firstValueFrom(
        this.ledcontrolService.applyDeviceSettings(this.deviceConfig!));
      if (stored != null) {
        this.adopt(stored);
        restartRequired = stored.RestartRequired === true;
      }
      applied = true;
    } catch (err) {
      console.error(err);
    }
    this.enableSave = true;
    this.busyAction = null;
    this.cdr.markForCheck();

    if (applied && restartRequired) {
      // Only when the device says so. This used to offer a restart after every
      // save, on the assumption that nothing on this screen applies live --
      // true of most fields, but it meant prompting for a reboot after
      // changing a light preset, which takes effect immediately.
      await this.offerRestart();
    } else if (applied) {
      this.ledcontrolService.presentToast('Saved and applied.', 2500);
    }
  }

  private async offerRestart() {
    const alert = await this.alertController.create({
      header: 'Restart to apply?',
      message: 'The settings are stored, but the device uses them only after a '
        + 'restart. It will be unreachable for a few seconds.',
      buttons: [
        { text: 'Later', role: 'cancel' },
        { text: 'Restart now', handler: () => { void this.clickedRestart(); } },
      ],
    });
    await alert.present();
  }

  async clickedRestart() {
    this.enableSave = false;
    this.busyAction = 'restart';
    this.cdr.markForCheck();
    try {
      await firstValueFrom(this.ledcontrolService.restartDevice());
    } catch (err) {
      // The restart request itself often dies mid-reboot -- that's expected.
      console.error(err);
    }
    // The device is unreachable while it reboots; wait, then retry the refetch
    // a few times instead of blanking the form on the first failure.
    await this.delay(4000);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await firstValueFrom(this.ledcontrolService.getDeviceSettings());
        if (res != null) {
          this.adopt(res);
          break;
        }
      } catch (err) {
        console.error(err);
        await this.delay(2000);
      }
    }
    this.enableSave = true;
    this.busyAction = null;
    this.cdr.markForCheck();
  }

  /**
   * Sends the device back to its own access point.
   *
   * Deliberately leaves `ServerAddress` alone: the old version overwrote it
   * with `http://localhost:3000`, which means nothing on a device and silently
   * discarded whatever backend the user had configured.
   */
  async resetWiFi() {
    if (this.deviceConfig == null) {
      return;
    }
    this.deviceConfig.IsConfigured = false;
    this.deviceConfig.WiFiName = DEFAULT_WIFI_SSID;
    this.deviceConfig.WiFiPassword = DEFAULT_WIFI_PASSWORD;
    this.deviceConfig.IsOfflineMode = true;

    try {
      await firstValueFrom(this.ledcontrolService.applyDeviceSettings(this.deviceConfig));
      const res = await firstValueFrom(this.ledcontrolService.getDeviceSettings());
      if (res != null) {
        this.adopt(res);
      }
      this.ledcontrolService.presentToast(
        'Wi-Fi reset. Restart the device to make it open its own access point.', 5000);
    } catch (err) {
      console.error(err);
    }
    this.cdr.markForCheck();
  }

  async confirmResetWiFi() {
    const alert = await this.alertController.create({
      header: 'Reset Wi-Fi?',
      message: 'The device will forget your network and open its own instead, named '
        + `after the device ("${this.deviceConfig?.SensorID || 'EnlightenedDevice'}") with the password "${DEFAULT_WIFI_PASSWORD}". `
        + 'You will need to join that network to set it up again.',
      buttons: [
        { text: 'Keep current Wi-Fi', role: 'cancel' },
        { text: 'Reset', role: 'destructive', handler: () => { void this.resetWiFi(); } },
      ],
    });
    await alert.present();
  }

  async confirmRestart() {
    const alert = await this.alertController.create({
      header: 'Restart the device?',
      message: 'It will be unreachable for a few seconds. Any alarm currently '
        + 'running will stop.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Restart', handler: () => { void this.clickedRestart(); } },
      ],
    });
    await alert.present();
  }

  private confirmDiscard(): Promise<boolean> {
    return new Promise(async (resolve) => {
      const alert = await this.alertController.create({
        header: 'Discard unsaved changes?',
        message: 'The settings you changed have not been sent to the device yet.',
        buttons: [
          { text: 'Keep editing', role: 'cancel', handler: () => resolve(false) },
          { text: 'Discard', role: 'destructive', handler: () => resolve(true) },
        ],
      });
      alert.onDidDismiss().then(() => resolve(false));
      await alert.present();
    });
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private async persistApiToken(apiToken: string): Promise<void> {
    // A blank form value means "leave the stored token alone", matching the
    // device's own absent-means-keep rule.
    const address = this.ledcontrolService.currentDevice?.Address;
    if (!apiToken || !address) return;
    await this.localStorage.setApiToken(address, apiToken);
  }

  private isValidUrl(url: string): boolean {
    // Accept only http:// and https:// URLs -- reject empty strings, bare IPs, and other schemes.
    if (!url) return true; // optional field
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  /** Field values are read and written through here to keep templates typed. */
  valueOf(field: FieldDef): unknown {
    return (this.deviceConfig as unknown as Record<string, unknown>)?.[field.key];
  }

  setValue(field: FieldDef, value: unknown): void {
    if (this.deviceConfig == null) return;
    (this.deviceConfig as unknown as Record<string, unknown>)[field.key] = value;
  }

  toggleAdvanced(): void {
    this.showAdvanced = !this.showAdvanced;
  }
}
