import { DeviceSettings } from '../settings';

export interface FieldDef {
  readonly key: keyof DeviceSettings;
  /** What a person would call this, not what the firmware calls it. */
  readonly label: string;
  readonly type: 'text' | 'number' | 'password' | 'checkbox';
  /** One line under the field, for anything the label cannot carry. */
  readonly help?: string;
  readonly unit?: string;
  readonly placeholder?: string;
  /**
   * Installer territory: GPIO pins and timings, hidden behind a disclosure.
   * Nobody adjusting an alarm should have to scroll past `AnalogSensorPin0`.
   */
  readonly advanced?: boolean;
  readonly showWhen?: { field: keyof DeviceSettings; greaterThan?: number };
  /** Names the flag reporting whether a redacted secret is already stored. */
  readonly secretFlag?: keyof DeviceSettings;
}

export interface FieldGroup {
  readonly title: string;
  readonly help?: string;
  readonly fields: readonly FieldDef[];
}

/**
 * The device configuration, grouped and in plain language.
 *
 * The previous version was one flat list of 28 rows labelled with the
 * firmware's own identifiers — `DhtPin`, `IsConfigured`, `AnalogSensorPin0`,
 * `BufferedValues` — with no units, no defaults and no separation between what
 * an owner sets and what an installer sets. The device's own web interface
 * already grouped its fields, so the app was behind the page it replaced.
 *
 * Everything here needs a device restart to take effect: the firmware
 * re-applies only the alarm settings live. That is stated once, at the top of
 * the form, rather than badged onto every row.
 */
