import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountFor } from './clerk-middleware.js';

test('a listed second login opens the main account', () => {
  assert.equal(accountFor('user_b', 'user_b:user_a'), 'user_a');
  assert.equal(accountFor('user_c', ' user_b:user_a , user_c : user_a '), 'user_a');
});

test('anyone else stays themselves', () => {
  assert.equal(accountFor('user_x', 'user_b:user_a'), 'user_x');
  assert.equal(accountFor('user_a', 'user_b:user_a'), 'user_a'); // one way only
  assert.equal(accountFor('user_b', ''), 'user_b');
  assert.equal(accountFor('user_b', 'user_b,user_b:,:user_a'), 'user_b'); // half-written entries are ignored
});
