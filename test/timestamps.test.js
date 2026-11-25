import test from 'node:test';
import assert from 'node:assert/strict';
import { singaporeFilenameTimestamp, singaporeIsoTimestamp, singaporeLogTimestamp } from '../src/timestamps.js';

test('formats a known UTC instant in Singapore time', () => {
  const instant = '2026-06-15T04:05:06.789Z';
  assert.equal(singaporeLogTimestamp(instant), '2026-06-15 12:05:06 SGT');
  assert.equal(singaporeIsoTimestamp(instant), '2026-06-15T12:05:06.789+08:00');
  assert.equal(singaporeFilenameTimestamp(instant), '2026-06-15_12-05-06_SGT');
});

test('crosses midnight from UTC into the next Singapore date', () => {
  const instant = '2026-01-01T16:30:45.000Z';
  assert.equal(singaporeLogTimestamp(instant), '2026-01-02 00:30:45 SGT');
  assert.equal(singaporeIsoTimestamp(instant), '2026-01-02T00:30:45.000+08:00');
  assert.equal(singaporeFilenameTimestamp(instant), '2026-01-02_00-30-45_SGT');
});
