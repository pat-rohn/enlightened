import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { LedcontrolService } from '../services/ledcontrol.service';
import { LocalstorageService } from '../services/localstorage.service';
import { Device, Settings } from '../settings';

export type ReachabilityState =
  | 'unknown'
  | 'checking'
  | 'online'
  /** Answered, but the stored token is missing or wrong. Present, not absent. */
  | 'locked'
  | 'offline';

/** A 401 means the device is right there and wants its token. */
function isUnauthorized(error: unknown): boolean {
  return (error as { status?: unknown })?.status === 401;
}

export interface InventoryEntry {
  readonly device: Device;
  readonly state: ReachabilityState;
  /** Name the device reports for itself, which may differ from the stored one. */
  readonly reportedName?: string;
  readonly firmware?: string;
  readonly lastSeen?: Date;
  /** Zero means it is a sensor node rather than a lamp. */
  readonly ledCount?: number;
}

/**
 * The known devices and whether each one is answering.
 *
 * Deliberately not session machinery: this is a one-shot parallel sweep with
 * short timeouts, read-only, no write queue and no polling. Only the primary
 * device gets the full treatment.
 *
 * Devices are keyed by address, not by name. Name is the firmware's `SensorID`,
 * which older firmware defaulted to `Test1` and which two devices can share — matching
 * on it made two such devices collide and lost a device's stored token when it
 * was renamed.
 */
@Injectable({ providedIn: 'root' })
export class DeviceInventoryStore {
  private readonly service = inject(LedcontrolService);
  private readonly storage = inject(LocalstorageService);

  private readonly _entries = signal<readonly InventoryEntry[]>([]);
  private readonly _primaryAddress = signal<string | undefined>(undefined);
  private readonly _sweeping = signal(false);
  private readonly _adding = signal(false);
  private persistChain: Promise<void> = Promise.resolve();

  readonly entries = this._entries.asReadonly();
  readonly sweeping = this._sweeping.asReadonly();
  readonly adding = this._adding.asReadonly();
  readonly primaryAddress = this._primaryAddress.asReadonly();

  // A locked device is reachable, so it belongs with the ones that answered:
  // the fix is a token, not a power cable.
  readonly online = computed(() =>
    this._entries().filter((e) => e.state === 'online' || e.state === 'locked'));
  readonly offline = computed(() =>
    this._entries().filter((e) => e.state !== 'online' && e.state !== 'locked'));
  readonly hasAnyDevice = computed(() => this._entries().length > 0);

  /** True until any device has ever answered — the app's first-run condition. */
  readonly neverConnected = computed(() =>
    this._entries().every((entry) => entry.lastSeen == null));

  async load(): Promise<void> {
    // `ready` resolves once, with the settings as they were at startup, and
    // keeps handing out that same object forever. Adopting it after a device
    // had been added re-seeded the list from the pre-add snapshot, so the new
    // device disappeared -- and the next persist wrote the shorter list back,
    // which is what made it stay gone. Await `ready` for its ordering, then
    // read what is actually stored now.
    await this.storage.ready;
    this.adopt(this.storage.getSettings());
  }

  /**
   * Re-seeds the list from storage, keeping what the last sweep learned.
   *
   * Reachability is not in storage, so a plain re-seed would throw away every
   * state and drop each row back to 'unknown' -- the list would go blank on a
   * screen that merely reloaded it, such as opening a device's config page.
   */
  private adopt(settings: Settings): void {
    this._primaryAddress.set(settings.CurrentDevice?.Address);
    this._entries.set(settings.KnownDevices.map((device) => {
      const known = this.entryFor(device.Address);
      return {
        ...known,
        device,
        state: known?.state ?? ('unknown' as ReachabilityState),
        lastSeen: known?.lastSeen
          ?? (device.LastSeenIso ? new Date(device.LastSeenIso) : undefined),
      };
    }));
  }

  /**
   * Asks every known device whether it is there, all at once.
   *
   * Parallel because a household with five devices, four of them off, would
   * otherwise take four timeouts before showing anything useful.
   */
  async sweep(): Promise<void> {
    if (this._sweeping()) return;
    this._sweeping.set(true);
    this._entries.update((entries) =>
      entries.map((entry) => ({ ...entry, state: 'checking' as ReachabilityState })));

    const probes = this._entries().map(async (entry): Promise<InventoryEntry> => {
      try {
        const config = await firstValueFrom(this.service.getDeviceSettings(entry.device));
        return {
          ...entry,
          state: 'online',
          reportedName: config?.SensorID,
          ledCount: config?.NumberOfLEDs,
          lastSeen: new Date(),
        };
      } catch (error) {
        // A device that refused the token answered, so it is reachable and its
        // lastSeen is now. Filing it under "not answering" would send someone
        // to check the power supply for a token problem.
        if (isUnauthorized(error)) {
          return { ...entry, state: 'locked', lastSeen: new Date() };
        }
        // Keep the previous lastSeen: "last answered 3 days ago" is the useful
        // thing to show for a device that is off.
        return { ...entry, state: 'offline' };
      }
    });

    const results = await Promise.all(probes);
    // Merge by address rather than replacing the list with the snapshot taken
    // when the sweep started. A device added while the sweep was in flight is
    // not in that snapshot, so replacing dropped it -- and a device removed
    // meanwhile must not come back, which is why the current list, not the
    // result set, decides who is in it.
    const probed = new Map(results.map((entry) => [entry.device.Address, entry]));
    this._entries.update((entries) =>
      entries.map((entry) => probed.get(entry.device.Address) ?? entry));
    this._sweeping.set(false);
    await this.persist();
  }

