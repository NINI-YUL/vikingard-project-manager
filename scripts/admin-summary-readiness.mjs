import {pathToFileURL} from 'node:url';
import {loadConfig} from '../app/config.mjs';
import {poolFor} from '../app/database.mjs';
import {createNotificationProvider} from '../app/notification-provider.mjs';
import {parseEnvFile} from './dingtalk-progress-form-link.mjs';

export const summaryFields={'汇总标识':'text','接收人':'user','汇总正文':'text','发送结果':'text','回写时间戳':'text','失败原因':'text'};
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);

// Only metadata reads and application-token acquisition are allowed in this preparation script.
export async function inspectSummaryChannel(config,fetchImpl=fetch){
  const target=config.notifications?.adminSummary;
  if(!target)return {status:'not_configured',ready:false};
  if(!['baseId','sheetId','workflowId','workflowVersion'].every(k=>identifier(target[k]))||
    typeof target.senderName!=='string'||!target.senderName.trim()||target.senderName.length>100)
    return {status:'invalid_configuration',ready:false};
  if(target.baseId===config.notifications.baseId&&(target.sheetId===config.notifications.sheetId||target.workflowId===config.notifications.workflowId))
    return {status:'questionnaire_channel_conflict',ready:false};
  try{
    const values=parseEnvFile(config.dingtalk.envPath);
    if(!values.DINGTALK_CLIENT_ID||!values.DINGTALK_CLIENT_SECRET||!values.DINGTALK_OPERATOR_UNION_ID)throw 0;
    const deadline=AbortSignal.timeout(25000);
    const json=async(url,options)=>{
      const response=await fetchImpl(url,{...options,redirect:'error',signal:deadline});
      if(!response.ok)throw 0;
      return response.json();
    };
    const token=await json('https://api.dingtalk.com/v1.0/oauth2/accessToken',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({appKey:values.DINGTALK_CLIENT_ID,appSecret:values.DINGTALK_CLIENT_SECRET})});
    if(typeof token.accessToken!=='string'||!token.accessToken)throw 0;
    const read=(path,body)=>{
      const url=new URL('https://api.dingtalk.com/v1.0/notable/bases/'+encodeURIComponent(target.baseId)+path);
      url.searchParams.set('operatorId',values.DINGTALK_OPERATOR_UNION_ID);
      return json(url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','x-acs-dingtalk-access-token':token.accessToken},
        ...(body?{body:JSON.stringify(body)}:{})});
    };
    const fields=await read('/sheets/'+encodeURIComponent(target.sheetId)+'/fields');
    if(!Array.isArray(fields.value))throw 0;
    const missingFields=Object.entries(summaryFields).filter(([name,type])=>{
      const matches=fields.value.filter(f=>f.name===name);
      return matches.length!==1||matches[0].type!==type;
    }).map(([name])=>name);
    let offset=0,workflow;
    do{
      const page=await read('/workflows',{limit:100,offset});
      if(!Array.isArray(page.workflows)||!Number.isInteger(page.total)||page.total<0)throw 0;
      workflow=page.workflows.find(w=>w.flowId===target.workflowId);
      offset+=page.workflows.length;
      if(workflow||offset>=page.total)break;
      if(!page.workflows.length||offset>=1000)throw 0;
    }while(true);
    const published=workflow?.status==='RUNNING'&&workflow.versionId===target.workflowVersion;
    return {status:'metadata_checked',ready:false,missingFields,publishedVersionMatches:published,
      metadataReady:missingFields.length===0&&published,requiresPublishedNodeReview:true};
  }catch{return {status:'read_failed',ready:false};}
}

export async function adminSummaryReadiness(pool,config,{provider=createNotificationProvider(config),fetchImpl=fetch}={}){
  const client=await pool.connect();
  let database;
  try{
    await client.query('BEGIN READ ONLY');
    const recipients=await client.query(`SELECT p.display_name,g.role FROM people p JOIN access_grants g ON g.person_id=p.id
      JOIN identity_mappings i ON i.person_id=p.id WHERE i.corp_id=$1 AND i.enabled AND i.confirmed
      AND p.active AND g.role IN ('owner','admin') ORDER BY p.display_name`,[config.dingtalk.corpId]);
    const batches=await client.query(`SELECT e.status,count(*)::int AS count FROM collection_escalations e
      WHERE EXISTS(SELECT 1 FROM collection_requests r JOIN work_items w ON w.id=r.work_item_id
        JOIN managed_versions v ON v.id=w.managed_version_id JOIN source_projects s ON s.id=v.source_project_id
        WHERE r.id=ANY(e.request_ids) AND s.corp_id=$1) GROUP BY e.status ORDER BY e.status`,[config.dingtalk.corpId]);
    const pending=await client.query(`SELECT count(*)::int AS count FROM collection_requests r
      JOIN work_items w ON w.id=r.work_item_id JOIN managed_versions v ON v.id=w.managed_version_id
      JOIN source_projects s ON s.id=v.source_project_id WHERE s.corp_id=$1 AND r.outcome='escalation_pending'`,[config.dingtalk.corpId]);
    database={recipients:recipients.rows,batches:batches.rows,pendingRounds:pending.rows[0].count};
    await client.query('COMMIT');
  }catch{
    await client.query('ROLLBACK').catch(()=>{});
    throw new Error('管理员汇总数据库只读检查未完成');
  }finally{client.release();}
  const channel=await inspectSummaryChannel(config,fetchImpl);
  return {checkedAt:new Date().toISOString(),writesPerformed:false,readyForRealSend:false,
    providerImplemented:typeof provider.sendSummary==='function',...database,channel};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let pool;
  try{
    const config=loadConfig(process.argv[2]);
    pool=poolFor(config.database);
    console.log(JSON.stringify(await adminSummaryReadiness(pool,config),null,2));
  }catch{console.error('管理员汇总只读检查未完成；未发送消息，未输出配置或原始错误');process.exitCode=1;}
  finally{await pool?.end();}
}
