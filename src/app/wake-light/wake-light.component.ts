import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { ToastController } from '@ionic/angular';

import { WakeColour, WakeLightStore } from './wake-light.store';
import { DeviceStore } from '../core/device.store';
import { Light, WakeState } from '../settings';
import { WAKE_STATES, duplicateTimes } from '../domain/wake-light';

const STATUS_TEXT: Record<string, string> = {
  'disabled': 'Off. Set how many LEDs it uses to switch it on.',
  'no-clock': 'The device clock is not set, so it shows red.',
  'off': 'Dark right now.',
  'red': 'Red right now: stay in bed.',
  'orange': 'Orange right now: play quietly in the room.',
  'green': 'Green right now: time to get up.',
};

/**
 * The OK-to-wake light: the last LEDs of the strip tell a child whether it may
 * get up, by a daily schedule.
 */
@Component({
  standalone: false,
  selector: 'app-wake-light',
  templateUrl: './wake-light.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./wake-light.component.scss'],
})
export class WakeLightComponent implements OnInit {
  private readonly store = inject(WakeLightStore);
  private readonly deviceStore = inject(DeviceStore);
  private readonly toastController = inject(ToastController);

  readonly hasLamp = this.deviceStore.hasLamp;
  readonly settings = this.store.settings;
  readonly status = this.store.status;
  readonly busy = this.store.busy;
  readonly dirty = this.store.dirty;
  readonly canSave = this.store.canSave;
  readonly canAdd = this.store.canAdd;
  readonly stripLeds = this.store.stripLeds;

  readonly states = WAKE_STATES;
  readonly colours: readonly { key: WakeColour; label: string }[] = [
    { key: 'Red', label: 'Red: stay in bed' },
    { key: 'Orange', label: 'Orange: play in the room' },
    { key: 'Green', label: 'Green: may get up' },
  ];
  readonly channels: readonly (keyof Light)[] = ['Red', 'Green', 'Blue'];

  readonly liveText = computed(() => {
    const live = this.store.live();
    if (live == null) return '';
    const text = STATUS_TEXT[live.state] ?? live.state;
    return live.fading ? `${text} Fading to the next colour.` : text;
  });

  readonly duplicates = computed(() => duplicateTimes(this.settings()?.Schedule ?? []));

  ngOnInit(): void {
    void this.store.load();
  }

  onRefresh(): void {
    void this.store.load();
  }

  /** The colour's hue at full brightness: the real values are too dim to see on a phone. */
  swatch(light: Light): string {
    const max = Math.max(light.Red, light.Green, light.Blue);
    if (max <= 0) return 'rgb(0, 0, 0)';
    const scale = (value: number) => Math.round((value / max) * 255);
    return `rgb(${scale(light.Red)}, ${scale(light.Green)}, ${scale(light.Blue)})`;
  }

  onLedsChange(value: string | number | null | undefined): void {
    this.store.setLeds(Number(value));
  }

  onTimeChange(index: number, value: string | number | null | undefined): void {
    if (typeof value === 'string' && value.length > 0) this.store.setTime(index, value.slice(0, 5));
  }

  onStateChange(index: number, value: WakeState): void {
    this.store.setState(index, value);
  }

  onFadeChange(index: number, value: string | number | null | undefined): void {
    this.store.setFade(index, Number(value));
  }

  onChannelChange(colour: WakeColour, channel: keyof Light, value: string | number | null | undefined): void {
    this.store.setChannel(colour, channel, Number(value));
  }

  add(): void {
    this.store.add();
  }

  remove(index: number): void {
    this.store.remove(index);
  }

  revert(): void {
    this.store.revert();
  }

  async onSave(): Promise<void> {
    const saved = await this.store.save();
    const toast = await this.toastController.create({
      message: saved ? 'Wake light saved' : 'The device did not take the wake light settings.',
      duration: 2000,
      position: 'top',
      color: saved ? 'success' : 'danger',
    });
    await toast.present();
  }
}
