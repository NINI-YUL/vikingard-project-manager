import test from 'node:test';
import assert from 'node:assert/strict';
import {manualFixture} from './manual-notifications-fixture.mjs';
import {adminSummaryReadiness} from '../scripts/admin-summary-readiness.mjs';

test('管理员接入检查读取隔离数据库，不写业务记录，按企业限制收件人',
  {skip:!process.env.VIKINGPM_TEST_CONFIG},async t=>{
    const f=await manualFixture();t.after(f.cleanup);
    const counts=async()=>(await f.pool.query(`SELECT
      (SELECT count(*) FROM notification_jobs) AS notifications,
      (SELECT count(*) FROM collection_requests) AS rounds,
      (SELECT count(*) FROM collection_escalations) AS summaries,
      (SELECT count(*) FROM audit_events) AS audits`)).rows[0];
    const before=await counts();
    const config={dingtalk:{corpId:'fake'},notifications:{}};
    const options={provider:{},fetchImpl:()=>{throw Error('Network must not be called');}};
    const result=await adminSummaryReadiness(f.pool,config,options);
    assert.deepEqual(result.recipients,[{display_name:'隔离所有者',role:'owner'}]);
    assert.equal(result.pendingRounds,0);assert.deepEqual(result.batches,[]);
    assert.equal(result.providerImplemented,false);assert.equal(result.readyForRealSend,false);
    assert.deepEqual(await counts(),before);
    const other=await adminSummaryReadiness(f.pool,{...config,dingtalk:{corpId:'other_fake'}},options);
    assert.deepEqual(other.recipients,[]);assert.deepEqual(other.batches,[]);assert.equal(other.pendingRounds,0);
    assert.deepEqual(await counts(),before);
  });
