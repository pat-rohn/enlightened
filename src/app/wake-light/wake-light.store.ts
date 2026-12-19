import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { LedcontrolService } from '../services/ledcontrol.service';
import { LocalstorageService } from '../services/localstorage.service';
import { DeviceSettings, Light, WakeLightSettings, WakeState } from '../settings';
import { DeviceWakeLight } from '../adapters/device-status';
import {
  WAKE_SWITCHES_MAX, canWrite, clampChannel, clampFade, freeTime, sortSchedule,
} from '../domain/wake-light';

export type WakeLightStoreStatus = 'idle' | 'loading' | 'saving' | 'ready' | 'failed';
export type WakeColour = 'Red' | 'Orange' | 'Green';

/**
 * Owns the wake light's settings: loading, editing and writing them. Like the
 * alarm, the write carries only `WakeLight` and the answer is the stored
 * document.
 */
@Injectable({ providedIn: 'root' })
export class WakeLightStore {
  private readonly service = inject(LedcontrolService);
  private readonly storage = inject(LocalstorageService);

  private readonly _settings = signal<WakeLightSettings | undefined>(undefined);
  private readonly _saved = signal<WakeLightSettings | undefined>(undefined);
  private readonly _status = signal<WakeLightStoreStatus>('idle');
  private readonly _live = signal<DeviceWakeLight | undefined>(undefined);
  private readonly _stripLeds = signal(0);

  readonly settings = this._settings.asReadonly();
  readonly status = this._status.asReadonly();
  /** What the device shows now; undefined on firmware without the wake light. */
  readonly live = this._live.asReadonly();
  /** LEDs on the strip, the most the wake light can take. */
  readonly stripLeds = this._stripLeds.asReadonly();

  readonly busy = computed(() => this._status() === 'loading' || this._status() === 'saving');
  readonly dirty = computed(() => {
    const current = this._settings();
    const saved = this._saved();
    return current != null && saved != null && JSON.stringify(current) !== JSON.stringify(saved);
  });
  readonly valid = computed(() => {
    const current = this._settings();
    return current != null && canWrite(current);
  });
  readonly canSave = computed(() => this.dirty() && this.valid() && !this.busy());
  readonly canAdd = computed(() => (this._settings()?.Schedule.length ?? 0) < WAKE_SWITCHES_MAX);

  async load(): Promise<void> {
    this._status.set('loading');
    await this.storage.ready;
    try {
      const status = await firstValueFrom(this.service.getStatus());
      this._live.set(status.wakeLight);
    } catch {
      this._live.set(undefined);
    }
    try {
      this.adopt(await firstValueFrom(this.service.getDeviceSettings()));
      this._status.set('ready');
    } catch {
      this._status.set('failed');
    }
  }

  private adopt(settings: DeviceSettings): void {
    this._stripLeds.set(Math.max(0, settings?.NumberOfLEDs ?? 0));
    const wake = settings?.WakeLight;
    if (wake == null) {
      // Firmware without the wake light.
      this._settings.set(undefined);
      this._saved.set(undefined);
      return;
    }
    const normalised: WakeLightSettings = {
      ...wake,
      Schedule: sortSchedule(wake.Schedule ?? []).map((entry) => ({
        At: entry.At, State: entry.State, FadeMinutes: entry.FadeMinutes ?? 0,
      })),
    };
    this._settings.set(normalised);
    this._saved.set(structuredClone(normalised));
  }

  async save(): Promise<boolean> {
    const settings = this._settings();
    if (settings == null || !canWrite(settings)) return false;
    this._status.set('saving');
    try {
      this.adopt(await firstValueFrom(this.service.applyDeviceSettings({ WakeLight: settings })));
      this._status.set('ready');
      // The state the device now shows, a moment after it applied the change.
      setTimeout(() => void this.refreshLive(), 1500);
      return true;
    } catch {
      this._status.set('ready');
      return false;
    }
  }

  async refreshLive(): Promise<void> {
    try {
      const status = await firstValueFrom(this.service.getStatus());
      this._live.set(status.wakeLight);
    } catch {
      // Keeps the last known state; the device status banner reports the failure.
    }
  }

  revert(): void {
    const saved = this._saved();
    if (saved != null) this._settings.set(structuredClone(saved));
  }

  // --- Editing ------------------------------------------------------------

  private update(change: (settings: WakeLightSettings) => WakeLightSettings): void {
    const current = this._settings();
    if (current != null) this._settings.set(change(current));
  }

  setLeds(leds: number): void {
    const max = this._stripLeds();
    const clamped = Math.min(max, Math.max(0, Math.round(Number(leds) || 0)));
    this.update((settings) => ({ ...settings, Leds: clamped }));
  }

  setTime(index: number, at: string): void {
    this.update((settings) => ({
      ...settings,
      Schedule: sortSchedule(settings.Schedule.map((entry, i) => (i === index ? { ...entry, At: at } : entry))),
    }));
  }

  setState(index: number, state: WakeState): void {
    this.update((settings) => ({
      ...settings,
      Schedule: settings.Schedule.map((entry, i) => (i === index ? { ...entry, State: state } : entry)),
    }));
  }

  setFade(index: number, minutes: number): void {
    this.update((settings) => ({
      ...settings,
      Schedule: settings.Schedule.map((entry, i) =>
        (i === index ? { ...entry, FadeMinutes: clampFade(minutes) } : entry)),
    }));
  }

  add(): void {
    if (!this.canAdd()) return;
    this.update((settings) => ({
      ...settings,
      Schedule: sortSchedule([...settings.Schedule,
        { At: freeTime(settings.Schedule), State: 'orange', FadeMinutes: 0 }]),
    }));
  }

  remove(index: number): void {
    this.update((settings) => ({
      ...settings,
      Schedule: settings.Schedule.filter((_, i) => i !== index),
    }));
  }

  setChannel(colour: WakeColour, channel: keyof Light, value: number): void {
    this.update((settings) => ({
      ...settings,
      [colour]: { ...settings[colour], [channel]: clampChannel(value) },
    }));
  }
}
