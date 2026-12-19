import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';

import { IonicModule } from '@ionic/angular';

import { DeviceStatusComponent } from './device-status/device-status.component';

/** Shared pieces every screen uses. */
@NgModule({
  imports: [CommonModule, IonicModule],
  declarations: [DeviceStatusComponent],
  exports: [DeviceStatusComponent],
})
export class CoreModule { }
