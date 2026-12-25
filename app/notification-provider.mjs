import {parseEnvFile} from '../scripts/dingtalk-progress-form-link.mjs';
import {Denied} from './security.mjs';

const fieldTypes={'接收人':'user','反馈链接':'text','任务截止时间':'date','通知标识':'text','任务 ID':'text','任务名称':'text'};
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);
export function notificationSettings(config) {
  const c=config.notifications;
  if(!c?.enabled)throw new Denied(503,'通知发送尚未启用；需先核对中转表、已发布流程及发送身份');
  if(!id(c.baseId)||!id(c.sheetId)||!id(c.workflowId)||!id(c.workflowVersion)||typeof c.senderName!=='string'||!c.senderName.trim()||c.senderName.length>100)throw new Denied(503,'通知渠道配置不完整');
  try {
    const values=parseEnvFile(config.dingtalk.envPath),url=new URL(values.DINGTALK_PROGRESS_FORM_URL);
    if(url.protocol!=='https:'||url.username||url.password||!values.DINGTALK_CLIENT_ID||!values.DINGTALK_CLIENT_SECRET||!values.DINGTALK_OPERATOR_UNION_ID)throw 0;
    return {baseId:c.baseId,sheetId:c.sheetId,workflowId:c.workflowId,workflowVersion:c.workflowVersion,senderName:c.senderName,operatorId:values.DINGTALK_OPERATOR_UNION_ID,appId:values.DINGTALK_CLIENT_ID,formBaseUrl:url.toString(),...(c.receiptWriteback===true?{receiptWriteback:true}:{})};
  } catch {throw new Denied(503,'通知凭证或既有问卷配置不可用');}
}
export function notificationFields(job) {
  const message=job.message_snapshot;
  return {'通知标识':job.id,'接收人':[{unionId:job.recipient_union_id}],'任务 ID':message.workItemNumber,'任务名称':message.workItemName,'反馈链接':job.form_url,...(message.dueAt?{'任务截止时间':Date.parse(message.dueAt)}:{})};
}
// Notable 1.0 record contracts: official @alicloud/dingtalk notable_1_0 SDK.
// Workflow history has no verified application-token API here; never infer delivery from a row.
export function createNotificationProvider(config,fetchImpl=fetch) {
  const settings=()=>notificationSettings(config);
  async function session(binding) {
    const deadline=AbortSignal.timeout(25000),current=settings();
    if(!Object.keys(current).every(k=>k==='receiptWriteback'||current[k]===binding[k])||binding.receiptWriteback&&!current.receiptWriteback)throw 0;
    const values=parseEnvFile(config.dingtalk.envPath);
    const response=await fetchImpl('https://api.dingtalk.com/v1.0/oauth2/accessToken',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({appKey:values.DINGTALK_CLIENT_ID,appSecret:values.DINGTALK_CLIENT_SECRET}),redirect:'error',signal:AbortSignal.any([deadline,AbortSignal.timeout(15000)])});
    const token=await response.json();if(!response.ok||typeof token.accessToken!=='string'||!token.accessToken)throw 0;
    const request=async(path,body,method=body?'POST':'GET',clientToken=null)=>{
      const url=new URL('https://api.dingtalk.com/v1.0/notable/bases/'+encodeURIComponent(binding.baseId)+path);
      url.searchParams.set('operatorId',values.DINGTALK_OPERATOR_UNION_ID);
      if(clientToken)url.searchParams.set('clientToken',clientToken);
      const response=await fetchImpl(url,{method,headers:{'Content-Type':'application/json','x-acs-dingtalk-access-token':token.accessToken},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.any([deadline,AbortSignal.timeout(20000)])});
      const data=await response.json();return {ok:response.ok,status:response.status,data};
    };
    return request;
  }
  async function check(request,binding) {
    const fields=await request('/sheets/'+encodeURIComponent(binding.sheetId)+'/fields');
    const required=binding.receiptWriteback?{...fieldTypes,'发送结果':'text','回写时间戳':'text','失败原因':'text'}:fieldTypes;
    if(!fields.ok||!Array.isArray(fields.data.value)||!Object.entries(required).every(([name,type])=>fields.data.value.filter(f=>f.name===name&&f.type===type).length===1))throw 0;
    let offset=0,found=null;
    do {const result=await request('/workflows',{limit:100,offset});
      if(!result.ok||!Array.isArray(result.data.workflows)||!Number.isInteger(result.data.total))throw 0;
      found=result.data.workflows.find(w=>w.flowId===binding.workflowId);
      offset+=result.data.workflows.length;
      if(found||offset>=result.data.total)break;
      if(!result.data.workflows.length||offset>=1000)throw 0;
    }while(true);
    if(!found||found.status!=='RUNNING'||found.versionId!==binding.workflowVersion)throw 0;
  }
  async function find(request,job,readReceipt=false) {
    const records=[],tokens=new Set();let nextToken;
    do {
      const result=await request('/sheets/'+encodeURIComponent(job.delivery_binding.sheetId)+'/records/list',{maxResults:100,...(nextToken?{nextToken}:{})});
      if(!result.ok||!Array.isArray(result.data.records)||typeof result.data.hasMore!=='boolean')throw 0;
      records.push(...result.data.records.filter(r=>r.fields?.['通知标识']===job.id));
      if(!result.data.hasMore)break;
      nextToken=result.data.nextToken;
      if(typeof nextToken!=='string'||!nextToken||tokens.has(nextToken)||tokens.size>=99)throw 0;
      tokens.add(nextToken);
    }while(true);
    if(records.length>1)return {status:'unknown',detail:'同一通知标识对应多条中转记录，请人工核对，禁止重发'};
    if(!records.length)return {found:false,status:'unknown',detail:'尚未查到中转记录；不能据此认定未发送，禁止重发'};
    const record=records[0],expected=notificationFields(job),fields=record.fields;
    const recipients=fields['接收人'];
    if(typeof record.id!=='string'||!record.id||!['任务 ID','任务名称','反馈链接','任务截止时间'].every(k=>fields[k]===expected[k]||(k==='任务截止时间'&&!expected[k]&&fields[k]==null))||!Array.isArray(recipients)||recipients.length!==1||recipients[0].unionId!==job.recipient_union_id||job.provider_record_id&&job.provider_record_id!==record.id)return {status:'unknown',detail:'中转记录与发送快照不一致，请人工核对，禁止重发'};
    if(readReceipt&&job.delivery_binding.receiptWriteback){
      const value=fields['发送结果'],stamp=fields['回写时间戳'],reason=fields['失败原因'];
      const blank=field=>field==null||field==='';
      if([value,stamp,reason].every(blank))return {status:'accepted',recordId:record.id,detail:'中转记录已核实，等待发送节点回写'};
      const at=Number(stamp),start=new Date(job.planned_at).getTime();
      const ok=value==='发送成功'&&blank(reason),failed=value==='发送失败'&&reason==='发送节点返回失败，未提供具体原因';
      if(!(ok||failed)||typeof stamp!=='string'||!/^\d{13}$/.test(stamp)||!Number.isFinite(start)||at<start-5000||at>Date.now()+5000)
        return {status:'unknown',recordId:record.id,detail:'回写内容或时间异常，需核对原始日志，禁止重发'};
      return {status:ok?'sent':'failed',recordId:record.id,receiptAt:new Date(at).toISOString(),source:'workflow_writeback',safeToRetry:false,
        detail:ok?'发送节点回写成功，不代表收件人已读':'发送节点返回失败，未提供具体原因。未确认未送出，禁止重发'};
    }
    return {status:'accepted',recordId:record.id,detail:'中转记录已核实；仍需核对自动化执行记录，尚未确认发送成功'};
  }
  return {settings,
    async send(job,expired=()=>false) {
      let request;
      try {request=await session(job.delivery_binding);await check(request,job.delivery_binding);}
      catch {return {status:'failed',safeToRetry:true,detail:'发送前渠道核对失败；尚未提交通知记录，请先修复配置或权限'};}
      // A fresh logical notification is submitted once. clientToken is additional protection, not a retry guarantee.
      try {
        const existing=await find(request,job);
        if(existing.found!==false)return existing;
      } catch {return {status:'failed',safeToRetry:true,detail:'发送前中转查重失败；尚未提交通知记录'};}
      if(expired())return {status:'cancelled',detail:'渠道检查后已超出30分钟窗口，未提交'};
      try {
        const result=await request('/sheets/'+encodeURIComponent(job.delivery_binding.sheetId)+'/records',{records:[{fields:notificationFields(job)}]},'POST',job.id);
        const row=result.data?.value?.[0];
        if(result.ok&&result.data.value?.length===1&&typeof row?.id==='string'&&row.id)return {status:'accepted',recordId:row.id,detail:'AI 表格已受理，等待核对平台执行结果；不代表已读'};
        return {status:'unknown',detail:'提交回执不完整或被拒绝；需先对账，禁止重发'};
      } catch {return {status:'unknown',detail:'提交超时或连接中断；可能已触发通知，禁止重发'};}
    },
    async reconcile(job) {
      try {return await find(await session(job.delivery_binding),job,true);}
      catch {return {status:'unknown',detail:'中转记录读取未完成；请核对权限及原记录，禁止重发'};}
    }
  };
}
