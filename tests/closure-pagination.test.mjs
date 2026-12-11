import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {lifecycleRecords} from '../app/version-lifecycle.mjs';
import {poolFor,migrate} from '../app/database.mjs';
import {readJson} from '../app/config.mjs';
import {bootstrap,establishSession} from '../app/security.mjs';
import {createApplication} from '../app/server.mjs';

test('closure list rejects invalid dates, search and unbounded pagination before querying',async()=>{
 const pool={connect(){throw new Error('Invalid query reached database');}};
 for(const options of [{page:0},{page:-1},{page:1.5},{page:1000001},{page:''},{page:'1 OR 1=1'},{pageSize:10},{pageSize:100},{pageSize:''},{search:'x'.repeat(201)},{search:null},{releaseFrom:'2026-02-30'},{releaseTo:'2026-11-01T00:00:00Z'},{releaseFrom:'2026-12-02',releaseTo:'2026-12-01'}])await assert.rejects(lifecycleRecords(pool,{id:'fake'},options),{status:400});
});

test('isolated PostgreSQL closure pagination filters real dates, searches literal names and preserves records and permissions',{skip:!process.env.VIKINGPM_TEST_CONFIG},async()=>{
 const database=readJson(process.env.VIKINGPM_TEST_CONFIG);assert.equal(database.database,'vikingpm_p01p02_test');assert.equal(database.host,'127.0.0.1');assert.equal(database.user,'vikingpm_migrator');
 const schema='closure_pages_'+randomBytes(7).toString('hex'),setup=poolFor(database);await setup.query('CREATE SCHEMA '+schema);const pool=poolFor({...database,options:'-c search_path='+schema});let server;
 try{
  await migrate(pool);await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离分页验证',people:[{displayName:'管理员',unionId:'owner',role:'owner'},{displayName:'查看者',unionId:'viewer',role:'viewer'}]},'fake');
  const actors=(await pool.query('SELECT person_id AS id,role FROM access_grants')).rows,owner=actors.find(a=>a.role==='owner'),viewer=actors.find(a=>a.role==='viewer'),projects=[randomUUID(),randomUUID(),randomUUID()];
  for(const [index,name,corp] of [[0,'战斗线 Project A','fake'],[1,'Commerce_B','fake'],[2,'其他企业','other']])await pool.query('INSERT INTO source_projects(id,corp_id,teambition_project_id,display_name) VALUES($1,$2,$3,$4)',[projects[index],corp,'project-'+index,name]);
  const ids=[];
  for(let i=0;i<58;i++){
   const id=randomUUID(),project=i===57?projects[2]:i<30||i>=55?projects[0]:projects[1],name=i===0?'发布_% V2.0':'版本 '+String(i).padStart(2,'0');ids.push(id);
   await pool.query("INSERT INTO managed_versions(id,source_project_id,source_version_id,display_name,owner_id,lifecycle) VALUES($1,$2,$3,$4,$5,'ended')",[id,project,'version-'+i,name,owner.id]);
   const terminated=i===55||i===56,release=new Date(Date.UTC(2026,10,1+i)).toISOString().slice(0,10);
   await pool.query("INSERT INTO version_closures(managed_version_id,outcome,actual_release_day,archive_selected,closed_at,closed_by,evidence) VALUES($1,$2,$3,$4,'2026-12-10T12:00:00Z',$5,$6)",[id,terminated?'terminate':'release',terminated?null:release,!terminated&&i%2===0,owner.id,{reason:'隔离结束依据',snapshot:{retained:'do not change'},legacy:[{id:'work-'+i,title:'遗留证据'}]}]);
  }
  for(const index of [0,57])await pool.query("INSERT INTO version_lifecycle_events(id,managed_version_id,action,actor_id,reason,before_state,after_state,details) VALUES($1,$2,'stop',$3,'隔离停止记录','enrolled','stopped',$4)",[randomUUID(),ids[index],owner.id,{reviewedSnapshot:{secret:'not returned'},trackingStart:'2026-11-01'}]);
  const before=(await pool.query('SELECT * FROM version_closures ORDER BY managed_version_id')).rows,options={corpId:'fake'};
  const first=await lifecycleRecords(pool,viewer,options);assert.deepEqual(first.pagination,{page:1,pageSize:20,total:57,totalPages:3});assert.equal(first.closures.length,20);assert.equal(first.events.length,1);assert.equal(first.events[0].details.reviewedSnapshot,undefined);assert.ok(first.closures.every(c=>c.project_name));assert.equal(first.closures[0].evidence.snapshot,undefined);assert.equal(first.closures[0].evidence.reason,'隔离结束依据');
  const second=await lifecycleRecords(pool,viewer,{...options,page:2}),last=await lifecycleRecords(pool,viewer,{...options,page:3});assert.equal(last.closures.length,17);assert.equal(new Set([...first.closures,...second.closures,...last.closures].map(c=>c.managed_version_id)).size,57);
  assert.deepEqual((await lifecycleRecords(pool,viewer,options)).closures.map(c=>c.managed_version_id),first.closures.map(c=>c.managed_version_id));assert.ok(![...first.closures,...second.closures,...last.closures].some(c=>c.managed_version_id===ids[57]));
  const fifty=await lifecycleRecords(pool,owner,{...options,pageSize:'50'});assert.equal(fifty.closures.length,50);assert.equal(fifty.pagination.totalPages,2);const clamped=await lifecycleRecords(pool,owner,{...options,page:99,pageSize:50});assert.equal(clamped.pagination.page,2);assert.equal(clamped.closures.length,7);
  for(const search of ['v2.0','_%','%']){const found=await lifecycleRecords(pool,viewer,{...options,search});assert.equal(found.pagination.total,1);assert.equal(found.closures[0].managed_version_id,ids[0]);assert.equal(found.events.length,1);}
  assert.equal((await lifecycleRecords(pool,viewer,{...options,search:'  project a  '})).pagination.total,32);assert.equal((await lifecycleRecords(pool,viewer,{...options,search:'commerce_b'})).pagination.total,25);
  const ranged=await lifecycleRecords(pool,viewer,{...options,releaseFrom:'2026-11-30',releaseTo:'2026-12-02'});assert.equal(ranged.pagination.total,3);assert.ok(ranged.closures.every(c=>c.actual_release_day>='2026-11-30'&&c.actual_release_day<='2026-12-02'));assert.equal(ranged.events.length,1);
  assert.equal((await lifecycleRecords(pool,viewer,{...options,search:'Commerce_B',releaseFrom:'2026-11-30',releaseTo:'2026-12-02'})).pagination.total,2);
  assert.equal((await lifecycleRecords(pool,viewer,{...options,releaseFrom:'2026-12-01',releaseTo:'2026-12-01'})).pagination.total,1);
  assert.equal((await lifecycleRecords(pool,viewer,{...options,releaseFrom:'2026-12-25'})).pagination.total,1);assert.equal((await lifecycleRecords(pool,viewer,{...options,releaseTo:'2026-11-01'})).pagination.total,1);
  for(const search of ['不存在',"' OR TRUE --"]){const empty=await lifecycleRecords(pool,viewer,{...options,search,page:5});assert.deepEqual(empty.pagination,{page:1,pageSize:20,total:0,totalPages:1});assert.equal(empty.closures.length,0);}
  assert.equal([...first.closures,...second.closures,...last.closures].filter(c=>c.outcome==='terminate').length,2);assert.equal((await lifecycleRecords(pool,viewer,{...options,releaseFrom:'2026-01-01'})).pagination.total,55);
  const config={origin:'http://127.0.0.1',loginEnabled:true,dingtalk:{corpId:'fake'}};server=createApplication(pool,config);await new Promise(r=>server.listen(0,'127.0.0.1',r));config.origin='http://127.0.0.1:'+server.address().port;
  const session=await establishSession(pool,{corpId:'fake',unionId:'viewer'}),headers={cookie:'vpm_session='+session.token};assert.equal((await fetch(config.origin+'/api/version-lifecycle')).status,401);
  const response=await fetch(config.origin+'/api/version-lifecycle?page=2&pageSize=20&search=commerce_b',{headers});assert.equal(response.status,200);const body=await response.json();assert.equal(body.pagination.total,25);assert.equal(body.pagination.page,2);assert.equal(body.closures.length,5);
  assert.equal((await fetch(config.origin+'/api/version-lifecycle?pageSize=100',{headers})).status,400);assert.equal((await fetch(config.origin+'/api/version-lifecycle?releaseFrom=2026-02-30',{headers})).status,400);
  assert.deepEqual((await pool.query('SELECT * FROM version_closures ORDER BY managed_version_id')).rows,before);
  await pool.query("UPDATE access_grants SET role='none' WHERE person_id=$1",[viewer.id]);await assert.rejects(lifecycleRecords(pool,viewer,options),{status:403});assert.equal((await fetch(config.origin+'/api/version-lifecycle',{headers})).status,401);
 }finally{if(server)await new Promise(r=>server.close(r));await pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});
