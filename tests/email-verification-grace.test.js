import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { emailVerificationRequired, EMAIL_VERIFICATION_GRACE_END, RESEND_WAIT_SECONDS, verificationErrorMessage, verificationSentMessage } from '../src/shared/email-verification.js';

test('unverified delegates may sign in until 23:59 WIB on December 13, 2026', () => {
  assert.equal(emailVerificationRequired(new Date('2026-11-12T10:00:00+07:00')), false);
  assert.equal(emailVerificationRequired(new Date('2026-12-13T23:59:59.999+07:00')), false);
});

test('the exam server uses the same date as the browser', () => {
  const server = readFileSync('functions/src/exam/service.js', 'utf8').match(/EMAIL_VERIFICATION_REQUIRED_FROM_MS = Date\.parse\('([^']+)'\)/)
  assert.ok(server, 'the server constant exists')
  assert.equal(Date.parse(server[1]), EMAIL_VERIFICATION_GRACE_END);
});

test('email verification is required again from December 14, 2026 WIB', () => {
  assert.equal(emailVerificationRequired(new Date('2026-12-14T00:00:00+07:00')), true);
  assert.equal(emailVerificationRequired(new Date('2027-01-05T12:00:00+07:00')), true);
});

test('verification email messages explain where to look and how long to wait', () => {
  assert.equal(RESEND_WAIT_SECONDS, 30);
  const sent = verificationSentMessage('team@example.com');
  assert.match(sent, /team@example\.com/);
  assert.match(sent, /Inbox/);
  assert.match(sent, /Spam/);
  assert.match(verificationErrorMessage({ code: 'auth/too-many-requests' }), /wait 30 seconds/);
  assert.match(verificationErrorMessage({ code: 'auth/quota-exceeded' }), /daily email limit/);
  assert.match(verificationErrorMessage({ code: 'auth/network-request-failed' }), /contact the committee/);
});
