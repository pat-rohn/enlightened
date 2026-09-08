import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

import { DeviceInventoryStore } from '../devices/device-inventory.store';
import { LedcontrolService } from '../services/ledcontrol.service';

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

  async ngOnInit(): Promise<void> {
    const address = this.route.snapshot.paramMap.get('address');
    if (address == null) return;

    await this.inventory.load();
    const entry = this.inventory.entryFor(address);
    if (entry == null) return;

    this.deviceName.set(entry.device.Name);
    // Point the control service at the device being configured, which is not
    // necessarily the primary one the other screens use.
    this.service.setDevice(entry.device);
  }
}
