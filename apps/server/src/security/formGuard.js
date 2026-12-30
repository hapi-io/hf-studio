import { ENV } from '../config/env.js';
import {
  AppHttpError,
  verifyFormTimingToken,
} from './crypto.js';
import { recordAuditLog } from '../services/auditService.js';

export function assertPlainObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppHttpError(400, 'Malformed submission payload.', 'MALFORMED_PAYLOAD');
  }
}

export function assertAllowedBodyFields(body, allowedFields) {
  assertPlainObjectBody(body);
  const allowedSet = new Set(allowedFields);
  for (const key of Object.keys(body)) {
    if (!allowedSet.has(key)) {
      throw new AppHttpError(400, 'Malformed submission payload.', 'UNEXPECTED_FIELD');
    }
  }
}

export function assertPublicFormGuards(body, {
  purpose,
  allowedFields,
  honeypotField,
} = {}) {
  assertAllowedBodyFields(body, allowedFields);

  if (honeypotField && Object.prototype.hasOwnProperty.call(body, honeypotField)) {
    const trapVal = body[honeypotField];
    if (typeof trapVal !== 'string' || trapVal.trim() !== '') {
      recordAuditLog({
        action: 'spam_blocked',
        details: { purpose, reason: 'honeypot' },
      });
      throw new AppHttpError(400, 'Unable to process your submission. Please try again.', 'SPAM_REJECTED');
    }
  }

  const timingCheck = verifyFormTimingToken(body._formToken, purpose, {
    minAgeMs: ENV.PUBLIC_FORM_MIN_SUBMIT_MS,
  });

  if (!timingCheck.valid) {
    recordAuditLog({
      action: 'spam_blocked',
      details: { purpose, reason: `timing_${timingCheck.reason}` },
    });
    if (timingCheck.reason === 'too_fast') {
      throw new AppHttpError(
        429,
        'Please wait a moment before submitting the form.',
        'SUBMISSION_TOO_FAST',
      );
    }
    throw new AppHttpError(
      400,
      'Your form session expired or could not be verified. Please try again.',
      'INVALID_FORM_TOKEN',
    );
  }
}
