import {createTbSyncWorker,enqueueTbSync} from './tb-sync-jobs.mjs';
import {refreshAnomalies} from './anomalies.mjs';
import { loadConfig } from './config.mjs';
import { poolFor } from './database.mjs';
import { createTeambitionSource } from './teambition-source.mjs';
import {createPoller} from './sync-poller.mjs';
import { createApplication } from './server.mjs';
let pool, server, worker,historyWorker;
try {
  const config = loadConfig(); pool = poolFor(config.database);
  await pool.query('SELECT initialized FROM security_state WHERE id=1');
  await pool.query('SELECT 1 FROM source_bindings LIMIT 0');
  await pool.query('SELECT next_due_at FROM source_sync_states LIMIT 0');
  await pool.query('SELECT revision FROM management_state WHERE id=1');
  await pool.query('SELECT state FROM current_feedback LIMIT 0');
  await pool.query("SELECT 'forget_discarded_feedback(uuid,text[])'::regprocedure");
  await pool.query('SELECT status FROM notification_jobs LIMIT 0');
  await pool.query('SELECT id FROM actual_time_corrections LIMIT 0');
  await pool.query('SELECT manual_deletion FROM work_items LIMIT 0');
  await pool.query('SELECT position FROM people LIMIT 0');
  await pool.query('SELECT snapshot FROM anomaly_events LIMIT 0');
  await pool.query('SELECT current_status FROM tb_sync_jobs LIMIT 0');
  await pool.query('SELECT expected_stamp FROM tb_sync_items LIMIT 0');
  if(config.dingtalk?.corpId)await refreshAnomalies(pool,config.dingtalk.corpId);
  const source=config.teambition ? createTeambitionSource(config.teambition) : undefined;
  historyWorker=config.loginEnabled&&source?createTbSyncWorker(pool,source,{corpId:config.dingtalk.corpId,projectId:config.teambition.projectId,intervalSeconds:config.teambition.pollIntervalSeconds??900,onError:()=>console.error('历史同步任务暂未完成；进度保留，等待重试')}):undefined;
  worker=config.loginEnabled && config.teambition?.pollingEnabled ? createPoller(pool,source,{corpId:config.dingtalk.corpId,projectId:config.teambition.projectId,enqueueVersion:id=>enqueueTbSync(pool,null,[id],{automatic:true}),intervalSeconds:config.teambition.pollIntervalSeconds??900,onError:()=>console.error('后台同步暂未完成；保留上次成功数据并等待重试')}) : undefined;
  server = createApplication(pool,config,{source,syncProgress:Boolean(historyWorker)});
  server.on('error',() => { console.error('应用启动失败，请检查地址与配置'); pool.end().finally(() => process.exit(1)); });
  server.listen(config.port,config.host,() => {console.log(`VikingPM P07 已启动；登录${config.loginEnabled ? '已启用' : '未启用'}`);worker?.start();historyWorker?.start();});
  const stop = () => { void worker?.stop();void historyWorker?.stop();server.close(() => pool.end().then(() => process.exit(0))); setTimeout(() => process.exit(1),10000).unref(); };
  process.on('SIGTERM',stop); process.on('SIGINT',stop);
} catch {
  console.error('应用启动失败，请检查外部配置、数据库及迁移状态');
  await pool?.end().catch(() => {}); process.exitCode = 1;
}
