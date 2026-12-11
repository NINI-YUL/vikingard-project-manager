import {functions,objectKind,validDay,dayOf} from './management-engine.mjs';

// This view model never changes the frozen items used by delivery or duration calculations.
export function historyWorkItemDetails(snapshot,rootSourceId){
 const rows=Array.isArray(snapshot.items)?snapshot.items.filter(i=>i.source_presence!=='out_of_scope'&&i.manual_deletion?.state!=='confirmed'):[];
 const byId=new Map(),conflicts=[];
 const identity=i=>JSON.stringify([i.source_task_id,i.parent_source_task_id,i.type_name,i.category,i.source_presence]);
 for(const row of rows){if(!row.id||!row.source_task_id){conflicts.push(row);continue;}const previous=byId.get(row.id);if(previous&&identity(previous)!==identity(row))conflicts.push(previous,row);else if(!previous)byId.set(row.id,row);}
 const items=[...byId.values()],bySource=new Map(),sourceConflicts=[];
 for(const item of items){if(bySource.has(item.source_task_id))sourceConflicts.push(item,bySource.get(item.source_task_id));else bySource.set(item.source_task_id,item);}
 const root=bySource.get(rootSourceId),direct=items.filter(i=>i.parent_source_task_id===rootSourceId);
 const acceptanceParents=new Set(direct.filter(i=>objectKind(i,bySource)==='acceptance').map(i=>i.source_task_id));
 const testParents=new Set(direct.filter(i=>objectKind(i,bySource)==='test').map(i=>i.source_task_id));
 const reasons={acceptance:new Set(),defects:new Set()},directReasons=new Set();
 const both=reason=>{reasons.acceptance.add(reason);reasons.defects.add(reason);directReasons.add(reason);};
 if(!Array.isArray(snapshot.items)||snapshot.version?.last_status!=='succeeded'||!Number.isFinite(Date.parse(snapshot.version?.last_success_at)))both('结束快照缺少完整工单清单的成功同步依据');
 if(!root||root.type_name!=='需求'||root.source_presence!=='current')both('当前核心需求身份或冻结来源范围无法确认');
 const hasRootPath=item=>{const seen=new Set();let current=item;while(current?.parent_source_task_id){const id=current.parent_source_task_id;if(seen.has(id))return false;seen.add(id);current=bySource.get(id);if(!current)return false;}return true;};
 for(const item of items){if(!Object.hasOwn(item,'parent_source_task_id')||!hasRootPath(item)||item.parent_missing)both('冻结工单父子关系缺失或存在循环，统计范围无法确认');}
 const affect=(item,reason)=>{
  if(item.source_task_id===rootSourceId){both(reason);return;}
  if(item.parent_source_task_id===rootSourceId){
   directReasons.add(reason);
   if(!item.type_name){reasons.acceptance.add(reason);reasons.defects.add(reason);}
   if(item.type_name==='任务')reasons.acceptance.add(reason);
   if(item.type_name==='测试任务')reasons.defects.add(reason);
  }else if(acceptanceParents.has(item.parent_source_task_id))reasons.acceptance.add(reason);
  else if(testParents.has(item.parent_source_task_id))reasons.defects.add(reason);
  else if(!item.parent_source_task_id||!bySource.has(item.parent_source_task_id))both(reason);
 };
 for(const item of [...conflicts,...sourceConflicts])affect(item,'冻结工单标识或分类关系冲突');
 for(const item of items){
  if(item.source_presence!=='current')affect(item,'相关工单在结束时未完整读取，数量无法确认');
  if(item.parent_source_task_id===rootSourceId){
   if(!item.type_name)affect(item,'直属工单缺少类型，无法确认总单范围');
   if(item.type_name==='任务'&&!Object.hasOwn(item,'category')){reasons.acceptance.add('直属任务缺少分类依据，无法确认验收总单范围');directReasons.add('直属任务分类依据不完整');}
  }
  if(testParents.has(item.parent_source_task_id)&&!item.type_name)reasons.defects.add('测试直属子单缺少类型，无法确认是否为缺陷');
 }
 const rank={professional:0,auxiliary:1,test:2,acceptance:3};
 const group=i=>rank[objectKind(i,bySource)]??4;
 const profession=i=>{const index=functions.indexOf(i.function_name);return index<0?functions.length:index;};
 const start=i=>{if(!i.planned_start_at)return null;try{if(typeof i.planned_start_at==='string'&&/^\d{4}-\d{2}-\d{2}/.test(i.planned_start_at)&&!validDay(i.planned_start_at.slice(0,10)))return null;const value=dayOf(i.planned_start_at);return validDay(value)?value:null;}catch{return null;}};
 const compare=(a,b)=>{
  const type=group(a)-group(b);if(type)return type;
  if(group(a)===0){const order=profession(a)-profession(b);if(order)return order;}
  const first=start(a),second=start(b);if(first!==second){if(first===null)return 1;if(second===null)return -1;return first.localeCompare(second);}
  const key=String(a.visible_key||a.id).localeCompare(String(b.visible_key||b.id),'zh-CN',{numeric:true});if(key)return key;
  return String(a.id).localeCompare(String(b.id));
 };
 const count=(key,predicate)=>({count:reasons[key].size?null:items.filter(predicate).length,reasons:[...reasons[key]]});
 return {directIds:direct.sort(compare).map(i=>i.id),directComplete:directReasons.size===0,directReasons:[...directReasons],acceptance:count('acceptance',i=>acceptanceParents.has(i.parent_source_task_id)),defects:count('defects',i=>testParents.has(i.parent_source_task_id)&&i.type_name==='缺陷')};
}
