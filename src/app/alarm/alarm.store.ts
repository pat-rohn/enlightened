import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { LedcontrolService } from '../services/ledcontrol.service';
import { LocalstorageService } from '../services/localstorage.service';
import { DeviceSettings } from '../settings';
import { DeviceClock } from '../adapters/device-status';
import { toAlarmSchedule, toSunriseSettings } from '../adapters/alarm-codec';
import {
  AlarmSchedule, Weekday, applyTimeToActiveDays, setActiveDays,
} from '../domain/alarm-schedule';
import { TimeOfDay } from '../domain/time-of-day';

export type AlarmStoreStatus = 'idle' | 'loading' | 'saving' | 'ready' | 'failed';

/**
 * Owns the alarm schedule: loading it, editing it, and getting it onto the
 * device.
 *
 * The screen used to do all of this itself, including a hand-rolled
 * string-comparison dirty check and a blind six-attempt poll after saving.
 */
@Injectable({ providedIn: 'root' })
export class AlarmStore {
  private readonly service = inject(LedcontrolService);
  private readonly storage = inject(LocalstorageService);

  private readonly _schedule = signal<AlarmSchedule | undefined>(undefined);
  private readonly _saved = signal<AlarmSchedule | undefined>(undefined);
  private readonly _status = signal<AlarmStoreStatus>('idle');
  private readonly _clock = signal<DeviceClock | undefined>(undefined);
  private readonly _unreadableDays = signal<readonly Weekday[]>([]);
  private readonly _running = signal(false);

  /** The whole config document, so a save cannot drop fields we do not model. */
  private deviceSettings?: DeviceSettings;

  readonly schedule = this._schedule.asReadonly();
  readonly status = this._status.asReadonly();
  readonly clock = this._clock.asReadonly();
  /** Days whose stored time the device sent in a form we could not read. */
  readonly unreadableDays = this._unreadableDays.asReadonly();
  /** Whether a sunrise is playing right now, scheduled or a test. */
  readonly running = this._running.asReadonly();

  readonly busy = computed(() => {
    const status = this._status();
    return status === 'loading' || status === 'saving';
  });

  readonly dirty = computed(() => {
    const current = this._schedule();
    const saved = this._saved();
    if (current == null || saved == null) return false;
    return JSON.stringify(current) !== JSON.stringify(saved);
  });

  readonly canSave = computed(() => this.dirty() && !this.busy());

  async load(): Promise<void> {
    this._status.set('loading');
    // Without this the first request goes to http://undefined/ whenever this
    // screen is the one the app opens on.
    await this.storage.ready;
    try {
      // Status first: it is one cheap call and carries the clock, which is the
      // thing most likely to explain an alarm that did not fire. Absent on old
      // firmware, in which case the clock warning is simply not shown.
      const status = await firstValueFrom(this.service.getStatus());
      this._clock.set(status?.clock);
      this._running.set(status?.alarm.running === true);
    } catch {
      this._clock.set(undefined);
    }

    try {
      const settings = await firstValueFrom(this.service.getDeviceSettings());
      this.adopt(settings);
      this._status.set('ready');
    } catch {
      this._status.set('failed');
    }
  }

  /** Replaces both the working copy and the saved baseline. */
  private adopt(settings: DeviceSettings): void {
    this.deviceSettings = settings;
    const decoded = toAlarmSchedule(settings?.SunriseSettings);
    this._schedule.set(decoded.schedule);
    this._saved.set(decoded.schedule);
    this._unreadableDays.set(decoded.unreadableDays);
  }

  /**
   * Writes the schedule and reports whether the device stored it.
   *
   * Returns false when the device refused or never confirmed — the caller must
   * not claim success on the strength of the request having been sent.
   */
  async save(): Promise<boolean> {
    const schedule = this._schedule();
    if (schedule == null || this.deviceSettings == null) return false;

    this._status.set('saving');
    const outgoing: DeviceSettings = {
      ...this.deviceSettings,
      SunriseSettings: toSunriseSettings(schedule, this.deviceSettings.SunriseSettings),
    };

    try {
      await firstValueFrom(this.service.applyDeviceSettings(outgoing));
    } catch {
      this._status.set('ready');
      return false;
    }

    // Microcontrollers take a moment to write flash, so the value is read back
    // rather than assumed. One read, then a couple of retries — not the old
    // six-attempt poll that gave up silently when the comparison never matched.
    for (let attempt = 0; attempt < 3; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        const settings = await firstValueFrom(this.service.getDeviceSettings());
        const stored = toAlarmSchedule(settings?.SunriseSettings).schedule;
        if (JSON.stringify(stored) === JSON.stringify(schedule)) {
          this.adopt(settings);
          this._status.set('ready');
          return true;
        }
      } catch {
        // Keep trying: the device may still be busy writing.
      }
    }

    this._status.set('ready');
    return false;
  }

  async testAlarm(seconds = 30): Promise<boolean> {
    try {
      await firstValueFrom(this.service.testAlarm(seconds));
      this._running.set(true);
      return true;
    } catch {
      return false;
    }
  }

  // --- Editing ------------------------------------------------------------
  // All of these replace the working copy, leaving the saved baseline alone so
  // `dirty` stays meaningful.

  private update(change: (schedule: AlarmSchedule) => AlarmSchedule): void {
    const current = this._schedule();
    if (current == null) return;
    this._schedule.set(change(current));
  }

  setArmed(armed: boolean): void {
    this.update((schedule) => ({ ...schedule, armed }));
  }

  setDurationMinutes(durationMinutes: number): void {
    // The firmware refuses nothing here, so the app has to: a zero-length
    // sunrise never lights up, and a negative one is meaningless.
    const clamped = Math.min(120, Math.max(1, Math.round(durationMinutes)));
    this.update((schedule) => ({ ...schedule, durationMinutes: clamped }));
  }

  setDayActive(weekday: Weekday, active: boolean): void {
    this.update((schedule) => ({
      ...schedule,
      days: { ...schedule.days, [weekday]: { ...schedule.days[weekday], active } },
    }));
  }

  setDayTime(weekday: Weekday, time: TimeOfDay): void {
    this.update((schedule) => ({
      ...schedule,
      days: { ...schedule.days, [weekday]: { ...schedule.days[weekday], time } },
    }));
  }

  applyPreset(days: readonly Weekday[]): void {
    this.update((schedule) => setActiveDays(schedule, days));
  }

  applyTimeToAllActiveDays(time: TimeOfDay): void {
    this.update((schedule) => applyTimeToActiveDays(schedule, time));
  }

  /** Throws away local edits, going back to what the device last confirmed. */
  revert(): void {
    const saved = this._saved();
    if (saved != null) this._schedule.set(saved);
  }
}