  /**
   * Adds a device by address, but only if something actually answers there.
   *
   * Returns the reason it failed, or undefined on success. Storing an address
   * that never answered is how the fabricated `192.168.4.1` default came to sit
   * in the list looking like a configured device.
   */
  async add(address: string): Promise<string | undefined> {
    const trimmed = address.trim();
    if (!isValidDeviceAddress(trimmed)) {
      return 'That does not look like an address. Use something like 192.168.1.42 or a hostname.';
    }
    if (this._entries().some((entry) => entry.device.Address === trimmed)) {
      return 'That address is already in the list.';
    }

    this._adding.set(true);
    try {
      const probe: Device = { Name: 'Unknown', Address: trimmed };
      let config;
      try {
        config = await firstValueFrom(this.service.getDeviceSettings(probe));
      } catch (error) {
        if (!isUnauthorized(error)) throw error;
        // Found it. It just needs its token, which is a materially better
        // thing to be told than "nothing answered" -- and the device is worth
        // adding so the token can be entered against it.
        const locked: Device = {
          Name: trimmed,
          Address: trimmed,
          LastSeenIso: new Date().toISOString(),
        };
        this._entries.update((entries) => [...entries, {
          device: locked, state: 'locked', lastSeen: new Date(),
        }]);
        if (this._primaryAddress() == null || this._entries().length === 1) {
          this._primaryAddress.set(trimmed);
          this.service.setDevice(locked);
        }
        await this.persist();
        return undefined;
      }
      const device: Device = {
        Name: config?.SensorID || trimmed,
        Address: trimmed,
        LastSeenIso: new Date().toISOString(),
      };
      this._entries.update((entries) => [...entries, {
        device,
        state: 'online',
        reportedName: config?.SensorID,
        ledCount: config?.NumberOfLEDs,
        lastSeen: new Date(),
      }]);
      // The first device to answer becomes the primary one, so a fresh install
      // does not leave every screen pointing at nothing -- and it is switched
      // to now, not at the next start, since there was nothing to talk to
      // before it.
      if (this._primaryAddress() == null || this._entries().length === 1) {
        this._primaryAddress.set(trimmed);
        this.service.setDevice(device);
      }
      await this.persist();
      return undefined;
    } catch {
      return `Nothing answered at ${trimmed}. Check the address and that the device is powered on.`;
    } finally {
      this._adding.set(false);
    }
  }

  async remove(address: string): Promise<void> {
    this._entries.update((entries) =>
      entries.filter((entry) => entry.device.Address !== address));

    if (this._primaryAddress() === address) {
      this._primaryAddress.set(this._entries()[0]?.device.Address);
    }
    await this.persist();
  }

  /**
   * Makes a device the primary one -- and switches to it now.
   *
   * Primary is what the app starts on. Tapping the star is also the most
   * explicit "I want this device" there is, and the confirmation says it now
   * carries the alarm and light controls, so it switches too rather than
   * waiting for a restart to take effect.
   */
  async setPrimary(address: string): Promise<void> {
    const entry = this._entries().find((e) => e.device.Address === address);
    if (entry == null) return;
    this._primaryAddress.set(address);
    this.service.setDevice(entry.device);
    await this.persist();
  }

  entryFor(address: string): InventoryEntry | undefined {
    return this._entries().find((entry) => entry.device.Address === address);
  }

  /**
   * Writes the list back, carrying the API token and last-seen time with each
   * address so neither is lost when a device is renamed.
   */
  private persist(): Promise<void> {
    // One write at a time. A sweep and an add both persist, and two writes in
    // flight together can land in either order: the loser's list -- one device
    // short, because it was built before the add -- is then what stays on disk.
    const next = this.persistChain.catch(() => undefined).then(() => this.writeEntries());
    this.persistChain = next;
    return next;
  }

  private async writeEntries(): Promise<void> {
    const devices: Device[] = this._entries().map((entry) => ({
      ...entry.device,
      Name: entry.reportedName || entry.device.Name,
      LastSeenIso: entry.lastSeen?.toISOString() ?? entry.device.LastSeenIso,
    }));

    const primary = devices.find((device) => device.Address === this._primaryAddress())
      ?? devices[0];
    if (primary == null) return;

    await this.storage.writeSettings({ CurrentDevice: primary, KnownDevices: devices });
    // Fold the written form back in by address. Re-setting the list from the
    // array built above would undo anything added or removed while the write
    // was in flight, positionally at that -- one added device and every later
    // row would be carrying the wrong device.
    const written = new Map(devices.map((device) => [device.Address, device]));
    this._entries.update((entries) => entries.map((entry) => {
      const device = written.get(entry.device.Address);
      return device == null ? entry : { ...entry, device };
    }));
  }
}

/** IPv4, IPv4:port, or a plain hostname. No schemes, no whitespace. */
export function isValidDeviceAddress(address: string): boolean {
  return /^[a-zA-Z0-9._-]+(:\d{1,5})?$/.test(address);
}
