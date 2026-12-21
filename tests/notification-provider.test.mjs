import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,rmdirSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createNotificationProvider,notificationSettings,notificationFields} from '../app/notification-provider.mjs';
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'pm-notification-fake-')),envPath=join(dir,'fake.env');
 writeFileSync(envPath,'DINGTALK_CLIENT_ID=fake_app\nDINGTALK_CLIENT_SECRET=FAKE_SECRET_ONLY\nDINGTALK_OPERATOR_UNION_ID=fake_operator\nDINGTALK_PROGRESS_FORM_URL=https://example.test/form\n');
 const config={dingtalk:{envPath},notifications:{enabled:true,baseId:'fake_base',sheetId:'fake_sheet',workflowId:'fake_flow',workflowVersion:'fake_v1',senderName:'虚构发送人'}};
 const binding=notificationSettings(config),job={id:'fake-notification',recipient_union_id:'fake_receiver',form_url:'https://example.test/form?prefill=task',delivery_binding:binding,message_snapshot:{workItemNumber:'fake-1',workItemName:'虚构任务',dueAt:'2026-12-30T10:00:00Z'}};
 const rows=[];let writes=0,reads=0,mode='normal',workflowVersion='fake_v1';
 const fetchImpl=async(url,options)=>{
  assert.equal(options.redirect,'error');assert(options.signal);const u=new URL(url);
  if(u.pathname==='/v1.0/oauth2/accessToken')return Response.json({accessToken:'FAKE_TOKEN_ONLY'});
  assert.equal(options.headers['x-acs-dingtalk-access-token'],'FAKE_TOKEN_ONLY');assert.equal(u.searchParams.get('operatorId'),'fake_operator');
  if(u.pathname.endsWith('/fields'))return Response.json({value:Object.entries({'接收人':'user','反馈链接':'text','任务截止时间':'date','通知标识':'text','任务 ID':'text','任务名称':'text'}).map(([name,type])=>({name,type:mode==='badFields'&&name==='接收人'?'text':type}))});
  if(u.pathname.endsWith('/workflows'))return Response.json({total:1,workflows:[{flowId:'fake_flow',status:mode==='stopped'?'STOP':'RUNNING',versionId:workflowVersion}]});
  if(u.pathname.endsWith('/records/list')){reads++;if(mode==='badPagination')return Response.json({records:[],hasMore:true,nextToken:'same'});if(mode==='readError')throw Error('FAKE_SECRET_ONLY');return Response.json({records:rows,hasMore:false});}
  if(u.pathname.endsWith('/records')){
   writes++;assert.equal(u.searchParams.get('clientToken'),job.id);const record={id:'fake_record',...JSON.parse(options.body).records[0]};rows.push(record);
   if(mode==='timeout')throw Error('FAKE_SECRET_ONLY');if(mode==='badReceipt')return Response.json({value:[]});return Response.json({value:[{id:record.id}]});
  }throw Error('Unexpected fake endpoint');
 };
 return {config,job,rows,provider:createNotificationProvider(config,fetchImpl),cleanup:()=>{rmSync(envPath);rmdirSync(dir);},counts:()=>({writes,reads}),setMode:m=>mode=m,setVersion:v=>workflowVersion=v};
}
async function run(work){const f=fixture();try{await work(f);}finally{f.cleanup();}}
test('read-only writeback requires matching row, identity, timestamp and explicit outcome',()=>run(async f=>{
 f.config.notifications.receiptWriteback=true;
 const job={...f.job,delivery_binding:f.provider.settings(),planned_at:new Date(),provider_record_id:'row'};
 const fields={...notificationFields(job),'回写时间戳':String(Date.now()),'发送结果':'发送成功'};
 f.rows.push({id:'row',fields});
 const read=async()=> (await f.provider.reconcile(job)).status;
 assert.equal(await read(),'sent');
 for(const reason of [false,0,' ']){
   fields['失败原因']=reason;
   assert.equal(await read(),'unknown');
 }
 delete fields['失败原因'];
 const stamp=fields['回写时间戳'];
 for(const invalid of [String(Date.now()+60000),String(+job.planned_at-60000),null]){
   fields['回写时间戳']=invalid;
   assert.equal(await read(),'unknown');
 }
 fields['回写时间戳']=stamp;
 for(const [key,value] of Object.entries({'回写时间戳':'123','发送结果':'成功','接收人':[],'失败原因':'unexpected','任务 ID':'other','反馈链接':'wrong'})){
   const old=fields[key];fields[key]=value;assert.equal(await read(),'unknown');fields[key]=old;
 }
 fields['发送结果']='发送失败';fields['失败原因']='发送节点返回失败，未提供具体原因';
 assert.equal(await read(),'failed');
 for(const key of ['发送结果','回写时间戳','失败原因'])delete fields[key];
 assert.equal(await read(),'accepted');
 fields['发送结果']=false;
 assert.equal(await read(),'unknown');
 Object.assign(fields,{'发送结果':'发送成功','回写时间戳':stamp});
 assert.equal(await read(),'sent');
 f.rows[0].id='other';assert.equal(await read(),'unknown');assert.equal(f.counts().writes,0);
}));
test('real adapter submits the verified Notable 1.0 contract once and distinguishes acceptance from delivery',()=>run(async f=>{
 const result=await f.provider.send(f.job);assert.equal(result.status,'accepted');assert.equal(result.recordId,'fake_record');assert.equal(f.counts().writes,1);
 assert.deepEqual(f.rows[0].fields,notificationFields(f.job));assert.equal(f.rows[0].fields['任务截止时间'],Date.parse(f.job.message_snapshot.dueAt));
 assert.equal((await f.provider.send(f.job)).status,'accepted');assert.equal(f.counts().writes,1);
 const checked=await f.provider.reconcile(f.job);assert.equal(checked.status,'accepted');assert(!JSON.stringify(checked).includes('FAKE_'));
}));
for(const mode of ['badFields','stopped','readError','badPagination'])test('adapter refuses to submit when '+mode,()=>run(async f=>{
 f.setMode(mode);const result=await f.provider.send(f.job);assert.equal(result.status,'failed');assert.equal(result.safeToRetry,true);assert.equal(f.counts().writes,0);assert(!JSON.stringify(result).includes('FAKE_SECRET_ONLY'));
}));
test('adapter pins workflow version and channel binding',()=>run(async f=>{
 f.setVersion('new_version');assert.equal((await f.provider.send(f.job)).status,'failed');assert.equal(f.counts().writes,0);
 f.config.notifications.senderName='changed';assert.equal((await f.provider.send(f.job)).status,'failed');
}));
for(const mode of ['timeout','badReceipt'])test('adapter preserves '+mode+' as unknown and reconciles without resending',()=>run(async f=>{
 f.setMode(mode);const result=await f.provider.send(f.job);assert.equal(result.status,'unknown');assert.equal(f.counts().writes,1);assert(!JSON.stringify(result).includes('FAKE_SECRET_ONLY'));
 const recovered=await f.provider.reconcile(f.job);assert.equal(recovered.status,'accepted');assert.equal(f.counts().writes,1);
}));
test('missing, duplicate and mismatching rows are never treated as delivery or permission to retry',()=>run(async f=>{
 assert.equal((await f.provider.reconcile(f.job)).status,'unknown');await f.provider.send(f.job);
 f.rows[0].fields['任务名称']='changed';assert.equal((await f.provider.reconcile(f.job)).status,'unknown');assert.equal((await f.provider.send(f.job)).status,'unknown');assert.equal(f.counts().writes,1);
 f.rows.push(structuredClone(f.rows[0]));assert.equal((await f.provider.send(f.job)).status,'unknown');assert.equal(f.counts().writes,1);
}));
test('configuration failures never echo paths, fake credentials or parser stack payload',()=>run(async f=>{
 f.config.notifications.enabled=false;assert.throws(()=>notificationSettings(f.config),{status:503});f.config.notifications.enabled=true;
 f.config.dingtalk.envPath='FAKE_SECRET_ONLY';assert.throws(()=>notificationSettings(f.config),e=>!e.stack.includes('FAKE_SECRET_ONLY'));
}));
