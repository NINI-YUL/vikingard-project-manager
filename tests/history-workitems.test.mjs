import test from 'node:test';
import assert from 'node:assert/strict';
import {historyWorkItemDetails} from '../app/history-workitems.mjs';
import {historyVersion,historyOverview} from '../app/history.mjs';
import {closureFixture} from './history-fixtures.mjs';

const row=(id,type='任务',parent='root',extra={})=>({id,source_task_id:id,parent_source_task_id:parent,type_name:type,category:null,source_presence:'current',title:id,visible_key:id,...extra});
const fixture=(extra=[])=>({version:{last_status:'succeeded',last_success_at:'2026-05-17T00:00:00Z'},items:[row('root','需求',null),...extra]});
const compute=snapshot=>historyWorkItemDetails(snapshot,'root');

test('detail counts use direct acceptance children and direct test defects, deduplicate IDs and ignore statuses',()=>{
 const rows=[row('accept','任务','root',{category:'验收总单'}),row('accept2','任务','root',{category:'验收总单'}),row('test','测试任务'),row('test2','测试任务'),row('professional','子需求'),row('aux'),row('other','其他类型'),row('accept-child','任务','accept',{source_status_id:'todo'}),row('accept-child2','任务','accept2',{source_status_id:'done'}),row('accept-deep','任务','accept-child'),row('defect','缺陷','test',{source_status_id:'todo'}),row('defect2','缺陷','test2',{source_status_id:'done'}),row('test-helper','任务','test'),row('defect-deep','缺陷','defect'),row('dev-child','任务','professional'),row('aux-child','任务','aux'),row('another-root','需求',null),row('other-accept','任务','another-root',{category:'验收总单'}),row('other-child','任务','other-accept')];
 const snapshot=fixture([...rows,{...rows.find(r=>r.id==='defect')},{...rows.find(r=>r.id==='accept-child')}]);
 const before=JSON.stringify(snapshot),result=compute(snapshot);
 assert.equal(result.acceptance.count,2);assert.equal(result.defects.count,2);assert.equal(result.directComplete,true);
 assert.deepEqual(new Set(result.directIds),new Set(['professional','aux','test','test2','accept','accept2','other']));assert.equal(JSON.stringify(snapshot),before);
});

test('confirmed empty counts are zero while absent or failed scope evidence stays unknown',()=>{
 const snapshot=fixture();assert.equal(compute(snapshot).acceptance.count,0);assert.equal(compute(snapshot).defects.count,0);assert.equal(compute(snapshot).directComplete,true);
 for(const patch of [{items:undefined},{version:{}},{version:{last_status:'failed',last_success_at:'2026-05-17T00:00:00Z'}},{items:[]}]){const result=compute({...snapshot,...patch});assert.equal(result.acceptance.count,null);assert.equal(result.defects.count,null);assert.equal(result.directComplete,false);}
});

test('acceptance and defect uncertainty are independent and do not use completion or title guesses',()=>{
 const snapshot=fixture([row('accept','任务','root',{category:'验收总单'}),row('test','测试任务'),row('accept-child','任务','accept'),row('defect','缺陷','test'),row('looks-like-acceptance','任务','root',{title:'验收总单'})]);
 snapshot.items.find(i=>i.id==='accept-child').source_presence='suspected_missing';let result=compute(snapshot);assert.equal(result.acceptance.count,null);assert.equal(result.defects.count,1);
 snapshot.items.find(i=>i.id==='accept-child').source_presence='current';snapshot.items.find(i=>i.id==='defect').type_name=null;result=compute(snapshot);assert.equal(result.acceptance.count,1);assert.equal(result.defects.count,null);
 snapshot.items.find(i=>i.id==='defect').type_name='缺陷';delete snapshot.items.find(i=>i.id==='looks-like-acceptance').category;result=compute(snapshot);assert.equal(result.acceptance.count,null);assert.equal(result.defects.count,1);
});

