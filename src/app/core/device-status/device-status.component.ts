import { ChangeDetectionStrategy, Component, EventEmitter, Output, computed, inject } from '@angular/core';

import { DeviceStore } from '../device.store';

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

  @Output() readonly retry = new EventEmitter<void>();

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
      case 'unreachable': return 'Not answering';
      default: return 'Not connected yet';
    }
  });

  readonly color = computed(() => {
    switch (this.connection()) {
      case 'online': return 'success';
      case 'connecting': return 'medium';
      case 'unauthorized': return 'warning';
      case 'unreachable': return 'danger';
      default: return 'medium';
    }
  });

  readonly icon = computed(() => {
    switch (this.connection()) {
      case 'online': return 'ellipse';
      case 'connecting': return 'ellipse-outline';
      case 'unauthorized': return 'lock-closed-outline';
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
    if (error == null || this.connection() === 'online') return '';
    return error.action ?? '';
  });

  readonly canRetry = computed(() => this.connection() !== 'connecting');
}
