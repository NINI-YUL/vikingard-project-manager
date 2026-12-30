import { readFileSync, writeFileSync, mkdirSync, copyFileSync, renameSync, statSync, constants, unlinkSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join, isAbsolute, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { poolFor, digest } from '../app/database.mjs';
import { readdirSync } from 'node:fs';

const destination = String.raw`\\fs.dianchu.cc\DC\产品中心\产品四部\维京\11.pm备份`;
const home = process.env.VIKINGPM_HOME ?? 'F:/VikingPM';
const tools = join(home,'runtime','pgsql','bin');
const staging = join(home,'backup-staging');
function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
export function checksum(file) { return sha256(readFileSync(file)); }
function run(tool, args, password) {
  return new Promise((resolve, reject) => {
    const child = spawn(join(tools,tool + '.exe'), args, { windowsHide: true, env: { ...process.env, PGPASSWORD: password, PGCONNECT_TIMEOUT: '10' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let warnings = false;
    child.stderr.on('data', () => { warnings = true; });
    child.on('error', () => reject(new Error('数据库工具未执行')));
    child.on('close', code => code === 0 && !warnings ? resolve() : reject(new Error('数据库工具未完成或存在警告')));
  });
}
export async function fingerprint(client) {
  const tables = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows;
  const result = {};
  for (const { tablename } of tables) {
    if (!/^[a-z_]+$/.test(tablename)) throw new Error('不支持的表标识');
    if (['login_sessions', 'oauth_requests'].includes(tablename)) continue;
    const rows = (await client.query(`SELECT to_jsonb(t) AS value FROM public."${tablename}" t`)).rows;
    const canonical = rows.map(row => JSON.stringify(row.value)).sort();
    result[tablename] = { count: rows.length, sha256: createHash('sha256').update(JSON.stringify(canonical)).digest('hex') };
  }
  return result;
}
async function backup(target = destination) {
  let admin, source, restored, snapshotClient;
  let stage = '准备';
  const id = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z') + '-' + randomBytes(3).toString('hex');
  const restoreDb = 'vikingpm_restore_' + id.toLowerCase().replace(/[^a-z0-9]/g, '_');
  const base = 'vikingpm-' + id;
  const local = join(staging, base + '.dump');
  try {
    if (!isAbsolute(home) || !isAbsolute(target) || (process.env.VIKINGPM_HOME && !process.env.VIKINGPM_BACKUP_DIR)) throw 0;
    mkdirSync(staging, {recursive:true});
    const password = readFileSync(join(home,'security','postgres-admin.password'), 'utf8').trim();
    const connection = { host: '127.0.0.1', port: 55432, user: 'vikingpm_admin', password };
    admin = poolFor({ ...connection, database: 'postgres' });
    await admin.query('SELECT 1');
    await checkCluster(admin);
    mkdirSync(target, { recursive: true });
    source = poolFor({ ...connection, database: 'vikingpm' });
    snapshotClient = await source.connect();
    await snapshotClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot = (await snapshotClient.query('SELECT pg_export_snapshot() AS id')).rows[0].id;
    const expected = await fingerprint(snapshotClient);
    const common = ['--host=127.0.0.1', '--port=55432', '--username=vikingpm_admin', '--no-password'];
    stage = '本机备份';
    await run('pg_dump', [...common, '--dbname=vikingpm', '--format=custom', '--no-owner', '--exclude-table-data=public.login_sessions', '--exclude-table-data=public.oauth_requests', '--snapshot=' + snapshot, '--file=' + local], password);
    await snapshotClient.query('COMMIT'); snapshotClient.release(); snapshotClient = null;
    stage = '隔离恢复';
    if (!/^vikingpm_restore_[a-z0-9_]+$/.test(restoreDb)) throw 0;
    await admin.query(`CREATE DATABASE "${restoreDb}" OWNER vikingpm_migrator`);
    await admin.query(`REVOKE ALL ON DATABASE "${restoreDb}" FROM PUBLIC`);
    await run('pg_restore', [...common, '--dbname=' + restoreDb, '--role=vikingpm_migrator', '--no-owner', '--single-transaction', '--exit-on-error', local], password);
    restored = poolFor({ ...connection, database: restoreDb });
    const actual = await fingerprint(restored);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('恢复数据比对不一致');
    const transient = (await restored.query('SELECT (SELECT count(*)::int FROM login_sessions) sessions,(SELECT count(*)::int FROM oauth_requests) requests')).rows[0];
    if (transient.sessions || transient.requests) throw new Error('恢复库不应保留登录状态');
    stage = '共享盘复制';
    const localHash = checksum(local);
    const partial = join(target, base + '.dump.partial');
    const remote = join(target, base + '.dump');
    copyFileSync(local, partial, constants.COPYFILE_EXCL);
    if (checksum(partial) !== localHash) throw new Error('共享盘备份校验不一致');
    renameSync(partial, remote);
    const report = { createdAt: new Date().toISOString(), sourceDatabase: 'vikingpm', format: 'pg_dump custom', backupFile: base + '.dump', bytes: statSync(local).size, sha256: localHash, restoreVerified: true, restoreDatabase: restoreDb, exactSnapshotRowsMatched: true, tablesVerified: Object.keys(actual).length, loginSessionsExcluded: true, oauthRequestsExcluded: true, databaseRolesAndCredentialsIncluded: false, scheduledInvocation: process.env.VIKINGPM_SCHEDULED_BACKUP === '1', localFile: local, sharedFile: remote };
    report.tables = expected;
    writeFileSync(join(staging, base + '.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
    writeFileSync(join(target, base + '.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
    // Remove only this invocation's fresh restore sandbox after both backup copies were verified.
    stage = '清理本次恢复测试库';
    await restored.end(); restored = null;
    await admin.query(`DROP DATABASE "${restoreDb}"`);
    report.restoreDatabaseRetained = false;
    writeFileSync(join(staging, base + '.json'), JSON.stringify(report, null, 2));
    writeFileSync(join(target, base + '.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } catch {
    console.error('备份未完成，阶段：' + stage + '；保留既有备份，不覆盖或删除业务库，不输出原始异常');
    process.exitCode = 1;
  } finally {
    if (snapshotClient) { await snapshotClient.query('ROLLBACK').catch(() => {}); snapshotClient.release(); }
    await Promise.allSettled([admin?.end(), source?.end(), restored?.end()]);
  }
}
export async function checkCluster(pool) {
  const dir = (await pool.query('SHOW data_directory')).rows[0].data_directory;
  if (!isAbsolute(home) || join(dir).toLowerCase() !== join(home,'data','postgres').toLowerCase()) throw new Error('数据库目录不匹配');
}

export function verifiedDump(manifest, trustedHash) {
  if (!isAbsolute(manifest) || !/^[a-f0-9]{64}$/.test(trustedHash ?? '')) throw new Error('清单未验证');
  const bytes=readFileSync(manifest);
  if (sha256(bytes)!==trustedHash) throw new Error('清单未验证');
  const report = JSON.parse(bytes.toString('utf8'));
  if (report.sourceDatabase !== 'vikingpm' || report.restoreDatabaseRetained !== false ||
      !report.exactSnapshotRowsMatched || !report.restoreVerified || !report.tables?.schema_migrations ||
      !/^vikingpm-[\dTZ]+-[a-f0-9]{6}\.dump$/.test(report.backupFile) ||
      basename(manifest,'.json') !== basename(report.backupFile,'.dump')) throw new Error('无效的迁移清单');
  const dump = join(dirname(manifest),report.backupFile);
  if (statSync(dump).size !== report.bytes || checksum(dump) !== report.sha256) throw new Error('备份校验失败');
  return {dump,report};
}

export async function verifyMigrations(pool) {
  const dir=new URL('../migrations/',import.meta.url);
  const files=readdirSync(dir).filter(name=>/^\d{3}-[a-z-]+\.sql$/.test(name)).sort();
  const {rows}=await pool.query('SELECT name,checksum FROM schema_migrations ORDER BY name');
  if(!files.length || rows.length!==files.length || files.some((name,i)=>
    rows[i].name!==name || rows[i].checksum!==digest(readFileSync(new URL(name,dir),'utf8'))))
    throw new Error('迁移历史与本地代码不一致');
}

export async function restoreNew(pool, password, manifest, trustedHash) {
  // Recheck after provisioning, before handing the protected local copy to pg_restore.
  const {dump,report} = verifiedDump(manifest,trustedHash);
  await checkCluster(pool);
  const local=join(home,'security','restore-'+randomBytes(12).toString('hex')+'.dump');
  copyFileSync(dump,local,constants.COPYFILE_EXCL);
  try {
    if(checksum(local)!==report.sha256) throw new Error('本机恢复副本校验失败');
    await pool.query('CREATE DATABASE vikingpm OWNER vikingpm_migrator');
    await pool.query('REVOKE ALL ON DATABASE vikingpm FROM PUBLIC');
    await run('pg_restore',['--host=127.0.0.1','--port=55432','--username=vikingpm_admin','--no-password',
      '--dbname=vikingpm','--role=vikingpm_migrator','--no-owner','--single-transaction','--exit-on-error',local],password);
  } finally { unlinkSync(local); }
  const restored = poolFor({host:'127.0.0.1',port:55432,user:'vikingpm_admin',database:'vikingpm',password});
  try {
    await verifyMigrations(restored);
    const actual = await fingerprint(restored);
    if (JSON.stringify(actual) !== JSON.stringify(report.tables) ||
        (await restored.query('SELECT 1 FROM login_sessions UNION ALL SELECT 1 FROM oauth_requests LIMIT 1')).rowCount) throw new Error('恢复验证失败');
  } finally { await restored.end(); }
  await pool.query('GRANT CONNECT ON DATABASE vikingpm TO vikingpm_app');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await backup(process.env.VIKINGPM_BACKUP_DIR);
