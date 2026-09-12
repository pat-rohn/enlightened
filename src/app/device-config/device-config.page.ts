import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

import { DeviceInventoryStore } from '../devices/device-inventory.store';
import { LedcontrolService } from '../services/ledcontrol.service';
import { Device } from '../settings';

/**
 * One device's configuration, reached from the inventory.
 *
 * Configuration is per-device and occasional, so it lives behind the device it
 * configures rather than in a global tab.
 */
@Component({
  standalone: false,
  selector: 'app-device-config',
  templateUrl: './device-config.page.html',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class DeviceConfigPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly inventory = inject(DeviceInventoryStore);
  private readonly service = inject(LedcontrolService);

  readonly deviceName = signal('');

  /**
   * The device this page configures, and the gate on the form below it.
   *
   * The form reads its device the moment it is created, so it must not exist
   * until the device is chosen. It used to be created alongside this page and
   * won the race: opening any non-primary device showed the *primary*
   * device's settings under the opened device's name, and saving then wrote
   * those values onto the device that was open.
   */
  readonly device = signal<Device | undefined>(undefined);

  /** An address that is not in the inventory -- a stale link or a removed device. */
  readonly unknown = signal(false);

  async ngOnInit(): Promise<void> {
    const address = this.route.snapshot.paramMap.get('address');
    if (address == null) {
      this.unknown.set(true);
      return;
    }

    await this.inventory.load();
    const entry = this.inventory.entryFor(address);
    if (entry == null) {
      this.unknown.set(true);
      return;
    }

    this.deviceName.set(entry.device.Name);
    // Opening a device is a switch: the app talks to it from here on, and
    // keeps talking to it until it is next started. The stored primary is the
    // device the app *starts* on, not one it returns to on its own.
    this.service.setDevice(entry.device);
    this.device.set(entry.device);
  }
}
