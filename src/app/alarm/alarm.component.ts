import {
  ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal,
} from '@angular/core';
import { AlertController } from '@ionic/angular';

import { AlarmStore } from './alarm.store';
import { DeviceStore } from '../core/device.store';
import { LedcontrolService } from '../services/ledcontrol.service';
import { assessClock } from '../adapters/device-status';
import {
  WEEKDAYS, WEEKDAY_LABELS, WEEKEND, WORKDAYS, Weekday, nextAlarm,
} from '../domain/alarm-schedule';
import { formatTimeOfDay, parseTimeOfDay } from '../domain/time-of-day';

/**
 * The alarm screen: the app's main purpose.
 *
 * It answers, at the top and without arithmetic, what will happen tomorrow
 * morning — and whether the device agrees about what time it is.
 */
@Component({
  standalone: false,
  selector: 'app-alarm',
  templateUrl: './alarm.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./alarm.component.scss'],
})
export class AlarmComponent implements OnInit, OnDestroy {
  private readonly store = inject(AlarmStore);
  private readonly deviceStore = inject(DeviceStore);

  /** False on firmware without the sunrise alarm (ESP8266 sensor nodes). */
  readonly hasAlarm = this.deviceStore.hasAlarm;
  private readonly service = inject(LedcontrolService);
  private readonly alertController = inject(AlertController);

  readonly weekdays = WEEKDAYS;
  readonly weekdayLabels = WEEKDAY_LABELS;

  readonly schedule = this.store.schedule;
  readonly status = this.store.status;
  readonly busy = this.store.busy;
  readonly dirty = this.store.dirty;
  readonly canSave = this.store.canSave;
  readonly unreadableDays = this.store.unreadableDays;
  readonly running = this.store.running;

  /** Ticks so "next alarm" stays true without the user reopening the screen. */
  private readonly now = signal(new Date());
  private ticker?: ReturnType<typeof setInterval>;

  readonly next = computed(() => {
    const schedule = this.schedule();
    return schedule == null ? undefined : nextAlarm(schedule, this.now());
  });

  readonly clockWarning = computed(() => assessClock(this.store.clock(), this.now()));

  readonly unreadableDaysText = computed(() =>
    this.unreadableDays().map((weekday) => this.weekdayLabels[weekday]).join(', '));

  /** "in 7 hours" is easier to judge at bedtime than a bare timestamp. */
  readonly nextRelative = computed(() => {
    const next = this.next();
    if (next == null) return '';
    const minutes = Math.round((next.at.getTime() - this.now().getTime()) / 60000);
    if (minutes < 60) return `in ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `in ${hours} h ${minutes % 60} min`;
    return `in ${Math.round(hours / 24)} days`;
  });

  async ngOnInit(): Promise<void> {
    await this.store.load();
    this.ticker = setInterval(() => this.now.set(new Date()), 30_000);
  }

  ngOnDestroy(): void {
    if (this.ticker != null) clearInterval(this.ticker);
  }

  // --- Display helpers ----------------------------------------------------
  dayTime(weekday: Weekday): string {
    const schedule = this.schedule();
    return schedule == null ? '--:--' : formatTimeOfDay(schedule.days[weekday].time);
  }

  isDayActive(weekday: Weekday): boolean {
    return this.schedule()?.days[weekday].active === true;
  }

  weekdayName(weekday: Weekday | undefined): string {
    return weekday == null ? '' : this.weekdayLabels[weekday];
  }

  // 24-hour throughout, matching the time shown on each day row: the alarm
  // times themselves are rendered by formatTimeOfDay(), and one screen showing
  // both "06:10" and "06:10 AM" reads like two different times.
  formatClockTime(date: Date): string {
    return formatTimeOfDay({ hours: date.getHours(), minutes: date.getMinutes() });
  }

  // --- Time picker --------------------------------------------------------
  // One modal serves every row; this is the day it is currently editing.
  private readonly _editingDay = signal<Weekday | undefined>(undefined);
  readonly editingDay = this._editingDay.asReadonly();

  /** ion-datetime wants a full ISO value; only the time part is used. */
  readonly editingDayIso = computed(() => {
    const weekday = this._editingDay();
    const schedule = this.schedule();
    const time = weekday == null
      ? { hours: 8, minutes: 30 }
      : schedule?.days[weekday].time ?? { hours: 8, minutes: 30 };
    return `2026-01-01T${formatTimeOfDay(time)}:00`;
  });

  openTimePicker(weekday: Weekday): void {
    this._editingDay.set(weekday);
  }

  closeTimePicker(): void {
    this._editingDay.set(undefined);
  }

  // --- Editing ------------------------------------------------------------
  onArmedChange(armed: boolean): void {
    this.store.setArmed(armed);
  }

  onDayActiveChange(weekday: Weekday, active: boolean): void {
    this.store.setDayActive(weekday, active);
  }

  onDayTimeChange(weekday: Weekday | undefined, value: unknown): void {
    if (weekday == null) return;
    // ion-datetime emits an ISO string; take the HH:MM out of it.
    const text = Array.isArray(value) ? value[0] : value;
    if (typeof text !== 'string') return;
    const time = parseTimeOfDay(text.slice(11, 16));
    if (time != null) this.store.setDayTime(weekday, time);
  }

  onDurationChange(value: unknown): void {
    const minutes = Number(value);
    if (Number.isFinite(minutes)) this.store.setDurationMinutes(minutes);
  }

  applyWorkdays(): void {
    this.store.applyPreset(WORKDAYS);
  }

  applyWeekend(): void {
    this.store.applyPreset(WEEKEND);
  }

  applyEveryDay(): void {
    this.store.applyPreset(WEEKDAYS);
  }

  /** Copies the first active day's time onto the rest. */
  async applyFirstTimeToAll(): Promise<void> {
    const schedule = this.schedule();
    if (schedule == null) return;
    const source = WEEKDAYS.find((weekday) => schedule.days[weekday].active);
    if (source == null) return;

    const time = schedule.days[source].time;
    this.store.applyTimeToAllActiveDays(time);
    this.service.presentToast(
      `Every active day is now set to ${formatTimeOfDay(time)}.`, 2000);
  }

  // --- Actions ------------------------------------------------------------
  async onSave(): Promise<void> {
    const stored = await this.store.save();
    // Only claim success when the device actually read the value back.
    if (stored) {
      this.service.presentToast('Alarm saved to the device.', 2000);
    } else if (this.store.status() !== 'saving') {
      this.service.presentToast(
        'The device did not confirm the alarm. Pull down to check what it has stored.', 5000);
    }
  }

  async onTest(): Promise<void> {
    if (await this.store.testAlarm(30)) {
      this.service.presentToast(
        'Running a 30-second sunrise. The light switches off when it finishes.', 4000);
    }
  }

  async onRefresh(): Promise<void> {
    if (this.dirty() && !await this.confirmDiscard()) return;
    await this.store.load();
  }

  handleRefresh(event: { target: { complete: () => void } }): void {
    this.onRefresh().finally(() => event.target.complete());
  }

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
      alert.onDidDismiss().then(() => resolve(false));
      await alert.present();
    });
  }
}
