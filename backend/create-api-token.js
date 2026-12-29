#!/usr/bin/env node
// Usage: node create-api-token.js <owner's user id>. The token opens that owner's homes only.
import db from './dist/db.js';
import crypto from 'crypto';

const userId = process.argv[2];
if (!userId) {
  console.error('Usage: node create-api-token.js <user id>');
  process.exit(1);
}

const token = crypto.randomBytes(32).toString('hex');
await db.execute({
  sql: 'INSERT INTO api_token (token, name, user_id) VALUES (?, ?, ?)',
  args: [token, 'konto-integration', userId]
});

console.log('✅ API token created for Konto:');
console.log(token);
