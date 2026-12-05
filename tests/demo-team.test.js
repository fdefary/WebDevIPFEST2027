import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDemoTeam, withoutDemoTeams } from '../src/shared/demo-team.js';

test('only teams flagged isDemo: true are demo teams', () => {
  assert.equal(isDemoTeam({ isDemo: true }), true);
  for (const data of [{}, { isDemo: false }, { isDemo: 'true' }, null, undefined]) {
    assert.equal(isDemoTeam(data), false);
  }
});

test('drops demo teams from plain objects and Firestore snapshots', () => {
  const real = { teamName: 'Real' };
  const demo = { teamName: '[DEMO]', isDemo: true };
  assert.deepEqual(withoutDemoTeams([real, demo]), [real]);
  const snap = (data) => ({ data: () => data });
  const kept = withoutDemoTeams([snap(demo), snap(real)]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].data().teamName, 'Real');
});
