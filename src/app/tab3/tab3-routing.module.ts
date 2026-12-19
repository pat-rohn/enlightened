import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { Tab3Page } from './tab3.page';
import { DeviceConfigPage } from '../device-config/device-config.page';

const routes: Routes = [
  {
    path: '',
    component: Tab3Page,
  },
  {
    // Configuration lives behind the device it belongs to.
    path: 'device/:address',
    component: DeviceConfigPage,
  },
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule]
})
export class Tab3PageRoutingModule {}
