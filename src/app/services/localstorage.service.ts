import { Injectable } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { Settings, Device } from '../settings';
import { LedcontrolService } from './ledcontrol.service'


@Injectable({
  providedIn: 'root'
})
export class LocalstorageService {

  settingKey = "settings-new"
  settings: Settings = {
    CurrentDevice: { Name: "Default", Address: "192.168.4.1" },
    KnownDevices: [{ Name: "Default", Address: "192.168.4.1" }]
  };

  /**
   * Resolves once the stored device has been loaded and handed to the control
   * service.
   *
   * Selecting the current device used to be every component's own job, done in
   * its `ngOnInit`. Any screen that forgot -- or any screen reached first --
   * would then issue requests against `http://undefined/`. Doing it once here,
   * and letting callers await it, means a screen cannot load before the app
   * knows which device it is talking to.
   */
  readonly ready: Promise<Settings>;

  constructor(
    private ledControlService: LedcontrolService,
  ) {
    console.log("Storage Service");
    this.ready = this.readSettings().then(settings => {
      this.ledControlService.setDevice(settings.CurrentDevice);
      return settings;
    });
  }

  async readSettings() {
    console.log("read settings");
    console.log(JSON.stringify(this.settings));
    const { value } = await Preferences.get({ key: this.settingKey })
    if (value != null) {
      const settingsStr = value.toString();
      this.settings = JSON.parse(settingsStr);
      console.log("Replace settings" + settingsStr);
    }

    //console.log(JSON.stringify(this.settings));
    if (this.settings.KnownDevices == null) {
      this.settings.KnownDevices = [{ Name: "Default", Address: "192.168.4.1" }];
    }
    console.log("get settings" + JSON.stringify(this.settings.CurrentDevice));

    return this.settings;
    //console.log(JSON.stringify(this.settings));

  }

  /**
   * Stores the settings. Does not change which device the app is talking to.
   *
   * It used to re-select `CurrentDevice` on every write, which made the stored
   * primary reassert itself as a side effect of saving anything: opening
   * another device and then returning to the Devices tab was enough, because
   * the sweep persists what it learned, and the app would silently switch back
   * mid-session. `CurrentDevice` is the device the app *starts* on. Switching
   * is a deliberate act, so it is done at the two places a user performs one.
   */
  async writeSettings(settings: Settings) {
    console.log("write settings:" + JSON.stringify(settings));
    await Preferences.set({ key: this.settingKey, value: JSON.stringify(settings) })
    this.settings = settings;
  }

  getSettings() {
    return this.settings;
  }

  /**
   * Remembers a device's API token, everywhere that device is stored.
   *
   * The device redacts its token in GET responses, so the app is the only
   * place it lives. Keyed by address: two devices can share a name, never an
   * address. This used to sit in the settings screen, but the token is now
   * needed to read anything at all -- including from the status row, which
   * appears on every screen -- so it cannot live behind the settings form.
   */
  async setApiToken(address: string, apiToken: string): Promise<void> {
    if (!address || !apiToken) return;
    const settings = this.getSettings();
    for (const device of settings.KnownDevices) {
      if (device.Address === address) device.ApiToken = apiToken;
    }
    if (settings.CurrentDevice.Address === address) {
      settings.CurrentDevice.ApiToken = apiToken;
    }
    if (this.ledControlService.currentDevice?.Address === address) {
      this.ledControlService.currentDevice.ApiToken = apiToken;
    }
    await this.writeSettings(settings);
  }

}
