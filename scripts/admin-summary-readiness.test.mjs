import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectSummaryChannel,adminSummaryReadiness,summaryFields} from './admin-summary-readiness.mjs';

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'pm-summary-readiness-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const envPath=join(dir,'fake.env');
  writeFileSync(envPath,'DINGTALK_CLIENT_ID=fake_app\nDINGTALK_CLIENT_SECRET=FAKE_SECRET_ONLY\nDINGTALK_OPERATOR_UNION_ID=fake_operator');
  const config={dingtalk:{envPath,corpId:'fake_corp'},notifications:{baseId:'fake_base',sheetId:'questionnaire',workflowId:'questionnaire_flow',
    adminSummary:{baseId:'fake_base',sheetId:'summary',workflowId:'summary_flow',workflowVersion:'v1',senderName:'虚构发送人'}}};
  const calls=[],fields=Object.entries(summaryFields).map(([name,type])=>({name,type}));
  let mode='normal';
  const fetchImpl=async(url,options)=>{
    const u=new URL(url);calls.push({path:u.pathname,method:options.method});
    assert.equal(options.redirect,'error');assert(options.signal);
    if(u.pathname==='/v1.0/oauth2/accessToken'){
      assert.equal(options.method,'POST');
      return Response.json({accessToken:'FAKE_TOKEN_ONLY'});
    }
    assert.equal(options.headers['x-acs-dingtalk-access-token'],'FAKE_TOKEN_ONLY');
    assert.equal(u.searchParams.get('operatorId'),'fake_operator');
    if(mode==='denied')return Response.json({secret:'FAKE_SECRET_ONLY'},{status:403});
    if(mode==='timeout')throw Error('FAKE_SECRET_ONLY');
    if(u.pathname.endsWith('/fields')){
      assert.equal(options.method,'GET');assert.equal(options.body,undefined);
      return Response.json({value:fields});
    }
    assert(u.pathname.endsWith('/workflows'));
    assert.equal(options.method,'POST');
    const body=JSON.parse(options.body);assert.equal(body.limit,100);assert(Number.isInteger(body.offset));
    if(mode==='badPagination')return Response.json({total:1,workflows:[]});
    if(mode==='pagination'&&body.offset===0)return Response.json({total:2,workflows:[{flowId:'other'}]});
    return Response.json({total:2,workflows:[{flowId:'summary_flow',status:mode==='stopped'?'STOP':'RUNNING',versionId:mode==='drift'?'v2':'v1'}]});
  };
  return {config,calls,fields,fetchImpl,setMode:value=>mode=value};
}

test('缺少独立配置时不读凭据或访问网络',async t=>{
  const f=fixture(t);delete f.config.notifications.adminSummary;
  assert.deepEqual(await inspectSummaryChannel(f.config,f.fetchImpl),{status:'not_configured',ready:false});
  assert.equal(f.calls.length,0);
});
test('独立汇总表和发布版本只读核对，不能据此宣布可发送',async t=>{
  const f=fixture(t),r=await inspectSummaryChannel(f.config,f.fetchImpl);
  assert.equal(r.metadataReady,true);assert.equal(r.ready,false);assert.equal(r.requiresPublishedNodeReview,true);
  assert.equal(f.calls.length,3);
  assert.deepEqual(f.calls.map(c=>c.method),['POST','GET','POST']);
  assert(!JSON.stringify(r).includes('fake_'));assert(!JSON.stringify(r).includes('FAKE_'));
});
test('拒绝复用问卷表或问卷流程，拒绝非法配置',async t=>{
  for(const change of [{sheetId:'questionnaire'},{workflowId:'questionnaire_flow'},{sheetId:'../unsafe'},{senderName:''}]){
    const f=fixture(t);Object.assign(f.config.notifications.adminSummary,change);
    assert.equal((await inspectSummaryChannel(f.config,f.fetchImpl)).ready,false);
    assert.equal(f.calls.length,0);
  }
});
test('缺字段、错类型及同名重复字段阻止通过',async t=>{
  for(const mode of ['missing','wrong','duplicate']){
    const f=fixture(t);
    if(mode==='missing')f.fields.splice(2,1);
    if(mode==='wrong')f.fields[2].type='number';
    if(mode==='duplicate')f.fields.push({...f.fields[2],type:'number'});
    const r=await inspectSummaryChannel(f.config,f.fetchImpl);
    assert.equal(r.metadataReady,false);assert(r.missingFields.includes('汇总正文'));
  }
});
for(const mode of ['stopped','drift','pagination','denied','timeout','badPagination'])test('渠道核对覆盖 '+mode,async t=>{
  const f=fixture(t);f.setMode(mode);
  const r=await inspectSummaryChannel(f.config,f.fetchImpl);
  assert.equal(r.ready,false);assert(!JSON.stringify(r).includes('FAKE_SECRET_ONLY'));
  if(mode==='pagination'){assert.equal(r.metadataReady,true);assert.equal(f.calls.length,4);}
  else if(['stopped','drift'].includes(mode))assert.equal(r.metadataReady,false);
  else assert.equal(r.status,'read_failed');
});
test('凭据读取失败只返回固定状态',async t=>{
  const f=fixture(t);f.config.dingtalk.envPath='FAKE_SECRET_ONLY';
  assert.deepEqual(await inspectSummaryChannel(f.config,f.fetchImpl),{status:'read_failed',ready:false});
  assert.equal(f.calls.length,0);
});
test('数据库使用只读事务和企业范围，输出白名单字段，释放连接',async t=>{
  const f=fixture(t);delete f.config.notifications.adminSummary;
  const calls=[];let released=false;
  const client={query:async(sql,args)=>{
    calls.push(sql);
    if(sql.startsWith('SELECT'))assert.deepEqual(args,['fake_corp']);
    if(sql.includes('SELECT p.display_name'))return {rows:[{display_name:'虚构管理员',role:'admin'}]};
    if(sql.includes('SELECT e.status'))return {rows:[{status:'unknown',count:1}]};
    if(sql.includes('SELECT count(*)'))return {rows:[{count:2}]};
    return {rows:[]};
  },release:()=>released=true};
  const r=await adminSummaryReadiness({connect:async()=>client},f.config,{provider:{},fetchImpl:f.fetchImpl});
  assert.equal(calls[0],'BEGIN READ ONLY');assert.equal(calls.at(-1),'COMMIT');assert.equal(released,true);
  assert(calls.every(sql=>!/\b(INSERT|UPDATE|DELETE|ALTER)\b/.test(sql)));
  assert.equal(r.readyForRealSend,false);assert.equal(r.providerImplemented,false);assert.equal(r.writesPerformed,false);
  assert.equal(r.pendingRounds,2);assert.equal(r.recipients[0].display_name,'虚构管理员');
});
test('数据库失败回滚、释放且不透传原始错误',async t=>{
  const f=fixture(t),calls=[];let released=false;
  const client={query:async sql=>{calls.push(sql);if(sql.startsWith('SELECT'))throw Error('FAKE_SECRET_ONLY');},release:()=>released=true};
  await assert.rejects(adminSummaryReadiness({connect:async()=>client},f.config),e=>e.message==='管理员汇总数据库只读检查未完成'&&!e.stack.includes('FAKE_SECRET_ONLY'));
  assert.equal(calls.at(-1),'ROLLBACK');assert.equal(released,true);
});
