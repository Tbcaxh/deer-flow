// Run with Node >= 22.18: node --test frontend/tests/iterationBurndown.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iterationBurndown } from '../src/utils/iterationBurndown.ts';

const now = new Date(2026, 10, 12, 12);
const task = (patch = {}) => ({ created_at: '2026-11-10T09:00:00', completed_at: null, status: 'todo', ...patch });
const iteration = (patch = {}) => ({ id: 'i', name: 'Sprint', status: 'active', start: '2026-11-10', end: '2026-11-14', ...patch });
const chart = (i, tasks) => iterationBurndown(i, tasks, task => task.status === 'done', now);
function finite(result) {
  assert.ok(result);
  assert.doesNotMatch(result.idealPath + result.actualPath, /NaN|Infinity/);
  for (const point of [...result.actualPts, ...result.idealPts]) assert.ok(point.every(Number.isFinite));
  for (const tick of result.xTicks) assert.ok(Number.isFinite(result.x(tick.i)));
}

test('one-day iteration has finite coordinates and one visible actual/ideal point', () => {
  const result = chart(iteration({ start: '2026-11-12', end: '2026-11-12' }), [task()]);
  finite(result);
  assert.equal(result.points.length, 1);
  assert.equal(result.points[0].actual, 1);
  assert.equal(result.points[0].ideal, 1);
  assert.equal(result.actualPts.length, 1);
  assert.equal(result.idealPts.length, 1);
});

test('missing dates and missing creation dates fall back to today safely', () => {
  const result = chart(iteration({ start: '', end: '' }), [task({ created_at: '' })]);
  finite(result);
  assert.deepEqual(result.points.map(point => point.d), ['2026-11-12']);
});

test('counts task creation, completion, unknown completion and hides future actuals', () => {
  const result = chart(iteration(), [
    task(),
    task({ created_at: '2026-11-11T10:00:00', completed_at: '2026-11-12T08:00:00', status: 'done' }),
    task({ status: 'done' }),
  ]);
  finite(result);
  assert.deepEqual(result.points.map(point => point.actual), [2, 3, 1, null, null]);
  assert.equal(result.points[0].ideal, 3);
  assert.equal(result.points.at(-1).ideal, 0);
});

test('a known future completion date is not replaced with today', () => {
  const result = chart(iteration(), [task({ completed_at: '2026-11-13T12:00:00', status: 'done' })]);
  assert.equal(result.points.find(point => point.d === '2026-11-12').actual, 1);
});

test('completed timestamp works independently of current status', () => {
  const result = chart(iteration(), [task({ completed_at: '2026-11-11T12:00:00' })]);
  assert.deepEqual(result.points.map(point => point.actual), [1, 0, 0, null, null]);
});

test('future iteration without an end has finite coordinates and no actuals', () => {
  const result = chart(iteration({ start: '2026-11-20', end: '' }), [task()]);
  finite(result);
  assert.equal(result.actualPts.length, 0);
});

test('invalid or reversed ranges do not produce invalid SVG', () => {
  assert.equal(chart(iteration({ start: 'invalid', end: 'invalid' }), [task()]), null);
  finite(chart(iteration({ start: '2026-11-12', end: '2026-11-10' }), [task()]));
});

test('empty iteration and no selection render no chart', () => {
  assert.equal(chart(iteration(), []), null);
  assert.equal(chart(undefined, [task()]), null);
});

test('daily calendar iteration survives daylight saving changes', () => {
  const result = chart(iteration({ start: '2026-03-07', end: '2026-03-10' }), [task({ created_at: '2026-03-07' })]);
  assert.deepEqual(result.points.map(point => point.d), ['2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10']);
  finite(result);
});