test('broken relationships, cycles and conflicting IDs cannot manufacture zero counts',()=>{
 for(const extra of [[row('orphan','任务','lost')],[row('cycle-a','任务','cycle-b'),row('cycle-b','任务','cycle-a')],[row('unknown-type',null)]]){const result=compute(fixture(extra));assert.equal(result.acceptance.count,null);assert.equal(result.defects.count,null);}
 const missingId=compute(fixture([row('missing','任务','root',{id:null})]));assert.equal(missingId.acceptance.count,null);assert.equal(missingId.defects.count,0);assert.equal(missingId.directComplete,false);
 const conflict=fixture([row('a','任务','root',{category:'验收总单'}),row('a','测试任务')]);const result=compute(conflict);assert.equal(result.acceptance.count,null);assert.equal(result.defects.count,null);
 const sameSource=fixture([row('a','任务','root',{category:'验收总单'}),row('b','测试任务','root',{source_task_id:'a'})]);assert.equal(compute(sameSource).acceptance.count,null);assert.equal(compute(sameSource).defects.count,null);
});

test('direct details follow shared profession order then Beijing plan day, numeric key and stable ID',()=>{
 const p=(id,fn,date,key=id)=>row(id,'子需求','root',{function_name:fn,planned_start_at:date,visible_key:key});
 const snapshot=fixture([row('accept','任务','root',{category:'验收总单'}),row('test','测试任务'),row('aux2','任务','root',{planned_start_at:'2026-02-30'}),p('unknown','来源未知职能','2020-01-01'),p('client','客户端','2026-01-01'),p('art','美术','2026-01-01'),p('ui2','UI界面','2026-05-01T16:00:00Z','10'),p('ui1','UI界面','2026-05-02T09:00:00+08:00','2'),p('ui3','UI界面',null),row('aux1','任务','root',{planned_start_at:'2026-06-01'}),row('other','其他类型'),p('ui0','UI界面','2026-05-01')]);
 const before=JSON.stringify(snapshot),expected=['ui0','ui1','ui2','ui3','art','client','unknown','aux1','aux2','test','accept','other'];assert.deepEqual(compute(snapshot).directIds,expected);assert.equal(JSON.stringify(snapshot),before);assert.deepEqual(compute({...snapshot,items:[...snapshot.items].reverse()}).directIds,expected);
 const tie=fixture([p('z','客户端',null,''),p('a','客户端',null,'')]);assert.deepEqual(compute(tie).directIds,['a','z']);
});

test('out-of-scope and confirmed removed items are excluded while unknown dates remain listed',()=>{
 const result=compute(fixture([row('accept','任务','root',{category:'验收总单'}),row('kept','任务','accept'),row('out','任务','accept',{source_presence:'out_of_scope'}),row('removed','任务','accept',{manual_deletion:{state:'confirmed'}}),row('unplanned','子需求','root',{planned_start_at:null})]));assert.equal(result.acceptance.count,1);assert.ok(result.directIds.includes('unplanned'));
});

test('the new detail projection leaves snapshot, full history items, timeline, metrics and delivery facts intact',async()=>{
 const c=closureFixture(),before=JSON.stringify(c),v=historyVersion(c),r=v.requirements[0];
 assert.equal(r.workItemDetails.acceptance.count,0);assert.equal(r.workItemDetails.defects.count,0);assert.equal(r.workItemDetails.directIds.length,2);assert.equal(r.items.length,2);assert.equal(r.period.working,24);assert.equal(r.development.working,14);assert.equal(r.test.working,8);assert.equal(r.completed,true);assert.equal(r.actualEnd,'2026-09-10T18:00:00+08:00');assert.equal(r.plannedDueAt,'2026-09-10T18:00:00+08:00');assert.equal(historyOverview([c]).metrics.requirements.onTime,1);assert.equal(JSON.stringify(c),before);
 const {historyTimelineItems}=await import('../app/public/history-ui.js');assert.deepEqual(historyTimelineItems(r.items).map(i=>i.sourceTaskId),['dev']);
});
