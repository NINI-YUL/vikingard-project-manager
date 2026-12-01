import {transaction} from './database.mjs';
import {Denied,requireRole,requireCurrentRole} from './security.mjs';
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export async function reviewDeletion(pool,actor,versionId,itemId,input) {
  requireRole(actor,'admin');
  if(!uuid(versionId)||!uuid(itemId)||!input||Object.keys(input).some(k=>!['action','reason','confirmed'].includes(k))||!['confirm','restore'].includes(input.action)||input.confirmed!==true||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500)throw new Denied(400,'请核对工单并填写确认原因（最多500字）');
  return transaction(pool,async client=>{
    await requireCurrentRole(client,actor.id,'admin');
    const item=(await client.query("SELECT w.*,v.display_name FROM work_items w JOIN managed_versions v ON v.id=w.managed_version_id WHERE w.id=$1 AND w.managed_version_id=$2 AND v.lifecycle='enrolled' FOR UPDATE OF w",[itemId,versionId])).rows[0];
    if(!item)throw new Denied(404,'当前版本没有该工单');
    if(input.action==='confirm'&&(!['missing_unknown','deleted_confirmed'].includes(item.source_presence)||item.manual_deletion?.state==='confirmed'))throw new Denied(409,'工单来源或处理状态已变化，请刷新后核对');
    if(input.action==='restore'&&(item.manual_deletion?.state!=='review'||item.source_presence!=='current'))throw new Denied(409,'该工单当前不需要恢复复核');
    const after=input.action==='confirm'?{state:'confirmed',reason:input.reason.trim(),actorId:actor.id,confirmedAt:new Date().toISOString()}:null;
    await client.query('UPDATE work_items SET manual_deletion=$2 WHERE id=$1',[itemId,after]);
    await client.query('INSERT INTO audit_events(actor_id,action,before_value,after_value,reason) VALUES($1,$2,$3,$4,$5)',[actor.id,'work_item.deletion.'+(after?'confirmed':'restored'),{versionId,itemId,sourcePresence:item.source_presence,manualDeletion:item.manual_deletion},{versionId,itemId,visibleKey:item.visible_key,title:item.title,manualDeletion:after},input.reason.trim()]);
    return {saved:true,manualDeletion:after};
  });
}
