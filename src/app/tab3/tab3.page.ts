import { Component, ChangeDetectionStrategy, ViewChild } from '@angular/core';
import { ViewWillEnter } from '@ionic/angular';
import { DevicesComponent } from '../devices/devices.component';

@Component({
  standalone: false,
  selector: 'app-tab3',
  templateUrl: 'tab3.page.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['tab3.page.scss']
})
export class Tab3Page implements ViewWillEnter {
  @ViewChild(DevicesComponent) private devices?: DevicesComponent;
  private firstEnter = true;

  // Ionic caches tab pages, so ngOnInit only runs once. Re-check reachability
  // on every re-entry: a device may have come or gone since last time.
  ionViewWillEnter(): void {
    if (this.firstEnter) {
      this.firstEnter = false; // initial sweep is handled by the component
      return;
    }
    this.devices?.onRefresh();
  }
}
