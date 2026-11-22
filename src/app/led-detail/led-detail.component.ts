import {
  Component, OnInit, OnDestroy, ChangeDetectionStrategy, computed, inject, signal,
} from '@angular/core';
import { EMPTY, Subject, firstValueFrom } from 'rxjs';
import { catchError, debounceTime, switchMap, takeUntil } from 'rxjs/operators';
import { Router } from '@angular/router';

import { LedcontrolService } from '../services/ledcontrol.service';
import {
  LEDStatus, LEDStatusJSON, LabeledLedMode, LED_ON, LED_OFF, LED_PULSE,
  LED_CAMPFIRE, LED_COLORS, LED_SUNRISE, LEDMode,
  Level, LIGHT_FIRST, LIGHT_SECOND, LIGHT_THIRD,
} from '../ledstatus';
import { DeviceSettings, Light } from '../settings';
import { LocalstorageService } from '../services/localstorage.service';
import { AlarmStore } from '../alarm/alarm.store';
import { DeviceStore } from '../core/device.store';
import { DeviceLight } from '../adapters/device-status';

type ColorChannel = 'red' | 'green' | 'blue' | 'brightness';

/** The three presets the device's physical buttons cycle through. */
interface ButtonPreset {
  readonly level: Level;
  readonly label: string;
  readonly key: 'LightLow' | 'LightMedium' | 'LightHigh';
}

/**
 * How long to keep re-reading the light after a simulated button press.
 *
 * The firmware applies a queued press on its next loop pass. Firmware from
 * 2026-09-09 does that within milliseconds; before it, the press waited for the
 * device's slow tick -- half a second, or ten while sensor discovery backs off.
 * The schedule covers both without hammering the device.
 */
const PRESS_READBACK_DELAYS_MS = [150, 350, 600, 1000, 1500, 2000, 3000, 4000];

/**
 * The light screen.
 *
 * Scoped by what this app is for: an alarm clock plus a configuration tool.
 * Day to day the light is driven by the alarm and by the physical buttons, so
 * this screen exists to confirm the lamp works and to tune the three colours
 * those buttons cycle through -- not to be a remote.
 */
@Component({
  standalone: false,
  selector: 'app-led-detail',
  templateUrl: './led-detail.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./led-detail.component.scss'],
})
export class LedDetailComponent implements OnInit, OnDestroy {
  private readonly ledcontrolService = inject(LedcontrolService);
  private readonly localStorage = inject(LocalstorageService);
  private readonly alarmStore = inject(AlarmStore);
  private readonly deviceStore = inject(DeviceStore);
  private readonly router = inject(Router);

  /**
   * Which of the device's writers last drove the strip.
   *
   * The screen used to infer "the alarm controls the light" from whether the
   * alarm was armed, which said nothing about a sensor holding the strip in
   * pulse mode or an MQTT write -- both of which look, from here, like the
   * slider jumping back on its own.
   */
  readonly lightOwner = signal<DeviceLight['owner']>('manual');

  private readonly destroy$ = new Subject<void>();
  private readonly save$ = new Subject<void>();

  /** Identifies the most recent press, so an older read-back can stand down. */
  private pressCount = 0;

  // Reactive state. Signal writes schedule change detection on their own, so a
  // device reply that lands outside Angular's zone (CapacitorHttp) refreshes the
  // view without any NgZone.run()/detectChanges() plumbing.
  //
  // `message` carries the device's own reply ("Success", or a refusal). It is
  // deliberately not used for connection state -- app-device-status owns that.
  readonly ledStatus = signal<LEDStatus>({
    red: 0, green: 0, blue: 0, brightness: 35, mode: LED_OFF, message: '',
  });
  readonly deviceSettings = signal<DeviceSettings | undefined>(undefined);

  readonly ledModes: readonly LabeledLedMode[] =
    [LED_ON, LED_OFF, LED_CAMPFIRE, LED_COLORS, LED_SUNRISE, LED_PULSE];

