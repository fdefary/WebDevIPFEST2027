import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paymentState, emailState, registeredAt, sortTeams, filterTeams } from '../src/shared/team-filters.js';

const at = (iso) => ({ toDate: () => new Date(iso) });
const teams = [
  { id: 'b', teamName: 'Bravo', payment_status: 'verified', join_on: at('2026-11-20T10:00:00Z'), leader: { firstName: 'Budi', email: 'budi@x.id' } },
  { id: 'a', teamName: 'alpha', payment_status: 'pending_verification', join_on: at('2026-11-02T08:00:00Z'), leader: { firstName: 'Ana' } },
  { id: 'c', teamName: 'Charlie', payment_status: 'unpaid', leader: { firstName: 'Caca' }, members: [{ firstName: 'Dodi' }] },
  { id: 'd', teamName: 'Delta', payment_status: 'rejected', join_on: at('2026-12-01T00:00:00Z'), leader: { firstName: 'Dina' } }
];
const ids = (list) => list.map((t) => t.id).join('');

test('collapses payment statuses into verified, pending and rejected', () => {
  assert.equal(paymentState('verified'), 'verified');
  assert.equal(paymentState(' Paid '), 'verified');
  for (const raw of ['unpaid', 'pending_verification', '', null, 'something']) assert.equal(paymentState(raw), 'pending');
  assert.equal(paymentState('rejected'), 'rejected');
});

test('reads leader email state, null while loading', () => {
  assert.equal(emailState(undefined), null);
  assert.equal(emailState({ exists: false }), 'no-account');
  assert.equal(emailState({ exists: true, emailVerified: true }), 'verified');
  assert.equal(emailState({ exists: true, emailVerified: false }), 'unverified');
});

test('reads registration time from Timestamps, plain objects and dates', () => {
  assert.equal(registeredAt(teams[0]), Date.parse('2026-11-20T10:00:00Z'));
  assert.equal(registeredAt({ join_on: { seconds: 10 } }), 10000);
  assert.equal(registeredAt({}), null);
  assert.equal(registeredAt({ join_on: 'not a date' }), null);
});

test('sorts by name, earliest or latest registration, undated teams last', () => {
  assert.equal(ids(sortTeams(teams, 'name')), 'abcd');
  assert.equal(ids(sortTeams(teams, 'oldest')), 'abdc');
  assert.equal(ids(sortTeams(teams, 'newest')), 'dbac');
  assert.equal(ids(teams), 'bacd', 'does not reorder the input');
});

test('combines search, payment and email filters', () => {
  const status = { a: { exists: true, emailVerified: true }, b: { exists: true, emailVerified: false }, c: { exists: false } };
  const of = (team) => status[team.id];
  assert.equal(ids(filterTeams(teams, {}, of)), 'bacd');
  assert.equal(ids(filterTeams(teams, { query: 'dodi' }, of)), 'c');
  assert.equal(ids(filterTeams(teams, { payment: 'verified' }, of)), 'b');
  assert.equal(ids(filterTeams(teams, { payment: 'pending' }, of)), 'ac');
  assert.equal(ids(filterTeams(teams, { email: 'verified' }, of)), 'a');
  assert.equal(ids(filterTeams(teams, { email: 'no-account' }, of)), 'c');
  assert.equal(ids(filterTeams(teams, { email: 'unverified', payment: 'verified', query: 'budi' }, of)), 'b');
});
