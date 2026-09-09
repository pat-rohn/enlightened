import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { NEVER, of, throwError } from 'rxjs';

import { LedDetailComponent } from './led-detail.component';
import { LedcontrolService } from '../services/ledcontrol.service';
import { LocalstorageService } from '../services/localstorage.service';
import { LED_CAMPFIRE, LED_OFF, LEDMode, LIGHT_SECOND, LIGHT_THIRD } from '../ledstatus';
import { DeviceSettings } from '../settings';
import { deviceStatus } from '../adapters/device-status.fixture';

describe('LedDetailComponent', () => {
  let component: LedDetailComponent;
  let fixture: ComponentFixture<LedDetailComponent>;
  let ledSvc: jasmine.SpyObj<LedcontrolService>;

  beforeEach(() => {
    ledSvc = jasmine.createSpyObj<LedcontrolService>('LedcontrolService', [
      'setLight', 'getDeviceSettings', 'getStatus',
      'setDevice', 'pressButton', 'applyDeviceSettings',
    ]);
    // onRefresh() runs during ngOnInit — return an empty result so it completes fast.
    ledSvc.getDeviceSettings.and.returnValue(of(null as any));
    ledSvc.getStatus.and.returnValue(of(deviceStatus()));
    ledSvc.setLight.and.returnValue(of({} as any));

    const storageSvc = jasmine.createSpyObj<LocalstorageService>('LocalstorageService', ['readSettings']);
    storageSvc.readSettings.and.returnValue(Promise.resolve({
      CurrentDevice: { Name: 'test', Address: '1.2.3.4' },
      KnownDevices: [{ Name: 'test', Address: '1.2.3.4' }],
    } as any));

    TestBed.configureTestingModule({
      declarations: [LedDetailComponent],
      providers: [
        { provide: LedcontrolService, useValue: ledSvc },
        { provide: LocalstorageService, useValue: storageSvc },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    });

    fixture = TestBed.createComponent(LedDetailComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // /api/buttonN only queues the press: the device answers 200 and changes the
  // light on a later loop pass. Reading once, straight away, left the screen a
  // press behind -- and further behind with every tap.
  it('keeps reading the light until the device has acted on a press', fakeAsync(() => {
    // What the screen already shows, i.e. the state before the press lands.
    // The initial refresh has to return it too: the loop stops as soon as the
    // light differs from what was on screen when the press went out.
    const before = deviceStatus({
      light: { hasStrip: true, red: 0, green: 0, blue: 0,
               brightness: 35, mode: LEDMode.off, owner: 'manual' },
    });
    const after = deviceStatus({
      light: { hasStrip: true, red: 255, green: 120, blue: 0,
               brightness: 100, mode: LEDMode.on, owner: 'button' },
    });
    ledSvc.getStatus.and.returnValue(of(before));
    component.ngOnInit();
    tick(300);

    let reads = 0;
    ledSvc.pressButton.and.returnValue(of({} as any));
    ledSvc.getStatus.and.callFake(() => of(++reads < 3 ? before : after));

    component.onButton1();

    tick(150);                       // first read -- the device has not acted yet
    expect(component.ledStatus().mode.id).toBe(LEDMode.off);

    tick(350 + 600);                 // by the third read it has
    expect(component.ledStatus().mode.id).toBe(LEDMode.on);
    expect(component.ledStatus().red).toBe(255);
    expect(component.ledStatus().brightness).toBe(100);

    // The owner comes with it, so the screen can say what moved the light.
    expect(component.lightOwner()).toBe('button');

    // Having seen the change, it stops asking.
    const settled = reads;
    tick(20000);
    expect(reads).toBe(settled);
  }));

  it('gives up re-reading when the device stops answering', fakeAsync(() => {
    component.ngOnInit();
    tick(300);

    ledSvc.pressButton.and.returnValue(of({} as any));
    ledSvc.getStatus.and.returnValue(throwError(() => new Error('unreachable')));
    ledSvc.getStatus.calls.reset();

    component.onButton1();
    tick(150);
    expect(ledSvc.getStatus).toHaveBeenCalledTimes(1);

    tick(20000);
    expect(ledSvc.getStatus).toHaveBeenCalledTimes(1);
  }));

  // A burst of slider moves inside the debounce window collapses to a single write.
  it('coalesces rapid saves into one request', fakeAsync(() => {
    component.ngOnInit();
    tick(300);                       // flush the ngOnInit refresh
    ledSvc.setLight.calls.reset();

    component.onSave();
    component.onSave();              // second call inside the 300ms debounce window
    tick(300);

    expect(ledSvc.setLight).toHaveBeenCalledTimes(1);
  }));

  // switchMap cancels an in-flight save when a newer one arrives — the last write wins.
  it('supersedes an in-flight save with the newer one', fakeAsync(() => {
    component.ngOnInit();
    tick(300);
    ledSvc.setLight.calls.reset();
    ledSvc.setLight.and.returnValues(NEVER as any, of({} as any));

    component.onSave();
    tick(300);                       // request 1 in flight (never completes)
    component.onSave();
    tick(300);                       // cancels request 1, request 2 completes

    expect(ledSvc.setLight).toHaveBeenCalledTimes(2);
  }));

  // A failed save must not kill the save pipeline — later saves still go out.
  it('keeps saving after a save request errored', fakeAsync(() => {
    component.ngOnInit();
    tick(300);
    ledSvc.setLight.calls.reset();
    ledSvc.setLight.and.returnValues(
      throwError(() => new Error('device down')) as any,
      of({} as any),
    );

    component.onSave();
    tick(300);                       // request 1 errors
    component.onSave();
    tick(300);                       // request 2 must still be attempted

    expect(ledSvc.setLight).toHaveBeenCalledTimes(2);
  }));

  // --- Mode and level selection -------------------------------------------
  // These cover the two selects independently of the UI toolkit rendering
  // them, so swapping mat-select for ion-select cannot change behaviour
  // unnoticed. Both are driven by the template's (selectionChange)/(ionChange)
  // handler and its [compareWith] predicate.

  it('applies the picked mode and saves it', fakeAsync(() => {
    component.ngOnInit();
    tick(300);
    ledSvc.setLight.calls.reset();

    component.onSelectChange(LED_CAMPFIRE);
    tick(300);

    expect(component.ledStatus().mode).toEqual(LED_CAMPFIRE);
    expect(ledSvc.setLight).toHaveBeenCalledTimes(1);
    expect(ledSvc.setLight.calls.mostRecent().args[0].Mode).toBe(LED_CAMPFIRE.id);
  }));

  // The selects bind to object values, so equality has to go through
  // compareWith — reference equality would leave the control blank after a
  // refresh rebuilt the status object.
  it('compares modes and levels by id, not by reference', () => {
    expect(component.compareFn({ ...LED_OFF }, LED_OFF)).toBeTrue();
    expect(component.compareFn(LED_CAMPFIRE, LED_OFF)).toBeFalse();
    expect(component.compareLevelFn({ ...LIGHT_SECOND }, LIGHT_SECOND)).toBeTrue();
    expect(component.compareLevelFn(LIGHT_THIRD, LIGHT_SECOND)).toBeFalse();
  });

  // Picking a light level loads that level's stored colour into the sliders
  // and pushes it to the device, so the strip previews the preset being edited.
  it('loads the stored colour of the selected light level', fakeAsync(() => {
    component.ngOnInit();
    tick(300);
    ledSvc.setLight.calls.reset();
    // Only the three light levels matter here, so this is a partial fixture.
    component.deviceSettings.set({
      LightLow: { Red: 1, Green: 2, Blue: 3 },
      LightMedium: { Red: 10, Green: 20, Blue: 30 },
      LightHigh: { Red: 100, Green: 200, Blue: 250 },
    } as unknown as DeviceSettings);

    component.onSelectLevel(LIGHT_SECOND);
    tick(300);

    expect(component.ledStatus().red).toBe(10);
    expect(component.ledStatus().green).toBe(20);
    expect(component.ledStatus().blue).toBe(30);
    expect(ledSvc.setLight).toHaveBeenCalledTimes(1);
  }));

  // Without loaded device settings there is no level to read, so the handler
  // must leave the current colour alone instead of writing zeros.
  it('ignores a level pick before device settings have loaded', fakeAsync(() => {
    component.ngOnInit();
    tick(300);
    ledSvc.setLight.calls.reset();
    component.ledStatus.set({ ...component.ledStatus(), red: 42 });

    component.onSelectLevel(LIGHT_SECOND);
    tick(300);

    expect(component.ledStatus().red).toBe(42);
    expect(ledSvc.setLight).not.toHaveBeenCalled();
  }));
});
