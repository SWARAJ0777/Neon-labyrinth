import test from 'node:test';
import assert from 'node:assert/strict';
import { GridMover } from '../src/js/game/player.js';

test('GridMover interpolates a step and reports arrival once', () => {
  const mover = new GridMover(1, 1, { stepDuration: 0.1 });
  assert.equal(mover.tryStart(1, 0), true);
  assert.equal(mover.isMoving, true);
  assert.equal(mover.tryStart(0, 1), false, 'cannot start a second step mid-move');

  assert.equal(mover.update(0.05), null);
  assert.ok(mover.renderX > 1 && mover.renderX < 2);
  assert.equal(mover.renderY, 1);

  const arrival = mover.update(0.05);
  assert.deepEqual(arrival, { from: { x: 1, y: 1 }, to: { x: 2, y: 1 } });
  assert.equal(mover.cellX, 2);
  assert.equal(mover.cellY, 1);
  assert.equal(mover.isMoving, false);
  assert.equal(mover.update(0.2), null, 'arrival must only fire once');
  assert.deepEqual(mover.facing, { x: 1, y: 0 });
  assert.equal(mover.steps, 1);
});

test('large delta times complete a step without overshooting', () => {
  const mover = new GridMover(0, 0, { stepDuration: 0.1 });
  mover.tryStart(0, 1);
  const arrival = mover.update(5);
  assert.deepEqual(arrival.to, { x: 0, y: 1 });
  assert.equal(mover.cellX, 0);
  assert.equal(mover.cellY, 1);
  assert.deepEqual(mover.position, { x: 0, y: 1 });
});

test('snapTo and cancelStep reset interpolation state', () => {
  const mover = new GridMover(2, 2);
  mover.tryStart(-1, 0);
  mover.update(0.02);
  mover.cancelStep();
  assert.equal(mover.isMoving, false);
  assert.deepEqual(mover.position, { x: 2, y: 2 });
  assert.equal(mover.cellX, 2);

  mover.snapTo(5, 7);
  assert.deepEqual(mover.position, { x: 5, y: 7 });
  assert.equal(mover.cellX, 5);
  assert.equal(mover.cellY, 7);

  mover.reset(1, 1);
  assert.deepEqual(mover.facing, { x: 1, y: 0 });
  assert.equal(mover.steps, 0);
});

test('step duration is clamped to a safe range', () => {
  const mover = new GridMover(0, 0);
  mover.setStepDuration(0);
  assert.ok(mover.stepDuration >= 0.03);
  mover.setStepDuration(10);
  assert.ok(mover.stepDuration <= 0.6);
  assert.equal(mover.tryStart(0, 0), false);
});
