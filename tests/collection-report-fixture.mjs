import {recordDecision} from '../app/collection-rounds.mjs';
import {syncVersion} from '../app/version-source.mjs';

export async function seedReport(f,withSkipped=false){
  const snapshot=await f.source.read(),task=snapshot.items[1];
  const names=['活动页面调整','更新登录提示','道具配置调整','商城入口调整','组队邀请动效','赛季奖励结算','联盟商店刷新','邮件附件领取','新手指引优化','匹配等待提示','角色换装预览','任务追踪优化','好友列表排序','活动积分展示','排行榜更新','公会邀请弹窗','战报详情优化','队伍状态同步','竞技场入口修正','每日礼包刷新','战斗逻辑调整'];
  if(withSkipped)names.push('签到动效调整','奖励弹窗优化');
  for(const [i,title] of names.entries()){
    const id=(i+3).toString(16).padStart(24,'0');
    snapshot.items.push({...task,sourceTaskId:id,visibleKey:String(i+3),title,rawSource:{...task.rawSource,id,uniqueId:i+3}});
  }
  f.source.read=async()=>snapshot;
  await syncVersion(f.pool,f.version.id,async()=>snapshot,{actorId:f.owner.id,reason:'隔离采集列表验证'});
  if(withSkipped){
    names.splice(-2);
    const slot=new Date(Date.now()-3600000);
    for(const {id} of (await f.pool.query("SELECT id FROM work_items WHERE visible_key IN ('24','25')")).rows)
      await recordDecision(f.pool,f.version.id,'超过30分钟，跳过执行者通知',{workItemId:id,slot,due:slot,kind:'initial'});
  }
  await f.pool.query(`WITH added AS (
    INSERT INTO collection_requests(id,work_item_id,person_id,executor_source_id,started_at,sent_at)
    SELECT gen_random_uuid(),w.id,$2,'tb-worker',now(),CASE WHEN visible_key NOT IN ('3','4') THEN now() END
    FROM work_items w WHERE w.managed_version_id=$1 AND w.visible_key::text=ANY($3::text[]) RETURNING *)
    INSERT INTO notification_jobs(id,work_item_id,kind,recipient_person_id,recipient_union_id,form_url,status,source_key,request_id,safe_to_retry,message_snapshot)
    SELECT gen_random_uuid(),work_item_id,'initial',$2,'worker','isolated',
      CASE WHEN sent_at IS NULL THEN 'failed' ELSE 'sent' END,'isolated',id,sent_at IS NULL,
      jsonb_build_object('versionId',$1::uuid) FROM added`,[f.version.id,f.people.worker.id,names.map((_,i)=>String(i+3))]);
}

export async function seedPriorRound(f,answered=false){
  const {id}= (await f.pool.query("SELECT id FROM work_items WHERE managed_version_id=$1 AND visible_key='23'",[f.version.id])).rows[0];
  await f.pool.query(`WITH previous AS (
    INSERT INTO collection_requests(id,work_item_id,person_id,executor_source_id,started_at,sent_at,closed_at,outcome)
    SELECT gen_random_uuid(),work_item_id,person_id,executor_source_id,started_at-interval '45 minutes',
      started_at-interval '45 minutes',started_at-interval '30 minutes',$2
    FROM collection_requests WHERE work_item_id=$1 AND closed_at IS NULL RETURNING *)
    INSERT INTO notification_jobs(id,work_item_id,kind,recipient_person_id,recipient_union_id,form_url,status,source_key,request_id,planned_at)
    SELECT gen_random_uuid(),work_item_id,'initial',person_id,'worker','isolated','sent','prior',id,started_at FROM previous`,[id,answered?'answered':'escalated']);
  await f.pool.query(`INSERT INTO notification_jobs(id,work_item_id,kind,recipient_person_id,recipient_union_id,form_url,status,source_key,request_id,planned_at)
    SELECT gen_random_uuid(),work_item_id,'reminder',person_id,'worker','isolated','sent','reminder',id,now()
    FROM collection_requests WHERE work_item_id=$1 AND closed_at IS NULL`,[id]);
}
