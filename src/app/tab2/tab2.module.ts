import { IonicModule } from '@ionic/angular';
import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Tab2Page } from './tab2.page';
import { AlarmModule } from '../alarm/alarm.module'
import { WakeLightModule } from '../wake-light/wake-light.module';

import { Tab2PageRoutingModule } from './tab2-routing.module';
import { CoreModule } from '../core/core.module';

@NgModule({
  imports: [
    IonicModule,
    CoreModule,
    CommonModule,
    FormsModule,
    AlarmModule,
    WakeLightModule,
    Tab2PageRoutingModule
  ],
  declarations: [Tab2Page]
})
export class Tab2PageModule {}
