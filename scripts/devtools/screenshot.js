// Screenshots app screens against the fake device, by seeding the stored
// settings through CDP before the app boots.
const http = require('http');
const fs = require('fs');
const WebSocket = require('ws');

const ORIGIN = process.env.ORIGIN || 'http://localhost:4290';
const DEVICE = process.env.DEVICE || 'localhost:8099';
const OUT = process.env.OUT || '.';
const SCHEME = process.env.SCHEME || 'dark';
const routes = process.argv.slice(2);

const get = (url) => new Promise((resolve, reject) => {
  http.get(url, (res) => {
    let body = '';
    res.on('data', (c) => (body += c));
    res.on('end', () => resolve(JSON.parse(body)));
  }).on('error', reject);
});

(async () => {
  const targets = await get('http://127.0.0.1:9222/json/list');
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  const events = [];

  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg.result);
      pending.delete(msg.id);
    } else if (msg.method) {
      events.push(msg.method);
    }
  });
  await new Promise((r) => ws.on('open', r));

  const send = (method, params = {}) => new Promise((resolve) => {
    const msgId = ++id;
    pending.set(msgId, resolve);
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: SCHEME }],
  });
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: Number(process.env.HEIGHT || 844), deviceScaleFactor: 2, mobile: true,
  });

  const settings = JSON.stringify({
    CurrentDevice: { Name: 'Schlafzimmer', Address: DEVICE },
    KnownDevices: [
      { Name: 'Schlafzimmer', Address: DEVICE },
      { Name: 'Terrasse', Address: '192.168.1.153' },
    ],
  });

  for (const route of routes) {
    // Seed on the app's own origin first, then load the route.
    await send('Page.navigate', { url: `${ORIGIN}/` });
    await new Promise((r) => setTimeout(r, 1500));
    await send('Runtime.evaluate', {
      expression: `localStorage.setItem('CapacitorStorage.settings-new', ${JSON.stringify(settings)})`,
    });
    await send('Page.navigate', { url: `${ORIGIN}${route}` });
    await new Promise((r) => setTimeout(r, 4000));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const name = `${OUT}/${route.replace(/\//g, '_').replace(/^_/, '')}-${SCHEME}.png`;
    fs.writeFileSync(name, Buffer.from(shot.data, 'base64'));
    console.log('wrote', name);
  }
  ws.close();
})().catch((e) => { console.error(e); process.exit(1); });
