import {reconcilePendingReceipts} from '../app/manual-notifications.mjs';
import {seedReport,seedPriorRound} from '../tests/collection-report-fixture.mjs';
import {refreshFeedbackBatch} from '../app/feedback.mjs';
const reportMode=process.argv.includes('--report');
import {manualFixture} from '../tests/manual-notifications-fixture.mjs';
import {createApplication} from '../app/server.mjs';
import {establishSession} from '../app/security.mjs';
import {runCollection} from '../app/collection-worker.mjs';

const roundsMode=process.argv.includes('--rounds');
const host=roundsMode?'127.0.0.3':'127.0.0.2',port=Number(process.env.VIKINGPM_DEMO_PORT)||(roundsMode?4337:4336),origin='http://'+host+':'+port;
const config={host,port,origin,loginEnabled:true,dingtalk:{corpId:'fake'}};
const points=['15T10:00','15T15:00','15T17:30','16T09:30'];
const time=n=>new Date('2026-12-'+points[n]+':00+08:00');
let fixture,application,route,stage,busy=false,records;
async function reset(){
  const f=await manualFixture();
  await fixture?.cleanup();
  fixture=f;records=[];stage=-1;
  await f.pool.query("UPDATE tracking_periods SET started_at='2026-11-01'");
  f.binding.receiptWriteback=true;
  f.provider.send=async job=>({status:'accepted',recordId:job.id});
  f.provider.reconcile=async job=>({status:'sent',recordId:job.id,source:'workflow_writeback',receiptAt:job.planned_at.toISOString()});
  const root=(await f.pool.query("SELECT id FROM work_items WHERE type_name='需求'")).rows[0].id;
  route='/#/requirements?version='+f.version.id+'&requirement='+root+'&tab=feedback';
  if(reportMode){
    route='/#/anomalies?tab=collection';
    await seedReport(f,true);
    const sample=(num,progress)=>({id:'report-'+num,createdTime:Date.now()-500,createdBy:{unionId:'worker'},
      fields:{'TB工单id':'vkt-'+num,'任务':null,'提交人':{unionId:'worker'},'当前进度百分比':progress,'当前情况':{name:'进度正常'}}});
    const snapshot=await f.source.read();
    for(let num=6;num<=18;num++){
      const record=sample(num,0.6);
      record.fields['任务']=snapshot.items.find(i=>i.visibleKey===String(num)).title;
      records.push(record);
    }
    await f.pool.query("UPDATE collection_requests SET started_at=now()-interval '2 minutes',sent_at=sent_at-interval '2 minutes'");
    await f.pool.query("UPDATE notification_jobs SET planned_at=now()-interval '2 minutes'");
    await f.pool.query("UPDATE notification_jobs SET status='unknown' WHERE work_item_id=(SELECT id FROM work_items WHERE visible_key='5')");
    await f.pool.query("UPDATE collection_requests SET sent_at=NULL WHERE work_item_id=(SELECT id FROM work_items WHERE visible_key='5')");
    if(roundsMode){
      await seedPriorRound(f,true);
      await f.pool.query(`UPDATE collection_requests r SET closed_at=now(),outcome='escalation_pending',
        started_at=now()-interval '1 day',sent_at=now()-interval '1 day'
        FROM work_items w WHERE r.work_item_id=w.id AND w.visible_key IN ('19','20')`);
      await f.pool.query("UPDATE notification_jobs n SET planned_at=r.started_at FROM collection_requests r WHERE n.request_id=r.id AND r.outcome='escalation_pending'");
      const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai'}).format(new Date());
      const at=time=>new Date(date+'T'+time+':00+08:00');
      await f.pool.query(`UPDATE collection_requests r SET
        started_at=CASE WHEN closed_at IS NULL THEN $1::timestamptz ELSE $2::timestamptz END,
        sent_at=CASE WHEN closed_at IS NULL THEN $1::timestamptz ELSE $2::timestamptz END,
        closed_at=CASE WHEN closed_at IS NOT NULL THEN $3::timestamptz END
        FROM work_items w WHERE w.id=r.work_item_id AND w.visible_key='23'`,[at('10:00'),at('08:30'),at('09:15')]);
      await f.pool.query(`UPDATE notification_jobs n SET planned_at=CASE WHEN n.kind='reminder'
        THEN $1 ELSE r.started_at END FROM collection_requests r JOIN work_items w ON w.id=r.work_item_id
        WHERE n.request_id=r.id AND w.visible_key='23'`,[at('17:30')]);
      const prior=sample(23,0.45);
      prior.fields['任务']=snapshot.items.find(i=>i.visibleKey==='23').title;
      prior.createdTime=+at('09:15');
      records.push(prior);
    }
    const sourceIds=(await f.pool.query('SELECT id FROM feedback_sources')).rows.map(s=>s.id);
    await refreshFeedbackBatch(f.pool,f.owner,{sourceIds,versionId:f.version.id,reason:'虚构采集列表反馈'},f.source,async()=>records);
  }
  application=createApplication(f.pool,config,{notificationProvider:f.provider,feedbackReader:async()=>records,source:f.source});
}
async function advance(n){
  if(n<=stage||n>stage+1&&!(stage===0&&n===2))return;
  if(n===1)records.push({id:'demo-response',createdTime:+time(n),createdBy:{unionId:'worker'},fields:{'TB工单id':'vkt-2','任务':'隔离客户端联调','提交人':{unionId:'worker'},'当前进度百分比':0.45,'当前情况':{name:'进度正常'}}});
  const opts={corpId:'fake',provider:fixture.provider,source:fixture.source,readRecords:async()=>records,recovery:true};
  await runCollection(fixture.pool,opts,time(n));
  await runCollection(fixture.pool,opts,new Date(+time(n)+60000));
  stage=n;
}
async function handle(req,res){
  if(req.headers.host!==host+':'+port){res.writeHead(400);return res.end();}
  if(reportMode&&req.url.startsWith('/api/notifications/collection?')&&!req.url.includes('follow=only'))
    await reconcilePendingReceipts(fixture.pool,fixture.provider,'fake');
  if(req.url!=='/collection'&&!req.url.startsWith('/collection/'))return application.emit('request',req,res);
  if(req.method==='POST'){
    if(req.headers.origin!==origin||busy){res.writeHead(409);return res.end();}
    busy=true;
    try{
      if(req.url==='/collection/reset')await reset();
      if(req.url==='/collection/end'){
        res.writeHead(200,{'Content-Type':'text/plain;charset=utf-8'});res.end('隔离验收已结束');
        server.close();await fixture.cleanup();return;
      }
      if(!reportMode&&/^\/collection\/[0-3]$/.test(req.url))await advance(Number(req.url.at(-1)));
    }finally{busy=false;}
    res.writeHead(303,{Location:'/collection'});return res.end();
  }
  if(['/collection/owner','/collection/viewer'].includes(req.url)){
    const session=await establishSession(fixture.pool,{corpId:'fake',unionId:req.url.split('/').pop()});
    res.writeHead(303,{Location:route,'Set-Cookie':'vpm_session='+session.token+'; HttpOnly; SameSite=Lax; Path=/'});return res.end();
  }
  if(reportMode){
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'});
    return res.end('<meta charset="utf-8"><title>反馈采集隔离验收</title><h2>反馈采集 · 虚构工单与模拟渠道</h2><p><a href="/collection/owner">进入反馈采集</a></p><form method="post" action="/collection/reset"><button>重置模拟数据</button></form><form method="post" action="/collection/end"><button>结束隔离验收</button></form>');
  }
  const jobs=(await fixture.pool.query('SELECT kind,status FROM notification_jobs ORDER BY planned_at')).rows;
  const admins=(await fixture.pool.query('SELECT \'待跟进\' AS status FROM collection_requests WHERE outcome=\'escalation_pending\'')).rows;
  const reasons=(await fixture.pool.query("SELECT reason FROM audit_events WHERE action='collection.decision' ORDER BY id DESC LIMIT 6")).rows;
  const button=(path,name)=>'<form action="/collection/'+path+'" method="post"><button>'+name+'</button></form>';
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'});
  res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>反馈采集隔离验收</title><style>body{font:14px/1.7 "Microsoft YaHei",sans-serif;color:#20314e;background:#f6f8fc;margin:5% auto;max-width:760px;padding:16px}h1{font-size:21px}h2{font-size:16px}section{border-top:1px solid #dae3ef;padding:12px 0}form{display:inline-block;margin:4px}button{cursor:pointer;font:inherit;color:white;background:#345ac9;border:0;border-radius:6px;padding:7px 14px}a{color:#234fc5;margin-right:20px}p{overflow-wrap:anywhere}</style>
  <h1>反馈采集 · 隔离验收</h1><p>vkt-2　隔离客户端联调　｜　模拟渠道　｜　北京时间</p>
  <section>${stage<0?button(0,'周二 10:00 首发'):''}${stage===0?button(1,'15:00 提交 45% 反馈'):''}${stage===0||stage===1?button(2,'推进到 17:30'):''}${stage===2?button(3,'推进到周三 09:30'):''}${button('reset','重置模拟工单')}</section>
  <section><h2>通知记录</h2>${jobs.map(j=>'<p>执行者 · '+(j.kind==='initial'?'首次问卷':'待反馈提醒')+'　'+j.status+'</p>').join('')||'尚无通知'}
  ${admins.map(j=>'<p>管理员 · 网站　'+j.status+'</p>').join('')}</section>
  <section><h2>最近处理记录</h2>${reasons.map(r=>'<p>'+r.reason.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</p>').join('')||'尚无记录'}</section>
  <section><a href="/collection/owner" target="_blank">所有者查看进度反馈</a><a href="/collection/viewer" target="_blank">查看者核对权限</a></section>
  ${button('end','结束隔离验收')}</html>`);
}
import {createServer} from 'node:http';
const server=createServer((req,res)=>handle(req,res).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end('Demo unavailable');}));
try{await reset();server.listen(port,host);}catch{await fixture?.cleanup();process.exitCode=1;}
