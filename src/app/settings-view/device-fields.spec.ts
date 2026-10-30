import { FieldDef, FIELD_GROUPS } from './device-fields';

describe('device fields', () => {
  const fields = FIELD_GROUPS.reduce<FieldDef[]>((all, group) => all.concat(group.fields), []);

  it('marks every password field with the flag that says one is stored', () => {
    for (const field of fields.filter((f) => f.type === 'password')) {
      expect(field.secretFlag).withContext(field.key).toBeDefined();
    }
  });

  it('offers the ingest token go-iotedge can require', () => {
    const field = fields.find((f) => f.key === 'IngestToken');
    expect(field).toBeDefined();
    expect(field?.type).toBe('password');
    expect(field?.secretFlag).toBe('HasIngestToken');
  });

  it('offers every display setting the firmware stores', () => {
    const keys = fields.map((f) => f.key);
    for (const key of ['DisplayType', 'DisplaySCK', 'DisplayMOSI', 'DisplayCS', 'DisplayDC',
      'DisplayBacklight', 'DisplayRotation', 'DisplayMode', 'DisplayBrightness',
      'DisplayNightBrightness', 'DisplayNightFrom', 'DisplayNightTo', 'DisplaySunrise']) {
      expect(keys).withContext(key).toContain(key as FieldDef['key']);
    }
  });
});
