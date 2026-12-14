const assert = require('node:assert/strict');
const { test } = require('node:test');
const { appendTail, baselineFor } = require('../static/portfolio/me.js');
const sample = (n, coverageKey = 'all') => ({ at: 60000 * n, coverageKey });

test('tail refresh finalizes the last minute and reloads if a sample is missing', () => {
  const points = [sample(1), sample(2), sample(3)];
  const final = sample(3.5);
  const next = sample(4);
  assert.deepEqual(appendTail(points, { count: 4, points: [final, next] }),
    [points[0], points[1], final, next]);
  assert.equal(appendTail(points, { count: 6, points: [sample(5), sample(6)] }), null);
  assert.deepEqual(appendTail(points, { count: 0, points: [] }), []);
});

test('baseline stays within selected coverage and precedes the cursor', () => {
  const points = [sample(1), sample(2, 'partial'), sample(3), sample(4, 'partial'), sample(5)];
  assert.equal(baselineFor(points, points[0]), null);
  assert.equal(baselineFor(points, points[1]), null);
  assert.equal(baselineFor(points, points[3]), points[1]);
  assert.equal(baselineFor(points, points[4], points[2].at), points[2]);
  assert.equal(baselineFor(points, points[2], points[4].at), points[0]);
  assert.equal(baselineFor(points, points[2], points[1].at), points[0]);
  assert.equal(baselineFor(points, sample(6, null)), null);
});