  /** Human names, so the picker stops showing "1 off". */
  readonly modeLabels: Readonly<Record<number, string>> = {
    [LEDMode.on]: 'On, one colour',
    [LEDMode.off]: 'Off',
    [LEDMode.campfire]: 'Campfire flicker',
    [LEDMode.colorful]: 'Colour cycle',
    [LEDMode.sunrise]: 'Sunrise',
    [LEDMode.pulse]: 'Slow pulse',
  };

  readonly presets: readonly ButtonPreset[] = [
    { level: Level.First, label: 'Low', key: 'LightLow' },
    { level: Level.Second, label: 'Medium', key: 'LightMedium' },
    { level: Level.Third, label: 'High', key: 'LightHigh' },
  ];

  readonly isOn = computed(() => this.ledStatus().mode.id !== LEDMode.off);

  readonly swatch = computed(() => {
    const status = this.ledStatus();
    return `rgb(${status.red}, ${status.green}, ${status.blue})`;
  });

  readonly modeLabel = computed(() =>
    this.modeLabels[this.ledStatus().mode.id] ?? this.ledStatus().mode.label);

  readonly alarmArmed = computed(() =>
    this.deviceSettings()?.SunriseSettings?.IsActivated === true);

  readonly hasLeds = computed(() => (this.deviceSettings()?.NumberOfLEDs ?? 0) > 0);

  /** False on firmware without light control (ESP8266 sensor nodes). */
  readonly hasLamp = this.deviceStore.hasLamp;
  /** The armed-alarm note only makes sense where there is an alarm. */
  readonly hasAlarm = this.deviceStore.hasAlarm;

  /** Button 2 can be wired to fetch a URL instead of changing the light. */
  readonly button2Target = computed(() => this.deviceSettings()?.Button2GetURL ?? '');

