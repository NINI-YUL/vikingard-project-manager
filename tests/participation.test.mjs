import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {poolFor,migrate} from '../app/database.mjs';
import {readJson} from '../app/config.mjs';
import {bootstrap} from '../app/security.mjs';
import {enrollVersion} from '../app/version-source.mjs';
import {readParticipation} from '../app/participation.mjs';
import {participation,replay} from '../app/participation-engine.mjs';

const at=t=>Date.parse('2026-01-'+t+':00+08:00');
const move=(t,a,b)=>({action:'update_executor',at:at(t),content:{_oldExecutorId:a,_executorId:b}});
const change=(t,a,b,actor)=>({action:'update.taskflowstatus',at:at(t),actor,content:{oldTfsId:a,tfsId:b}});
const v={id:'v',project:'p',start:at('05T09:00'),end:at('09T18:00'),calendar:{},
  identity:new Map([['A',1],['B',2]]),status:new Map([['new','not_started'],['dev','developing'],['done','delivered'],['test','testing']]),
  rules:[{scope:'system',scope_key:'system',values:{foundation:['客户端'],detail:[]}}],exemptions:[]};
const item={valid:true,type_name:'缺陷',source_task_id:'x',executor_source_id:'A',source_status_id:'new',events:[]};
const data={calendar:{},year:2026,now:v.end,people:[{id:1,enabled:true},{id:2,enabled:true}]};
function report(events,owner,source_status_id='dev'){
  const items=[{...item,type_name:'需求',source_task_id:'r'},
    {...item,type_name:'子需求',source_task_id:'s',parent_source_task_id:'r',function_name:'客户端',source_status_id:'done',events:[change('05T09:00','new','dev','A'),change('06T10:00','dev','done','A')]},
    {...item,type_name:'测试任务',parent_source_task_id:'r',source_task_id:'t',executor_source_id:'B',source_status_id:'test',events:[change('06T11:00','new','test','B')]},
    {...item,events,executor_source_id:owner,source_status_id,parent_source_task_id:'t'}];
  return participation({...data,versions:[{...v,items}]}).people[0];
}
test('参与转出、再次接手撤下、再次结束跨阶段移动，历史天数不变',()=>{
  const a=[change('05T09:30','new','dev','A'),move('05T10:00','A','B')];
  const before=report(a,'B');
  assert.equal(before.segments.find(s=>s.stage==='development').participated,2);
  a.push(move('07T10:00','B','A'));
  assert.equal(report(a,'A').segments.find(s=>s.stage==='development').participated,1);
  a.push(change('08T10:00','dev','done','A'));
  const final=report(a,'A','done');
  assert.equal(final.stages[4],'development');
  assert.equal(final.segments.find(s=>s.stage==='tuning').participated,1);
  assert.equal(final.segments.find(s=>s.stage==='tuning').completed,1);
});
test('有效工作时间五分钟含边界，午休不累计，有本人处理证据优先',()=>{
  const events=[move('05T11:58','A','B'),move('05T13:33','B','A')];
  assert.equal(replay({...item,events},v).turns[1].reason,'suspect');
  assert.equal(replay({...item,events,feedback:[{submitter_id:2,submitted_at:at('05T11:59')}]},v).turns[1].reason,'valid');
  events[1]=move('05T13:34','B','A');
  assert.equal(replay({...item,events},v).turns[1].reason,'pending');
});
test('补录按交接切分并按人去重，未映射人员未知',()=>{
  const task={...item,events:[move('05T19:00','B','A')],supplements:[18,18].map(()=>({starts_at:at('05T18:00'),ends_at:at('05T21:00')}))};
  const out=participation({...data,people:[...data.people,{id:3}],versions:[{...v,items:[task]}]});
  assert.deepEqual(out.people.map(p=>p.hours[0]),[2,1,0]);
  assert.equal(out.people[2].stages[4],'unknown');
  assert.equal(out.people[0].stages[9],'future');
});
test('同一执行者重开后撤销上一轮完成与参与，直到再次完成',()=>{
  const events=[change('05T10:00','new','done','A'),change('07T10:00','done','dev','A')];
  const reopened=report(events,'A');
  assert.equal(reopened.segments.reduce((n,s)=>n+s.completed,0),1);
  assert.equal(reopened.segments.reduce((n,s)=>n+s.participated,0),1);
  events.push(change('08T10:00','dev','done','A'));
  const final=report(events,'A','done');
  assert.equal(final.segments.reduce((n,s)=>n+s.completed,0),2);
});
test('已完成后转派和转回保留原计数，重开撤下，再交付只计一次',()=>{
  const events=[change('05T10:00','new','done','A'),move('06T10:00','A','B')];
  const totals=(owner,status)=>participation({...data,versions:[{...v,items:[
    {...item,events,executor_source_id:owner,source_status_id:status}
  ]}]}).people.map(p=>[p.segments.reduce((n,s)=>n+s.participated,0),p.segments.reduce((n,s)=>n+s.completed,0),p.pending]);
  assert.deepEqual(totals('B','done'),[[1,1,0],[0,0,0]]);
  events.push(change('07T10:00','done','dev','B'));
  assert.deepEqual(totals('B','dev'),[[0,0,0],[0,0,0]]);
  events.push(change('08T10:00','dev','done','B'));
  assert.deepEqual(totals('B','done'),[[0,0,0],[1,1,0]]);
  events.splice(2,2,move('07T10:00','B','A'));
  assert.deepEqual(totals('A','done'),[[1,1,0],[0,0,0]]);
});
test('仅转交两小时且无处理证据，待核实且不计参与或工时',()=>{
  const events=[move('05T09:00','A','B'),move('05T11:00','B','A')];
  const person=participation({...data,versions:[{...v,items:[{...item,events}]}]}).people[1];
  assert.equal(person.pending,1);
  assert.equal(person.suspect,0);
  assert.equal(person.hours[0],0);
  assert.ok(person.segments.every(s=>!s.participated&&!s.completed));
});
test('短暂误转未覆盖最后一次有效转出',()=>{
  const events=[change('05T09:30','new','dev','A'),move('05T10:00','A','B'),move('07T10:00','B','A'),move('07T10:04','A','B')];
  const person=report(events,'B');
  assert.equal(person.suspect,1);
  assert.equal(person.segments.find(s=>s.stage==='development').participated,2);
  assert.equal(person.segments.find(s=>s.stage==='tuning').participated,0);
});
test('跨月连续段保留整段一次计数',()=>{
  const end=Date.parse('2026-02-04T18:00:00+08:00');
  const task={...item,source_status_id:'done',events:[change('05T10:00','new','done','A')]};
  const out=participation({...data,now:end,versions:[{...v,end,items:[task]}]});
  assert.deepEqual(out.people[0].segments.map(s=>s.stage),['unknown','idle']);
  const {workdays,ongoing,tickets,...segment}=out.people[0].segments[1];
  assert.deepEqual(tickets.map(t=>t.sourceId),['x']);
  assert.deepEqual(segment,{start:'2026-01-05',end:'2026-02-04',stage:'idle',participated:1,completed:1});
  assert.equal(ongoing,true);
  assert.equal(workdays[0]+workdays[1],out.people[0].annual.idle);
});
test('阶段明细按来源去重，独立缺陷与测试缺陷同类，按任务树区分验收与优化',()=>{
  const tree=[
    ['需求'],['子需求',0],['测试任务',0],['任务',0],['任务',0,'验收总单'],['任务',4],
    ['优化需求总单'],['优化需求',6],['任务',7],['任务'],['缺陷'],['缺陷',2]
  ];
  const items=tree.map(([type_name,parent,category],i)=>({...item,type_name,category,
    source_task_id:String(i),parent_source_task_id:parent==null?null:String(parent),
    title:'工单'+i,visible_key:String(i),source_status_id:'done',events:[change('05T10:00','new','done','A')]}));
  const version={...v,items,name:'版本一',prefix:'TB'};
  const result=participation({...data,versions:[version,{...version,id:'v2',items:structuredClone(items)}]});
  const tickets=result.people[0].segments.flatMap(s=>s.tickets??[]);
  assert.deepEqual(tickets.map(t=>t.type),['核心需求','核心需求','核心需求','验收优化','验收优化','迭代','迭代','迭代','缺陷','缺陷']);
  assert.deepEqual(tickets[0],{versionId:'v',version:'版本一',prefix:'TB',title:'工单1',type:'核心需求',key:'1',sourceId:'1'});
});
test('闰年保留周末日期，特殊工作日计入，假日排除，跨年只显示整段计数',()=>{
  const start=Date.parse('2023-12-27T09:00+08:00'),end=Date.parse('2024-03-01T10:00+08:00');
  const calendar={'2024-02-03':true,'2024-02-05':false};
  const done={...change('05T10:00','new','done','A'),at:start+3600000};
  const task={...item,source_status_id:'done',events:[done]};
  const result=participation({...data,calendar,year:2024,now:end,versions:[{...v,start,end,items:[task]}]});
  assert.equal(result.dates.length,366);
  assert.equal(result.monthly[1].working,21);
  assert.equal(result.people[0].monthly[1].idle,21);
  assert.equal(result.dates.find(d=>d.date==='2024-02-03').special,true);
  assert.equal(result.dates.find(d=>d.date==='2024-02-05').working,false);
  assert.equal(result.people[0].segments[0].completed,1);
  assert.equal(result.people[0].segments[0].start,'2023-12-27');
  assert.equal(result.people[0].stages.at(-1),'future');
  assert.deepEqual(result.years,[2024,2023]);
  assert.equal(result.cutoff,end);
});
test('没有历史不生成空闲和完成数，过去为未知，未来留白',()=>{
  const out=participation({...data,versions:[]});
  assert.equal(out.cutoff,null);
  assert.equal(out.people[0].annual.idle,0);
  assert.equal(out.people[0].annual.elapsed,out.people[0].annual.unknown);
  assert.equal(out.people[0].segments.length,1);
  assert.equal(out.people[0].segments[0].stage,'unknown');
  assert.equal(out.people[0].segments[0].end,out.today);
});
test('不同核心需求在同一天重叠，开发优先且工作日只计一次',()=>{
  const roots=['r','r2'].map(source_task_id=>({...item,source_task_id,type_name:'需求'}));
  const tasks=roots.flatMap(({source_task_id:r},i)=>[
    {...item,type_name:'子需求',function_name:'客户端',parent_source_task_id:r,source_task_id:r+'s',
      source_status_id:i?'done':'dev',events:[change('05T10:00','new',i?'done':'dev','A')]},
    {...item,type_name:'测试任务',parent_source_task_id:r,source_task_id:r+'t',executor_source_id:'B'}]);
  const out=participation({...data,versions:[{...v,items:[...roots,...tasks]}]});
  assert.equal(out.people[0].annual.development,5);
  assert.equal(out.people[0].annual.tuning,0);
});
test('版本中断区间不计空闲',()=>{
  const version={...v,items:[item],gaps:[{start:at('06T10:00'),end:at('07T12:00')}]};
  const row=participation({...data,versions:[version]}).people[0];
  assert.deepEqual(row.stages.slice(4,8),['idle','unknown','unknown','idle']);
});
test('断裂历史不能推定为空闲',()=>{
  assert.equal(replay({...item,events:[move('05T09:30','A','B')]},v).unknown,true);
});
test('隔离库查看权限与只读统计',{skip:!process.env.VIKINGPM_TEST_CONFIG},async()=>{
  const db=readJson(process.env.VIKINGPM_TEST_CONFIG);
  assert.equal(db.database,'vikingpm_p01p02_test');assert.equal(db.host,'127.0.0.1');assert.equal(db.user,'vikingpm_migrator');
  const schema='participation_'+randomBytes(7).toString('hex'),setup=poolFor(db);
  await setup.query('CREATE SCHEMA '+schema);
  const pool=poolFor({...db,options:'-c search_path='+schema});
  try{
    await migrate(pool);
    await bootstrap(pool,{confirmed:true,corpId:'fake',reason:'隔离参与度测试',people:[{displayName:'管理员',unionId:'owner',role:'owner'},{displayName:'查看者',unionId:'viewer',role:'viewer'}]},'fake');
    const actors=(await pool.query('SELECT p.id,g.role FROM people p JOIN access_grants g ON g.person_id=p.id')).rows;
    const owner=actors.find(p=>p.role==='owner'),viewer=actors.find(p=>p.role==='viewer');
    await enrollVersion(pool,{corpId:'fake',projectId:'project',projectName:'项目',versionId:'version',versionName:'演示',ownerId:owner.id,reason:'隔离纳入'},owner.id);
    await pool.query("UPDATE managed_versions SET sync_start_at=now()-interval '1 day'");
    await pool.query('UPDATE source_sync_states SET last_success_at=now()');
    const out=await readParticipation(pool,viewer,'fake',null);
    assert.equal(out.people.length,2);
    assert.equal(out.people[0].stages[0],'unknown');
    assert.equal((await readParticipation(pool,viewer,'other',null)).people.length,0);
    await assert.rejects(readParticipation(pool,viewer,'fake','invalid'),{status:400});
    const {id,source_project_id:project}=(await pool.query('SELECT id,source_project_id FROM managed_versions')).rows[0];
    await pool.query("INSERT INTO executor_identity_mappings(source_project_id,executor_source_id,person_id,confirmed_by) VALUES($1,'A',$2,$2)",[project,owner.id]);
    const snapshot={version:{source_project_id:project,sync_start_at:new Date(v.start),last_success_at:new Date(v.end)},
      mappings:[...v.status].map(([status_id,semantic])=>({status_id,semantic,recovery:'verified'})),
      items:[{...item,id,source_status_id:'done',history_status:'visible_read',source_presence:'current',last_synced_at:new Date(at('06T10:00'))}]};
    for(const e of [change('05T10:00','new','done','A'),change('07T10:00','done','dev','A')]){
      await pool.query(`INSERT INTO source_activities(source_project_id,source_task_id,source_activity_id,revision_hash,action,occurred_at,fetched_at,raw_source)
        VALUES($1,'x',$2,'rev',$3,$4,$4,$5)`,[project,String(e.at),e.action,new Date(e.at),{creatorId:'A',content:e.content}]);
    }
    await pool.query(`INSERT INTO version_closures(managed_version_id,outcome,actual_release_day,closed_at,closed_by,evidence)
      VALUES($1,'release','2026-01-09',$2,$3,$4)`,[id,new Date(v.end),owner.id,{snapshot}]);
    const completed=async()=>(await readParticipation(pool,viewer,'fake','2026',new Date(v.end))).people
      .find(p=>p.id===owner.id).segments.reduce((n,s)=>n+s.completed,0);
    assert.equal(await completed(),1,'旧版留档只认最后同步前的交付');
    await pool.query('UPDATE version_closures SET evidence=$1',[{snapshot,historySchema:2}]);
    assert.equal(await completed(),0,'新版缺失证明时不回退到旧版推断');
  }finally{await pool.end();await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();}
});
