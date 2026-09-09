import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';

import { classifyDeviceError, describeDeviceError } from './device-error';

describe('classifyDeviceError', () => {
  // Angular collapses every transport failure into status 0, so this is the
  // case a user hits most: device unplugged, phone on the wrong network, or an
  // address that no longer belongs to the device.
  it('treats a status 0 response as unreachable and names the device', () => {
    const error = classifyDeviceError(
      new HttpErrorResponse({ status: 0, url: 'http://192.168.1.142/api/led' }),
      'getLedStatus',
      'Schlafzimmer',
    );

    expect(error.kind).toBe('unreachable');
    expect(error.message).toContain('Schlafzimmer');
    expect(error.action).toBeDefined();
  });

  it('treats an rxjs timeout as unreachable rather than unreadable', () => {
    const error = classifyDeviceError(new TimeoutError(), 'getDeviceSettings', 'Terrasse');

    expect(error.kind).toBe('unreachable');
    expect(error.message).toContain('Terrasse');
  });

  it('falls back to a generic subject when the device has no name', () => {
    const error = classifyDeviceError(new HttpErrorResponse({ status: 0 }), 'getLedStatus');

    expect(error.message).toContain('the device');
  });

  // A 401 is the one failure with a precise remedy, so it must not be lumped
  // in with "not answering" — the device is right there, it just wants a token.
  it('separates an unauthorized answer from an unreachable device', () => {
    const error = classifyDeviceError(
      new HttpErrorResponse({ status: 401, error: { Message: 'Error: unauthorized' } }),
      'applyDeviceSettings',
      'Schlafzimmer',
    );

    expect(error.kind).toBe('unauthorized');
    expect(error.action).toContain('API token');
  });

  // The firmware refuses a bad alarm time with the weekday and the offending
  // value. That reason is the whole point of showing the error at all.
  it('surfaces the firmware reason for a rejected write', () => {
    const error = classifyDeviceError(
      new HttpErrorResponse({
        status: 400,
        error: { Message: 'Error: Monday: Invalid alarm time: 25:99' },
      }),
      'applyDeviceSettings',
      'Schlafzimmer',
      { writes: true },
    );

    expect(error.kind).toBe('rejected');
    expect(error.detail).toBe('Monday: Invalid alarm time: 25:99');
    expect(error.message).toContain('Monday: Invalid alarm time: 25:99');
    // With a concrete reason there is nothing generic worth adding.
    expect(error.action).toBeUndefined();
  });

  // A read cannot have "the change" refused, and there are no values to
  // re-check either: the alarm screen's own status request used to say both.
  it('words a refused read as a request, without a values nudge', () => {
    const error = classifyDeviceError(
      new HttpErrorResponse({ status: 404 }),
      'Get Status',
      'PaddyLight',
    );

    expect(error.kind).toBe('rejected');
    expect(error.message).toBe('PaddyLight refused the request.');
    expect(error.action).toBeUndefined();
  });

  it('words a refused write as a change, and says what to do about it', () => {
    const error = classifyDeviceError(
      new HttpErrorResponse({ status: 400 }),
      'applyDeviceSettings',
      'PaddyLight',
      { writes: true },
    );

    expect(error.message).toBe('PaddyLight rejected the change.');
    expect(error.action).toContain('values you entered');
  });

  // Older firmware, and the LED routes, hand back a JSON string rather than a
  // parsed object.
  it('reads the firmware reason out of a string body', () => {
    const error = classifyDeviceError(
      new HttpErrorResponse({ status: 400, error: '{"Message":"Error: No input received"}' }),
      'saveStatus',
    );

    expect(error.detail).toBe('No input received');
  });

  it('ignores an HTML error page instead of quoting markup at the user', () => {
    const error = classifyDeviceError(
      new HttpErrorResponse({ status: 404, error: '<html><body>Not found</body></html>' }),
      'saveStatus',
    );

    expect(error.detail).toBeUndefined();
    expect(error.message).not.toContain('<');
  });

  it('reports a 5xx as a device-side problem', () => {
    const error = classifyDeviceError(new HttpErrorResponse({ status: 500 }), 'restartDevice');

    expect(error.kind).toBe('device-error');
  });

  it('classifies a non-HTTP rejection as unreadable', () => {
    const error = classifyDeviceError(new Error('boom'), 'getLedStatus');

    expect(error.kind).toBe('malformed');
  });

  // The whole point of this module: no message may leak transport jargon,
  // because that is exactly what the old toast did.
  it('never produces a message containing transport jargon', () => {
    const cases: unknown[] = [
      new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' }),
      new HttpErrorResponse({ status: 401 }),
      new HttpErrorResponse({ status: 400, error: { Message: 'Error: bad' } }),
      new HttpErrorResponse({ status: 500 }),
      new TimeoutError(),
      new Error('boom'),
    ];

    for (const candidate of cases) {
      const text = describeDeviceError(classifyDeviceError(candidate, 'op', 'Lamp'));
      expect(text).not.toContain('Http failure response');
      expect(text).not.toContain('http://');
      expect(text).not.toContain('Unknown Error');
    }
  });
});
