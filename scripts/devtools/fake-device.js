// A stand-in for an Enlightened device, so app screens can be exercised
// without hardware. Serves the endpoints the app actually calls.
const http = require('http');

const config = {
  IsConfigured: true, ServerAddress: 'http://my-timeseries.com', SensorID: 'Schlafzimmer',
  WiFiName: 'Hausnetz', WiFiPassword: '', ApiToken: '', HasWiFiPassword: true, HasApiToken: false,
  DhtPin: -1, SerialRX: -1, SerialTX: -1, AnalogSensorPin0: -1, AnalogSensorPin1: -1,
  WindSensorPin: -1, RainfallSensorPin: -1, LEDPin: 4, OneWirePin: -1,
  Button1: 12, Button2: 14, Button2GetURL: '', NumberOfLEDs: 30,
  FindSensors: false, IsOfflineMode: false, ShowWebpage: true,
  UseMQTT: false, MQTTTopic: '', MQTTPort: 1883,
  SunriseSettings: {
    IsActivated: true, SunriseLightTime: 20,
    Monday: { AlarmTime: '06:10', IsActive: true },
    Tuesday: { AlarmTime: '06:10', IsActive: true },
    Wednesday: { AlarmTime: '06:10', IsActive: true },
    Thursday: { AlarmTime: '06:10', IsActive: true },
    Friday: { AlarmTime: '07:30', IsActive: true },
    Saturday: { AlarmTime: '08:30', IsActive: false },
    Sunday: { AlarmTime: '08:30', IsActive: false },
  },
  LightLow: { Red: 32, Green: 4, Blue: 0 },
  LightMedium: { Red: 64, Green: 32, Blue: 4 },
  LightHigh: { Red: 128, Green: 64, Blue: 24 },
  DeepSleepTime: -1, BufferedValues: 3, MeasureInterval: 30,
};

// Drift is configurable so the clock warning can be exercised too.
const driftSeconds = Number(process.env.FAKE_DRIFT_SECONDS || 0);
const synced = process.env.FAKE_SYNCED !== 'false';

const server = http.createServer((req, res) => {
  const [path] = req.url.split('?');
  const send = (code, body, type = 'application/json') => {
    res.writeHead(code, {
      'Content-Type': type,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    });
    res.end(body);
  };
  if (req.method === 'OPTIONS') return send(200, '');

  const now = new Date(Date.now() + driftSeconds * 1000);
  const pad = (n) => String(n).padStart(2, '0');

  switch (path) {
    case '/api/version':
      return send(200, '2026-09-07-dc2a828', 'text/plain');
    case '/api/config':
      return send(200, JSON.stringify(config));
    case '/api/status':
      return send(200, JSON.stringify({
        Version: '2026-09-07-dc2a828', UpTimeSeconds: 8130, FreeHeap: 45678,
        SensorID: config.SensorID,
        WiFi: { Connected: true, SSID: 'Hausnetz', RSSI: -58, IP: '192.168.1.142' },
        Time: {
          IsSynced: synced,
          Local: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
          Weekday: (now.getDay() + 6) % 7,
          Utc: now.toISOString(),
        },
        Alarm: { IsActivated: config.SunriseSettings.IsActivated, IsRunning: false },
      }));
    case '/api/time':
      return send(200, `${now.getHours()}:${now.getMinutes()}`, 'text/plain');
    case '/api/led':
      return send(200, JSON.stringify({
        Red: 128, Green: 64, Blue: 24, Brightness: 35, Mode: 1, Message: 'Success',
      }));
    case '/api/alarm/test':
      return send(200, JSON.stringify({ Message: 'Sunrise test started', DurationSeconds: 30 }));
    default:
      return send(404, JSON.stringify({ Message: 'Not found' }));
  }
});

server.listen(Number(process.env.FAKE_PORT || 8099), () =>
  console.log('fake device on', server.address().port));
