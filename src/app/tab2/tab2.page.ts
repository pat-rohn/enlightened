import { Component, ChangeDetectionStrategy, ViewChild } from '@angular/core';
import { ViewWillEnter } from '@ionic/angular';
import { AlarmComponent } from '../alarm/alarm.component';
import { WakeLightComponent } from '../wake-light/wake-light.component';

@Component({
  standalone: false,
  selector: 'app-tab2',
  templateUrl: 'tab2.page.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['tab2.page.scss']
})
export class Tab2Page implements ViewWillEnter {
  @ViewChild(AlarmComponent) private alarm?: AlarmComponent;
  @ViewChild(WakeLightComponent) wakeLight?: WakeLightComponent;
  private firstEnter = true;

  // Ionic caches tab pages, so ngOnInit only runs once. Refresh on every
  // re-entry -- the current device may have changed on the Settings tab.
  ionViewWillEnter(): void {
    if (this.firstEnter) {
      this.firstEnter = false; // initial load is handled by the component's ngOnInit
      return;
    }
    this.alarm?.onRefresh();
    this.wakeLight?.onRefresh();
  }
}
