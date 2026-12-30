import test from 'node:test';
import assert from 'node:assert/strict';
import { poolFor } from '../app/database.mjs';
import { readJson } from '../app/config.mjs';

test('空闲连接被重置时只记录固定提示，下一次查询使用新连接', {skip: !process.env.VIKINGPM_TEST_CONFIG}, async t => {
  const db = readJson(process.env.VIKINGPM_TEST_CONFIG);
  assert.equal(db.host, '127.0.0.1');
  assert.equal(db.database, 'vikingpm_p01p02_test');
  const pool = poolFor(db);
  t.after(() => pool.end());
  const log = t.mock.method(console, 'error', () => {});
  const client = await pool.connect();
  client.release();
  client.emit('error', Object.assign(new Error('fake private detail'), {code:'ECONNRESET'}));
  assert.equal(pool.totalCount, 0);
  assert.deepEqual(log.mock.calls.map(c => c.arguments), [['数据库空闲连接已断开，后续查询将重新连接']]);
  assert.equal((await pool.query('SELECT 1 AS ok')).rows[0].ok, 1);
  await assert.rejects(pool.query('SELECT 1/0'), {code:'22012'});
});
