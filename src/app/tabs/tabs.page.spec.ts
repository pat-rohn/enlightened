import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { TabsPage } from './tabs.page';
import { TOAST_ANCHOR_ID } from './toast-anchor';

describe('TabsPage', () => {
  let component: TabsPage;
  let fixture: ComponentFixture<TabsPage>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      declarations: [TabsPage],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(TabsPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // Toasts are positioned against this element. If the id goes missing Ionic
  // silently falls back to the default bottom position, which is the one that
  // sits on top of these buttons.
  it('carries the id toasts are anchored to', () => {
    const bar = fixture.nativeElement.querySelector('ion-tab-bar');
    expect(bar.id).toBe(TOAST_ANCHOR_ID);
  });
});
