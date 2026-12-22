import {manualFixture} from '../tests/manual-notifications-fixture.mjs';
import {createApplication} from '../app/server.mjs';
import {establishSession} from '../app/security.mjs';
import {runCollection} from '../app/collection-worker.mjs';

const host='127.0.0.2',port=4336,origin='http://'+host+':'+port;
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
  f.provider.sendSummary=async()=>({status:'sent'});
  const root=(await f.pool.query("SELECT id FROM work_items WHERE type_name='需求'")).rows[0].id;
  route='/#/requirements?version='+f.version.id+'&requirement='+root+'&tab=feedback';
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
  if(!req.url.startsWith('/collection'))return application.emit('request',req,res);
  if(req.method==='POST'){
    if(req.headers.origin!==origin||busy){res.writeHead(409);return res.end();}
    busy=true;
    try{
      if(req.url==='/collection/reset')await reset();
      if(req.url==='/collection/end'){
        res.writeHead(200,{'Content-Type':'text/plain;charset=utf-8'});res.end('隔离验收已结束');
        server.close();await fixture.cleanup();return;
      }
      if(/^\/collection\/[0-3]$/.test(req.url))await advance(Number(req.url.at(-1)));
    }finally{busy=false;}
    res.writeHead(303,{Location:'/collection'});return res.end();
  }
  if(['/collection/owner','/collection/viewer'].includes(req.url)){
    const session=await establishSession(fixture.pool,{corpId:'fake',unionId:req.url.split('/').pop()});
    res.writeHead(303,{Location:route,'Set-Cookie':'vpm_session='+session.token+'; HttpOnly; SameSite=Lax; Path=/'});return res.end();
  }
  const jobs=(await fixture.pool.query('SELECT kind,status FROM notification_jobs ORDER BY planned_at')).rows;
  const admins=(await fixture.pool.query('SELECT status FROM collection_escalations')).rows;
  const reasons=(await fixture.pool.query("SELECT reason FROM audit_events WHERE action='collection.decision' ORDER BY id DESC LIMIT 6")).rows;
  const button=(path,name)=>'<form action="/collection/'+path+'" method="post"><button>'+name+'</button></form>';
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'});
  res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>反馈采集隔离验收</title><style>body{font:14px/1.7 "Microsoft YaHei",sans-serif;color:#20314e;background:#f6f8fc;margin:5% auto;max-width:760px;padding:16px}h1{font-size:21px}h2{font-size:16px}section{border-top:1px solid #dae3ef;padding:12px 0}form{display:inline-block;margin:4px}button{cursor:pointer;font:inherit;color:white;background:#345ac9;border:0;border-radius:6px;padding:7px 14px}a{color:#234fc5;margin-right:20px}p{overflow-wrap:anywhere}</style>
  <h1>反馈采集 · 隔离验收</h1><p>vkt-2　隔离客户端联调　｜　模拟渠道　｜　北京时间</p>
  <section>${stage<0?button(0,'周二 10:00 首发'):''}${stage===0?button(1,'15:00 提交 45% 反馈'):''}${stage===0||stage===1?button(2,'推进到 17:30'):''}${stage===2?button(3,'推进到周三 09:30'):''}${button('reset','重置模拟工单')}</section>
  <section><h2>通知记录</h2>${jobs.map(j=>'<p>执行者 · '+(j.kind==='initial'?'首次问卷':'待反馈提醒')+'　'+j.status+'</p>').join('')||'尚无通知'}
  ${admins.map(j=>'<p>管理员 · 未反馈汇总　'+j.status+'</p>').join('')}</section>
  <section><h2>最近处理记录</h2>${reasons.map(r=>'<p>'+r.reason.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</p>').join('')||'尚无记录'}</section>
  <section><a href="/collection/owner" target="_blank">所有者查看进度反馈</a><a href="/collection/viewer" target="_blank">查看者核对权限</a></section>
  ${button('end','结束隔离验收')}</html>`);
}
import {createServer} from 'node:http';
const server=createServer((req,res)=>handle(req,res).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end('Demo unavailable');}));
try{await reset();server.listen(port,host);}catch{await fixture?.cleanup();process.exitCode=1;}
