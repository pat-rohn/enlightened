import { IonicModule } from '@ionic/angular';
import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Tab3Page } from './tab3.page';
import { DeviceConfigPage } from '../device-config/device-config.page';
import { SettingsViewModule } from '../settings-view/settings-view.module';
import { DevicesModule } from '../devices/devices.module';

import { Tab3PageRoutingModule } from './tab3-routing.module';
import { CoreModule } from '../core/core.module';

@NgModule({
  imports: [
    IonicModule,
    CoreModule,
    CommonModule,
    FormsModule,
    DevicesModule,
    SettingsViewModule,
    Tab3PageRoutingModule
  ],
  declarations: [Tab3Page, DeviceConfigPage]
})
export class Tab3PageModule {}
