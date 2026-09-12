import {
  ChangeDetectionStrategy, Component, EventEmitter, Output, computed, inject, signal,
} from '@angular/core';

import { DeviceStore } from '../device.store';
import { LocalstorageService } from '../../services/localstorage.service';
import { sensorsAreStale } from '../../adapters/device-status';

/**
 * The one row that answers "am I talking to the device?".
 *
 * Presentational: it reads {@link DeviceStore} and emits a retry request. It
 * does not fetch anything itself, because each screen refreshes differently.
 */
@Component({
  standalone: false,
  selector: 'app-device-status',
  templateUrl: './device-status.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./device-status.component.scss'],
})
export class DeviceStatusComponent {
  private readonly store = inject(DeviceStore);
  private readonly storage = inject(LocalstorageService);

  @Output() readonly retry = new EventEmitter<void>();

  /** What the user is typing into the inline unlock field. */
  readonly tokenDraft = signal('');

  readonly name = this.store.deviceName;
  readonly address = this.store.deviceAddress;
  readonly connection = this.store.connection;
  readonly lastSeen = this.store.lastSeen;
  readonly error = this.store.lastError;

  readonly label = computed(() => {
    switch (this.connection()) {
      case 'online': return 'Connected';
      case 'connecting': return 'Connecting…';
      case 'unauthorized': return 'Token required';
      case 'incompatible': return 'Firmware too old';
      case 'unreachable': return 'Not answering';
      default: return 'Not connected yet';
    }
  });

  readonly color = computed(() => {
    switch (this.connection()) {
      case 'online': return 'success';
      case 'connecting': return 'medium';
      case 'unauthorized': return 'warning';
      case 'incompatible': return 'warning';
      case 'unreachable': return 'danger';
      default: return 'medium';
    }
  });

  readonly icon = computed(() => {
    switch (this.connection()) {
      case 'online': return 'ellipse';
      case 'connecting': return 'ellipse-outline';
      case 'unauthorized': return 'lock-closed-outline';
      case 'incompatible': return 'hardware-chip-outline';
      default: return 'alert-circle-outline';
    }
  });

  /** Only worth showing once it is old enough to explain a stale reading. */
  readonly lastSeenText = computed(() => {
    const seen = this.lastSeen();
    if (seen == null) return '';
    return seen.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  });

  /** The remedy, when there is one — the sentence itself is already in the toast. */
  readonly hint = computed(() => {
    const error = this.error();
    const connection = this.connection();
    // Not while a check is in flight: the remedy for the last failure is not
    // something to be reading under the word "Connecting…".
    if (error == null || connection === 'online' || connection === 'connecting') return '';
    return error.action ?? '';
  });

  readonly canRetry = computed(() => this.connection() !== 'connecting');

  /**
   * The token field appears here, on the row that is on every screen, rather
   * than inside the settings form. Authorization is all-or-nothing per device
   * now: without the token nothing can even be read, so a user who has not
   * entered one cannot reach the screen that used to ask for it.
   */
  readonly needsToken = computed(() => this.connection() === 'unauthorized');

  readonly sensors = computed(() => this.store.status()?.sensors.values ?? []);

  readonly sensorsStale = computed(() => {
    const status = this.store.status();
    return status != null
      && sensorsAreStale(status.sensors, this.store.measureIntervalSeconds());
  });

  async unlock(): Promise<void> {
    const token = this.tokenDraft().trim();
    const address = this.store.deviceAddress();
    if (!token || !address) return;
    await this.storage.setApiToken(address, token);
    this.tokenDraft.set('');
    this.retry.emit();
  }
}
