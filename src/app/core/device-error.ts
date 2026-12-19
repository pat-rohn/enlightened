import { HttpErrorResponse } from '@angular/common/http';

/**
 * Why an operation against a device failed.
 *
 * The distinction that matters to a user is not the HTTP status but what they
 * can do about it: is the device off/out of range, is the token wrong, or did
 * the device understand the request and refuse it?
 */
export type DeviceErrorKind =
  /** Nothing answered: timeout, refused connection, wrong address, device asleep. */
  | 'unreachable'
  /** The device answered 401 — no token stored, or the wrong one. */
  | 'unauthorized'
  /** The device understood the request and refused it, usually with a reason. */
  | 'rejected'
  /** The device failed while handling a valid request. */
  | 'device-error'
  /** The device answered successfully with something we could not read. */
  | 'malformed'
  /**
   * The device speaks a different version of the API than this build.
   *
   * Distinct from 'rejected': nothing is wrong with the request, and no amount
   * of retrying or re-checking values will help. The device needs new
   * firmware, and saying that beats surfacing a 404 from a route that was
   * removed and letting the user work it out.
   */
  | 'incompatible';

/** What the failed call was trying to do, for wording the sentence. */
export interface DeviceErrorContext {
  /** True when the call changed something on the device: a save, a button, a restart. */
  readonly writes?: boolean;
}

export interface DeviceError {
  readonly kind: DeviceErrorKind;
  /** One sentence, safe to show as-is. Never contains transport jargon. */
  readonly message: string;
  /** What to try next, when there is something concrete. */
  readonly action?: string;
  /** The firmware's own words, when it supplied any. */
  readonly detail?: string;
  readonly status?: number;
  /** The operation being attempted, for logs — not for display. */
  readonly operation: string;
}

/**
 * The firmware reports refusals as `{"Message": "Error: <reason>"}` — the
 * config routes build it directly, and the LED routes embed it in a full status
 * document. Pull the reason out and drop the redundant prefix.
 */
function firmwareMessage(body: unknown): string | undefined {
  if (body == null) return undefined;

  let parsed: unknown = body;
  if (typeof body === 'string') {
    const text = body.trim();
    if (text.length === 0) return undefined;
    try {
      parsed = JSON.parse(text);
    } catch {
      // A plain-text body (the /restart redirect page, say) is not a reason.
      return text.startsWith('<') ? undefined : text;
    }
  }

  const message = (parsed as { Message?: unknown })?.Message;
  if (typeof message !== 'string' || message.trim().length === 0) return undefined;

  return message.trim().replace(/^Error:\s*/i, '');
}

/** A timeout from `timeout()` is a failure to reach the device, not an HTTP status. */
function isTimeout(error: unknown): boolean {
  const name = (error as { name?: unknown })?.name;
  return name === 'TimeoutError';
}

/**
 * Turns whatever an HTTP call rejected with into something a user can act on.
 *
 * `deviceName` is woven into the sentence when known, because "Schlafzimmer
 * isn't answering" is a more useful thing to read than a bare failure.
 */
export function classifyDeviceError(
  error: unknown,
  operation: string,
  deviceName?: string,
  options: DeviceErrorContext = {},
): DeviceError {
  const subject = deviceName && deviceName.length > 0 ? deviceName : 'the device';

  if (isTimeout(error)) {
    return {
      kind: 'unreachable',
      message: `${subject} did not answer in time.`,
      action: 'Check that it is powered on and on the same network, then try again.',
      operation,
    };
  }

  if (!(error instanceof HttpErrorResponse)) {
    return {
      kind: 'malformed',
      message: `Could not read the answer from ${subject}.`,
      operation,
    };
  }

  const detail = firmwareMessage(error.error);

  // Angular reports every transport-level failure as status 0: no route to the
  // host, connection refused, DNS failure, or a device that vanished
  // mid-request. None of them mean the device said anything.
  if (error.status === 0) {
    return {
      kind: 'unreachable',
      message: `${subject} is not answering.`,
      action: 'Check that it is powered on and that you are on the same network.',
      status: 0,
      operation,
    };
  }

  if (error.status === 401 || error.status === 403) {
    return {
      kind: 'unauthorized',
      message: `${subject} refused the request because the API token does not match.`,
      action: 'Enter the device\'s API token in its settings.',
      detail,
      status: error.status,
      operation,
    };
  }

  if (error.status >= 500) {
    return {
      kind: 'device-error',
      message: `${subject} ran into a problem handling the request.`,
      action: 'Try again; if it keeps happening, restart the device.',
      detail,
      status: error.status,
      operation,
    };
  }

  if (error.status >= 400) {
    // Half the operations here only read, and telling someone their reading of
    // the alarm screen was "rejected as a change" sends them looking for an
    // edit they never made.
    const refusal = options.writes ? 'rejected the change' : 'refused the request';
    return {
      kind: 'rejected',
      // The firmware's reason is the useful part when there is one: it names
      // the field it refused, e.g. "Monday: Invalid alarm time: 25:99".
      message: detail ? `${subject} ${refusal}: ${detail}` : `${subject} ${refusal}.`,
      // There is nothing to re-check on a read, so the generic nudge is only
      // offered when the user actually sent values.
      action: !detail && options.writes ? 'Check the values you entered.' : undefined,
      detail,
      status: error.status,
      operation,
    };
  }

  return {
    kind: 'malformed',
    message: `Could not read the answer from ${subject}.`,
    detail,
    status: error.status,
    operation,
  };
}

/** The single line to show a user: the sentence, plus the next step if any. */
export function describeDeviceError(error: DeviceError): string {
  return error.action ? `${error.message} ${error.action}` : error.message;
}
