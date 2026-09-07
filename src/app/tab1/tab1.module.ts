import { IonicModule } from '@ionic/angular';
import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Tab1Page } from './tab1.page';
import { LedDetailComponentModule } from '../led-detail/led-detail.module'

import { Tab1PageRoutingModule } from './tab1-routing.module';
import { CoreModule } from '../core/core.module';

@NgModule({
  imports: [
    IonicModule,
    CoreModule,
    CommonModule,
    FormsModule,
    LedDetailComponentModule,
    Tab1PageRoutingModule
  ],
  declarations: [Tab1Page]
})
export class Tab1PageModule {}