  async ngOnInit(): Promise<void> {
    await this.localStorage.ready;

    // Coalesce rapid edits into one write; a newer save cancels an in-flight one.
    // A failed save must not error the outer pipe (that would kill all future
    // saves), so it is caught per-request and dropped.
    this.save$.pipe(
      takeUntil(this.destroy$),
      debounceTime(300),
      switchMap(() => this.ledcontrolService.setLight(this.getJson()).pipe(
        catchError((err) => {
          console.error('Save failed: ' + err);
          return EMPTY;
        }),
      )),
    ).subscribe({
      next: (res) => console.log('Saved LED status: ' + JSON.stringify(res)),
    });

    await this.onRefresh();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  // Passed to <ion-range [pinFormatter]> -- arrows keep `this` unbound-safe.
  readonly pinFormatter = (value: number): string => `${value}%`;
  readonly colorPin = (value: number): string => `${value}`;

  // --- Sliders --------------------------------------------------------------
  onColorInput(channel: ColorChannel, ev: Event): void {
    const value = Number((ev as CustomEvent).detail?.value ?? 0);
    this.ledStatus.update((s) => ({ ...s, [channel]: value }));
  }

  onSliderEnd(): void {
    this.onSave();
  }

  /** One step up or down; hitting an exact value by dragging is fiddly. */
  nudge(channel: ColorChannel, delta: number): void {
    const max = channel === 'brightness' ? 100 : 255;
    this.ledStatus.update((s) => ({
      ...s, [channel]: Math.min(max, Math.max(0, s[channel] + delta)),
    }));
    this.onSave();
  }

  // --- Mode -----------------------------------------------------------------
  onSelectChange(value: LabeledLedMode): void {
    this.ledStatus.update((s) => ({ ...s, mode: value }));
    this.onSave();
  }

  compareFn(e1: LabeledLedMode, e2: LabeledLedMode): boolean {
    return e1 && e2 ? e1.id === e2.id : e1 === e2;
  }

  // --- Physical button presets ---------------------------------------------
  presetColor(preset: ButtonPreset): string {
    const light = this.deviceSettings()?.[preset.key];
    return light == null ? 'transparent' : `rgb(${light.Red}, ${light.Green}, ${light.Blue})`;
  }

  presetIsSet(preset: ButtonPreset): boolean {
    return this.deviceSettings()?.[preset.key] != null;
  }

  /**
   * Loads a preset's colour so it can be seen on the strip before editing. At
   * full brightness, as the physical button plays it: the stored colour
   * already holds the brightness.
   */
  previewPreset(preset: ButtonPreset): void {
    const light = this.deviceSettings()?.[preset.key];
    if (light == null) return;
    this.ledStatus.update((s) => ({
      ...s, red: light.Red, green: light.Green, blue: light.Blue, brightness: 100,
    }));
    this.onSave();
  }

  /** Stores the colour currently on screen into one preset slot. */
  async savePreset(preset: ButtonPreset): Promise<void> {
    const next = this.writeLevelColors(preset.level);
    if (next == null) return;
    try {
      // One key, not the whole document: the device merges what it is sent.
      await firstValueFrom(this.ledcontrolService.applyDeviceSettings(
        { [preset.key]: next[preset.key] }));
      this.ledcontrolService.presentToast(
        `Button preset "${preset.label}" now uses this colour.`, 2500);
    } catch (err) {
      console.error('Failed to save preset: ' + err);
    }
  }

  // --- Buttons --------------------------------------------------------------
  onSave(): void {
    this.save$.next();
  }

  onPower(): void {
    this.ledStatus.update((s) => ({ ...s, mode: s.mode.id !== LEDMode.off ? LED_OFF : LED_ON }));
    this.onSave();
  }

  onButton1(): Promise<void> {
    return this.pressButton('1');
  }

  onButton2(): Promise<void> {
    return this.pressButton('2');
  }

  private async pressButton(nr: string): Promise<void> {
    const press = ++this.pressCount;
    try {
      await firstValueFrom(this.ledcontrolService.pressButton(nr));
    } catch (err) {
      console.error('Button ' + nr + ' failed: ' + err);
      return;
    }
    await this.readBackAfterPress(press);
  }

  /**
   * Reads the light back until it reflects the press.
   *
   * `/api/buttonN` only sets a flag; the firmware acts on it in its loop, so a
   * read taken straight after the 200 answers with the state from *before* the
   * press -- which left the swatch, the sliders and the mode a press behind,
   * and further behind with every tap. Reading once after a fixed pause is no
   * better: how long that loop takes depends on what else the device is doing.
   *
   * So: read repeatedly, stop as soon as something differs, and keep whatever
   * came back last if nothing does (two presets holding the same colour look
   * identical over the wire, and a press can legitimately change nothing).
   */
  private async readBackAfterPress(press: number): Promise<void> {
    const before = this.lightFingerprint();

    for (const delay of PRESS_READBACK_DELAYS_MS) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      // A newer press owns the screen; its own read-back is authoritative.
      if (press !== this.pressCount) return;

      try {
        const status = await firstValueFrom(this.ledcontrolService.getStatus());
        this.applyDeviceLight(status.light);
        this.lightOwner.set(status.light.owner);
      } catch {
        // The service has already said so; polling a device that is not
        // answering would only repeat it.
        return;
      }
      if (this.lightFingerprint() !== before) return;
    }
  }

  /** Everything about the light this screen shows, for spotting a change. */
  private lightFingerprint(): string {
    const s = this.ledStatus();
    return `${s.mode.id}:${s.red},${s.green},${s.blue}:${s.brightness}`;
  }

  // --- Alarm ----------------------------------------------------------------
  openAlarm(): void {
    this.router.navigate(['/tabs/tab2']);
  }

  /**
   * Turns the alarm off from here, so the warning is not a dead end.
   *
   * The alarm store owns the schedule, so this goes through it rather than
   * writing the config document from two places.
   */
  async disarmAlarm(): Promise<void> {
    if (this.alarmStore.schedule() == null) {
      await this.alarmStore.load();
    }
    this.alarmStore.setArmed(false);
    if (await this.alarmStore.save()) {
      this.ledcontrolService.presentToast('Sunrise alarm turned off.', 2500);
      await this.onRefresh();
    } else {
      this.ledcontrolService.presentToast(
        'The device did not confirm that the alarm is off.', 4000);
    }
  }

  // --- Refresh --------------------------------------------------------------
  handleRefresh(event: { target: { complete: () => void } }): void {
    this.onRefresh().finally(() => event.target.complete());
  }

