// Checks the app's device API model against ../enlightened-protocol (or
// $ENLIGHTENED_PROTOCOL_DIR): every config key the app models or edits must
// exist in the device's config schema, and the app must know exactly the
// firmware features the status schema allows. Skips when the protocol
// checkout is absent.
//
//   npm run check:protocol
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const protocol = process.env.ENLIGHTENED_PROTOCOL_DIR ?? path.join(root, '..', 'enlightened-protocol');
const configSchemaFile = path.join(protocol, 'schemas', 'device-api', 'config.schema.json');
if (!fs.existsSync(configSchemaFile)) {
  console.log(`SKIP: no protocol checkout at ${protocol}`);
  process.exit(0);
}

const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const configKeys = new Set(Object.keys(JSON.parse(fs.readFileSync(configSchemaFile, 'utf8')).properties));
const statusSchema = JSON.parse(
  fs.readFileSync(path.join(protocol, 'schemas', 'device-api', 'status.schema.json'), 'utf8'));
const schemaFeatures = new Set(statusSchema.properties.Features.items.enum);

const failures = [];

// DeviceSettings in settings.ts: one `Key?: type;` per line.
const settings = read('src/app/settings.ts');
const block = settings.slice(settings.indexOf('export interface DeviceSettings'));
const modelled = [...block.slice(0, block.indexOf('\n}')).matchAll(/^\s{2}(\w+)\??:/gm)]
  .map((match) => match[1])
  .filter((key) => key !== 'RestartRequired'); // write responses only
for (const key of modelled) {
  if (!configKeys.has(key)) failures.push(`DeviceSettings.${key} is not a device config key`);
}
for (const key of configKeys) {
  if (!modelled.includes(key)) failures.push(`device config key ${key} is missing from DeviceSettings`);
}

// Editable fields in device-fields.ts.
for (const [, key] of read('src/app/settings-view/device-fields.ts').matchAll(/key: '(\w+)'/g)) {
  if (!configKeys.has(key)) failures.push(`device-fields.ts edits unknown key ${key}`);
}

// The DeviceFeature union in device-status.ts.
const union = read('src/app/adapters/device-status.ts').match(/export type DeviceFeature = ([^;]+);/);
const appFeatures = new Set(union ? [...union[1].matchAll(/'(\w+)'/g)].map((match) => match[1]) : []);
for (const feature of schemaFeatures) {
  if (!appFeatures.has(feature)) failures.push(`DeviceFeature lacks '${feature}'`);
}
for (const feature of appFeatures) {
  if (!schemaFeatures.has(feature)) failures.push(`DeviceFeature has '${feature}', which the firmware never reports`);
}

if (failures.length > 0) {
  failures.forEach((failure) => console.error(`FAIL: ${failure}`));
  process.exit(1);
}
console.log(`PASS: ${modelled.length} config keys and ${appFeatures.size} features match ${protocol}`);
