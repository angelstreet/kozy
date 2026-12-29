import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthlyCashflow } from './cashflow';

test('empty monthly income with costs or a loan gives no cash flow figure', () => {
  assert.equal(monthlyCashflow(0, 300, 1630), 'missing-income');
  assert.equal(monthlyCashflow(undefined, 300, 0), 'missing-income');
  assert.equal(monthlyCashflow(null, null, 650), 'missing-income');
});

test('with income set, cash flow is shown even when negative', () => {
  assert.equal(monthlyCashflow(1200, 300, 650), 250);
  assert.equal(monthlyCashflow(500, 300, 650), -450);
});

test('nothing filled in', () => {
  assert.equal(monthlyCashflow(0, 0, 0), 'empty');
});