export const FIELD_GROUPS: readonly FieldGroup[] = [
  {
    title: 'Identity',
    fields: [
      {
        key: 'SensorID',
        label: 'Device name',
        type: 'text',
        help: 'Shown throughout the app, and used as the device\'s name on the network.',
      },
    ],
  },
  {
    title: 'Network',
    fields: [
      { key: 'WiFiName', label: 'Wi-Fi network', type: 'text', placeholder: 'Your home network' },
      {
        key: 'WiFiPassword',
        label: 'Wi-Fi password',
        type: 'password',
        secretFlag: 'HasWiFiPassword',
      },
      {
        key: 'IsOfflineMode',
        label: 'Work without a network',
        type: 'checkbox',
        help: 'Keep running the alarm and lights without joining Wi-Fi. No readings are sent.',
      },
      {
        key: 'ServerAddress',
        label: 'Backend address',
        type: 'text',
        placeholder: 'http://my-server:8080',
        help: 'Where sensor readings are sent. Leave as is if you do not run one.',
      },
      {
        key: 'ApiToken',
        label: 'API token',
        type: 'password',
        secretFlag: 'HasApiToken',
        help: 'Required before this app may change the configuration. Leave blank for none.',
      },
      {
        key: 'ShowWebpage',
        label: 'Serve its own web page',
        type: 'checkbox',
        help: 'Lets you configure the device from a browser as well as from this app.',
      },
      {
        key: 'IsConfigured',
        label: 'Marked as set up',
        type: 'checkbox',
        help: 'Cleared to send the device back to its own access point on next start.',
        advanced: true,
      },
    ],
  },
  {
    title: 'Light',
    fields: [
      {
        key: 'NumberOfLEDs',
        label: 'Number of LEDs',
        type: 'number',
        help: 'Set to 0 if this device has no light strip.',
      },
      {
        key: 'LEDPin',
        label: 'LED data pin',
        type: 'number',
        advanced: true,
        showWhen: { field: 'NumberOfLEDs', greaterThan: 0 },
      },
    ],
  },
  {
    title: 'Buttons',
    help: 'Physical buttons wired to the device. They cycle through the three light '
      + 'presets you can set on the Light screen.',
    fields: [
      { key: 'Button1', label: 'Button 1 pin', type: 'number', advanced: true },
      { key: 'Button2', label: 'Button 2 pin', type: 'number', advanced: true },
      {
        key: 'Button2GetURL',
        label: 'Button 2 opens this address instead',
        type: 'text',
        placeholder: 'http://…',
        help: 'Leave blank to have button 2 control the light.',
        showWhen: { field: 'Button2', greaterThan: 0 },
      },
    ],
  },
  {
    title: 'Sensors',
    fields: [
      {
        key: 'FindSensors',
        label: 'Look for attached sensors',
        type: 'checkbox',
        help: 'Scans the wired buses at start-up for temperature and humidity sensors.',
      },
      { key: 'DhtPin', label: 'DHT sensor pin', type: 'number', advanced: true, showWhen: { field: 'FindSensors' } },
      { key: 'SerialRX', label: 'Serial receive pin', type: 'number', advanced: true, showWhen: { field: 'FindSensors' } },
      { key: 'SerialTX', label: 'Serial transmit pin', type: 'number', advanced: true, showWhen: { field: 'FindSensors' } },
      { key: 'OneWirePin', label: 'OneWire pin', type: 'number', advanced: true },
      { key: 'AnalogSensorPin0', label: 'Analog sensor pin 1', type: 'number', advanced: true },
      { key: 'AnalogSensorPin1', label: 'Analog sensor pin 2', type: 'number', advanced: true },
      { key: 'WindSensorPin', label: 'Wind sensor pin', type: 'number', advanced: true },
      { key: 'RainfallSensorPin', label: 'Rain sensor pin', type: 'number', advanced: true },
      {
        key: 'RainMmPerClick',
        label: 'Rain per click',
        type: 'number',
        unit: 'mm',
        help: 'Rain for one tip of the gauge\'s bucket. 0.165 for the enlightened gauge.',
        advanced: true,
        showWhen: { field: 'RainfallSensorPin', greaterThan: -1 },
      },
    ],
  },
  {
    title: 'Reporting',
    fields: [
      {
        key: 'MeasureInterval',
        label: 'Measure every',
        type: 'number',
        unit: 'seconds',
      },
      {
        key: 'BufferedValues',
        label: 'Readings kept before sending',
        type: 'number',
        help: 'Higher values send less often and survive short network outages.',
        advanced: true,
      },
      {
        key: 'DeepSleepTime',
        label: 'Sleep between measurements',
        type: 'number',
        unit: 'seconds',
        help: 'Battery devices only. -1 keeps the device awake, which the alarm needs.',
        advanced: true,
      },
      {
        key: 'IngestToken',
        label: 'Backend token',
        type: 'password',
        secretFlag: 'HasIngestToken',
        help: 'Only if your backend asks devices for a token. Leave blank for none.',
      },
      { key: 'UseMQTT', label: 'Send readings over MQTT', type: 'checkbox' },
      { key: 'MQTTTopic', label: 'MQTT topic', type: 'text', showWhen: { field: 'UseMQTT' } },
      { key: 'MQTTPort', label: 'MQTT port', type: 'number', advanced: true, showWhen: { field: 'UseMQTT' } },
    ],
  },
  {
    title: 'Display',
    help: 'An Olimex MOD-LCD2.8RTP touch screen: a clock with the next alarm, the device\'s own '
      + 'sensor values, or both. It brightens with the sunrise, and a touch stops the alarm.',
    fields: [
      {
        key: 'DisplayType',
        label: 'Screen',
        type: 'number',
        help: '0 for none, 1 for the MOD-LCD2.8RTP Rev B.',
      },
      {
        key: 'DisplayMode',
        label: 'Shows',
        type: 'number',
        help: '0 the clock, 1 the sensor values, 2 both in turn.',
        showWhen: { field: 'DisplayType', greaterThan: 0 },
      },
      { key: 'DisplayBrightness', label: 'Brightness', type: 'number', unit: '%', showWhen: { field: 'DisplayType', greaterThan: 0 } },
      {
        key: 'DisplayNightBrightness',
        label: 'Brightness at night',
        type: 'number',
        unit: '%',
        help: 'At 0 the screen is dark at night until you tap it.',
        showWhen: { field: 'DisplayType', greaterThan: 0 },
      },
      { key: 'DisplayNightFrom', label: 'Night starts at', type: 'text', placeholder: '22:00', showWhen: { field: 'DisplayType', greaterThan: 0 } },
      { key: 'DisplayNightTo', label: 'Night ends at', type: 'text', placeholder: '07:00', showWhen: { field: 'DisplayType', greaterThan: 0 } },
      { key: 'DisplaySunrise', label: 'Brighten with the sunrise', type: 'checkbox', showWhen: { field: 'DisplayType', greaterThan: 0 } },
      {
        key: 'DisplayRotation',
        label: 'Rotation',
        type: 'number',
        help: '0 to 3, in quarter turns. 1 is landscape.',
        advanced: true,
        showWhen: { field: 'DisplayType', greaterThan: 0 },
      },
      { key: 'DisplaySCK', label: 'Display clock pin', type: 'number', advanced: true, showWhen: { field: 'DisplayType', greaterThan: 0 } },
      { key: 'DisplayMOSI', label: 'Display data pin', type: 'number', advanced: true, showWhen: { field: 'DisplayType', greaterThan: 0 } },
      { key: 'DisplayCS', label: 'Display chip select pin', type: 'number', advanced: true, showWhen: { field: 'DisplayType', greaterThan: 0 } },
      { key: 'DisplayDC', label: 'Display D/C pin', type: 'number', advanced: true, showWhen: { field: 'DisplayType', greaterThan: 0 } },
      {
        key: 'DisplayBacklight',
        label: 'Backlight pin',
        type: 'number',
        help: 'Only after moving solder jumper SJ2 to 2-3. -1 keeps the backlight always on.',
        advanced: true,
        showWhen: { field: 'DisplayType', greaterThan: 0 },
      },
    ],
  },
];
