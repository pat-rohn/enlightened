import {
  ChangeDetectionStrategy, Component, OnInit, computed, inject, signal,
} from '@angular/core';
import { AlertController } from '@ionic/angular';
import { Router } from '@angular/router';

import { DeviceInventoryStore, InventoryEntry } from './device-inventory.store';
import { LedcontrolService } from '../services/ledcontrol.service';

/**
 * The device inventory: which devices exist, which are answering, and the way
 * in to configuring one.
 *
 * It is not a device switcher. Switching is a rare act here — one primary
 * device carries the alarm and the light controls — so this screen is for
 * diagnostics and setup, and the primary marker is a deliberate, explicit
 * choice rather than a side effect of tapping a row.
 */
@Component({
  standalone: false,
  selector: 'app-devices',
  templateUrl: './devices.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./devices.component.scss'],
})
export class DevicesComponent implements OnInit {
  private readonly store = inject(DeviceInventoryStore);
  private readonly service = inject(LedcontrolService);
  private readonly alertController = inject(AlertController);
  private readonly router = inject(Router);

  readonly online = this.store.online;
  readonly offline = this.store.offline;
  readonly sweeping = this.store.sweeping;
  readonly adding = this.store.adding;
  readonly primaryAddress = this.store.primaryAddress;
  readonly hasAnyDevice = this.store.hasAnyDevice;
  readonly neverConnected = this.store.neverConnected;

  readonly newAddress = signal('');
  readonly addError = signal('');

  readonly showSetupHint = computed(() => this.neverConnected() && !this.sweeping());

  async ngOnInit(): Promise<void> {
    await this.store.load();
    await this.store.sweep();
  }

  async onRefresh(): Promise<void> {
    await this.store.sweep();
  }

  handleRefresh(event: { target: { complete: () => void } }): void {
    this.onRefresh().finally(() => event.target.complete());
  }

  isPrimary(entry: InventoryEntry): boolean {
    return entry.device.Address === this.primaryAddress();
  }

  /** "a lamp" versus "sensors only" is what the LED count actually tells us. */
  roleOf(entry: InventoryEntry): string {
    if (entry.ledCount == null) return '';
    return entry.ledCount > 0 ? `${entry.ledCount} LEDs` : 'sensors only';
  }

  lastSeenText(entry: InventoryEntry): string {
    const seen = entry.lastSeen;
    if (seen == null) return 'never answered';

    const minutes = Math.round((Date.now() - seen.getTime()) / 60000);
    if (minutes < 2) return 'answered just now';
    if (minutes < 60) return `last answered ${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `last answered ${hours} h ago`;
    const days = Math.round(hours / 24);
    return `last answered ${days} day${days === 1 ? '' : 's'} ago`;
  }

  onAddressInput(value: unknown): void {
    this.newAddress.set(typeof value === 'string' ? value : '');
    this.addError.set('');
  }

  async onAdd(): Promise<void> {
    const address = this.newAddress();
    if (address.trim().length === 0) return;

    const error = await this.store.add(address);
    if (error != null) {
      this.addError.set(error);
      return;
    }
    this.newAddress.set('');
    this.addError.set('');
    this.service.presentToast('Device added.', 2000);
  }

  async onSetPrimary(entry: InventoryEntry): Promise<void> {
    await this.store.setPrimary(entry.device.Address);
    this.service.presentToast(
      `${entry.device.Name} now carries the alarm and light controls.`, 2500);
  }

  openConfig(entry: InventoryEntry): void {
    this.router.navigate(['/tabs/tab3/device', entry.device.Address]);
  }

  async confirmRemove(entry: InventoryEntry): Promise<void> {
    const alert = await this.alertController.create({
      header: 'Remove this device?',
      message: `"${entry.device.Name}" (${entry.device.Address}) will be removed from `
        + 'this list, along with its stored API token. The device itself is not changed.',
      buttons: [
        { text: 'Keep', role: 'cancel' },
        {
          text: 'Remove',
          role: 'destructive',
          handler: () => { void this.store.remove(entry.device.Address); },
        },
      ],
    });
    await alert.present();
  }
}
