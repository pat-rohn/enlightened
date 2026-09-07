import { Component, OnInit, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DeviceSettings, SunriseSettings, Settings } from '../settings'
import { LocalstorageService } from '../services/localstorage.service'
import { LedcontrolService } from '../services/ledcontrol.service';
import { AlertController } from '@ionic/angular';


@Component({
  standalone: false,
  selector: 'app-sunrise',
  templateUrl: './sunrise.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./sunrise.component.scss'],
})
export class SunriseComponent implements OnInit {
  settings?: Settings;
  sunriseSettings?: SunriseSettings;
  deviceSettings?: DeviceSettings;
  currentTime = "-";
  enableSave = true;
  private savedSunriseJson?: string;


  constructor(
    private localStorage: LocalstorageService,
    private ledcontrolService: LedcontrolService,
    private alertController: AlertController,
    private cdr: ChangeDetectorRef) {
    }

  async ngOnInit() {
    console.log("init view comp");
    const resSettings = await this.localStorage.readSettings();
    this.settings = resSettings;
    this.ledcontrolService.setDevice(this.settings.CurrentDevice);
    this.cdr.markForCheck();
    try {
      const res = await firstValueFrom(this.ledcontrolService.getDeviceSettings());
      this.sunriseSettings = res.SunriseSettings;
      this.deviceSettings = res;
      this.snapshotSavedSunrise();
    } catch (e) { console.error(e); }

    try {
      this.currentTime = await firstValueFrom(this.ledcontrolService.getTime());
    } catch (e) { console.error(e); }
    // Zoneless: these values arrived from async HTTP, so nudge change detection.
    this.cdr.markForCheck();
  }

  handleRefresh(event: any) {
    this.clickedRefresh().then(_ => {
      console.log("handle Refresher complete")
      event.target.complete()
      this.enableSave = true;
      this.cdr.markForCheck();
    })
  };


  async clickedRefresh() {
    if (this.hasUnsavedChanges() && !await this.confirmDiscard()) {
      return;
    }

    this.enableSave = false;
    this.cdr.markForCheck();
    try {
      const res = await firstValueFrom(this.ledcontrolService.getDeviceSettings());
      this.sunriseSettings = res.SunriseSettings;
      this.deviceSettings = res;
      this.snapshotSavedSunrise();
      console.log(JSON.stringify(res));
    } catch (e) { console.error(e); }

    try {
      this.currentTime = await firstValueFrom(this.ledcontrolService.getTime());
      console.log('Current Time ' + this.currentTime);
    } catch (e) { console.error(e); }

    this.enableSave = true;
    this.cdr.markForCheck();
  }

  async clickedSave() {
    this.enableSave = false;
    this.cdr.markForCheck();
    console.log(JSON.stringify(this.deviceSettings));
    try {
      await firstValueFrom(this.ledcontrolService.applyDeviceSettings(this.deviceSettings!));

      // Poll device for updated settings — some microcontrollers take time to write to flash.
      const maxAttempts = 6;
      const delayMs = 500;
      let lastRes: any = undefined;
      for (let i = 0; i < maxAttempts; i++) {
        await new Promise(r => setTimeout(r, delayMs));
        try {
          lastRes = await firstValueFrom(this.ledcontrolService.getDeviceSettings());
          if (JSON.stringify(lastRes.SunriseSettings) === JSON.stringify(this.deviceSettings!.SunriseSettings)) {
            this.deviceSettings = lastRes;
            this.sunriseSettings = lastRes.SunriseSettings;
            this.snapshotSavedSunrise();
            break;
          }
        } catch (err) {
          console.error(err);
        }
      }

      if (!this.deviceSettings && lastRes) {
        this.deviceSettings = lastRes;
        this.sunriseSettings = lastRes.SunriseSettings;
        this.snapshotSavedSunrise();
      }

      this.ledcontrolService.presentToast('Alarm saved to the device.', 2000);
    } catch (e) {
      console.error(e);
    }

    this.enableSave = true;
    this.cdr.markForCheck();
  }

  // The browser's confirm() blocks the whole webview and looks nothing like
  // the rest of the app -- and the settings screen already used Ionic alerts
  // for the same kind of question.
  private confirmDiscard(): Promise<boolean> {
    return new Promise(async (resolve) => {
      const alert = await this.alertController.create({
        header: 'Discard unsaved changes?',
        message: 'The alarm times you changed have not been sent to the device yet.',
        buttons: [
          { text: 'Keep editing', role: 'cancel', handler: () => resolve(false) },
          { text: 'Discard', role: 'destructive', handler: () => resolve(true) },
        ],
      });
      // Dismissing by backdrop or hardware back runs no handler.
      alert.onDidDismiss().then(() => resolve(false));
      await alert.present();
    });
  }

  private snapshotSavedSunrise() {
    try {
      this.savedSunriseJson = JSON.stringify(this.sunriseSettings || {});
    } catch (e) {
      this.savedSunriseJson = undefined;
    }
  }

  private hasUnsavedChanges(): boolean {
    if (!this.savedSunriseJson) return false;
    try {
      return JSON.stringify(this.sunriseSettings || {}) !== this.savedSunriseJson;
    } catch (e) {
      return false;
    }
  }

}