  async onRefresh(): Promise<void> {
    try {
      // One read for the light, one for the presets. There is no separate
      // /api/led read any more -- status carries the same values plus who is
      // driving the strip.
      const status = await firstValueFrom(this.ledcontrolService.getStatus());
      this.applyDeviceLight(status.light);
      this.lightOwner.set(status.light.owner);
      const res = await firstValueFrom(this.ledcontrolService.getDeviceSettings());
      if (res != null) this.deviceSettings.set(res);
    } catch (err) {
      // Don't overwrite the status here. The connection row already reports an
      // unreachable device, so writing "No connection" into the device's own
      // message line said it twice -- and zeroing the channels threw away the
      // last known colour, which is the more useful thing to keep on screen.
      console.error('Refresh failed: ' + err);
    }
  }

  // --- Helpers --------------------------------------------------------------
  private levelKey(id: Level): 'LightLow' | 'LightMedium' | 'LightHigh' {
    return id === Level.First ? 'LightLow' : id === Level.Second ? 'LightMedium' : 'LightHigh';
  }

  private readLevelColors(id: Level): Light | undefined {
    const ds = this.deviceSettings();
    if (ds == null) return undefined;
    const lvl = ds[this.levelKey(id)];
    return { Red: lvl.Red, Green: lvl.Green, Blue: lvl.Blue };
  }

  // Copies the colour lit now into the given level and returns the updated
  // settings (or undefined if none are loaded yet). The physical button plays
  // a preset at full brightness, so the brightness goes into the colour --
  // truncated like the firmware does -- or a preset stored at 50% would come
  // back twice as bright.
  private writeLevelColors(id: Level): DeviceSettings | undefined {
    const ds = this.deviceSettings();
    if (ds == null) return undefined;
    const s = this.ledStatus();
    const scale = s.brightness / 100;
    const lit = (channel: number): number => Math.floor(channel * scale);
    const light: Light = { Red: lit(s.red), Green: lit(s.green), Blue: lit(s.blue) };
    const next: DeviceSettings = {
      ...ds,
      LightLow: id === Level.First ? light : ds.LightLow,
      LightMedium: id === Level.Second ? light : ds.LightMedium,
      LightHigh: id === Level.Third ? light : ds.LightHigh,
    };
    this.deviceSettings.set(next);
    return next;
  }

  /** Adopts the light block from /api/status. */
  applyDeviceLight(light: DeviceLight): void {
    this.applyLEDStatus({
      Red: light.red,
      Green: light.green,
      Blue: light.blue,
      Brightness: light.brightness,
      Mode: light.mode,
      Message: '',
    });
  }

  applyLEDStatus(json: LEDStatusJSON): void {
    this.ledStatus.set({
      red: json.Red,
      green: json.Green,
      blue: json.Blue,
      brightness: json.Brightness,
      message: json.Message,
      mode: this.toLabeledMode(json.Mode),
    });
  }

  private toLabeledMode(mode: number): LabeledLedMode {
    switch (mode) {
      case LEDMode.on: return LED_ON;
      case LEDMode.off: return LED_OFF;
      case LEDMode.campfire: return LED_CAMPFIRE;
      case LEDMode.colorful: return LED_COLORS;
      case LEDMode.pulse: return LED_PULSE;
      case LEDMode.sunrise: return LED_SUNRISE;
      default: return LED_OFF;
    }
  }

  getJson(): LEDStatusJSON {
    const s = this.ledStatus();
    return {
      Red: s.red,
      Green: s.green,
      Blue: s.blue,
      Brightness: s.brightness,
      Mode: s.mode.id,
      Message: s.message,
    };
  }

  /** Kept for the level-selection specs, which cover the preset write path. */
  onSelectLevel(level: { id: Level }): void {
    const rgb = this.readLevelColors(level.id);
    if (rgb == null) return;
    this.ledStatus.update((s) => ({ ...s, red: rgb.Red, green: rgb.Green, blue: rgb.Blue }));
    this.onSave();
  }

  compareLevelFn(e1: { id: Level }, e2: { id: Level }): boolean {
    return e1 && e2 ? e1.id === e2.id : e1 === e2;
  }

  readonly lightLevels = [LIGHT_FIRST, LIGHT_SECOND, LIGHT_THIRD];
}
