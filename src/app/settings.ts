

export interface Device {
  /** Identity: two devices can share a Name, never an address. */
  Address: string;
  Name: string;
  ApiToken?: string;
  /**
   * When this device last answered, so the inventory can say "last answered
   * 3 days ago" instead of only "offline".
   */
  LastSeenIso?: string;
}

export interface Settings {
  CurrentDevice: Device;
  KnownDevices: Device[];
}

export interface DaySetting {
  AlarmTime: string;
  IsActive: boolean;
}

export interface Light {
  Red: number
  Green: number
  Blue: number
}

export interface SunriseSettings {
  IsActivated: boolean;
  SunriseLightTime: number;
  Monday: DaySetting;
  Tuesday: DaySetting;
  Wednesday: DaySetting;
  Thursday: DaySetting;
  Friday: DaySetting;
  Saturday: DaySetting;
  Sunday: DaySetting;
}

export type WakeState = 'off' | 'red' | 'orange' | 'green';

export interface WakeSwitch {
  /** "HH:MM": from this time on, every day. */
  At: string;
  State: WakeState;
  /** The fade from the previous state ends at `At`. */
  FadeMinutes?: number;
}

/** OK-to-wake light on the last `Leds` pixels of the strip. */
export interface WakeLightSettings {
  /** 0 turns it off. */
  Leds: number;
  Red: Light;
  Orange: Light;
  Green: Light;
  /** A write replaces the whole list. At most 8, times must differ. */
  Schedule: WakeSwitch[];
}

export interface DeviceSettings {
  /**
   * Present only on a write response: whether the change needs a restart.
   *
   * The device already knew which settings it re-applies live; this is it
   * saying so, instead of the app inferring it from which field changed.
   */
  RestartRequired?: boolean;
  IsConfigured: boolean;
  ServerAddress: string;
  SensorID: string;
  WiFiName: string;
  WiFiPassword: string;
  ApiToken: string;
  IngestToken?: string;
  HasWiFiPassword?: boolean;
  HasApiToken?: boolean;
  HasIngestToken?: boolean;
  DhtPin: number;
  SerialRX: number;
  SerialTX: number;
  AnalogSensorPin0: number;
  AnalogSensorPin1: number;
  WindSensorPin: number;
  RainfallSensorPin: number;
  RainMmPerClick: number;
  LEDPin: number;
  OneWirePin: number;
  Button1: number;
  Button2: number;
  Button2GetURL: string
  NumberOfLEDs: number;
  FindSensors: boolean;
  IsOfflineMode: boolean;
  ShowWebpage: boolean;
  UseMQTT: boolean;
  MQTTTopic: string;
  MQTTPort: number;
  SunriseSettings: SunriseSettings;
  LightLow: Light;
  LightMedium: Light;
  LightHigh: Light;
  DeepSleepTime: number;
  BufferedValues: number;
  MeasureInterval: number;
  /** Olimex MOD-LCD2.8RTP: 0 none, 1 Rev B (AR1021 touch), 2 Rev C+ (not supported yet). */
  DisplayType?: number;
  DisplaySCK?: number;
  DisplayMOSI?: number;
  DisplayCS?: number;
  DisplayDC?: number;
  /** GPIO on UEXT pin 3 after the SJ2 change; -1 = backlight always on. */
  DisplayBacklight?: number;
  DisplayRotation?: number;
  /** 0 clock, 1 sensors, 2 both in turn. */
  DisplayMode?: number;
  DisplayBrightness?: number;
  DisplayNightBrightness?: number;
  /** "HH:MM" */
  DisplayNightFrom?: string;
  DisplayNightTo?: string;
  DisplaySunrise?: boolean;
  /** Absent on firmware without the wake light. */
  WakeLight?: WakeLightSettings;
}
