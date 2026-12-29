import {createServer} from 'node:http';
import {manualFixture} from '../tests/manual-notifications-fixture.mjs';
import {createApplication} from '../app/server.mjs';
import {establishSession} from '../app/security.mjs';
import {enrollVersion,syncVersion} from '../app/version-source.mjs';
import {dayOf} from '../app/management-engine.mjs';
import {readJson} from '../app/config.mjs';

const db=readJson(process.env.VIKINGPM_TEST_CONFIG);
if(db.host!=='127.0.0.1'||db.database!=='vikingpm_p01p02_test'||db.user!=='vikingpm_migrator')throw Error('需要隔离测试库');
const f=await manualFixture();
const host='127.0.0.8',port=4394,origin='http://'+host+':'+port;
const app=createApplication(f.pool,{host,port,origin,loginEnabled:true,dingtalk:{corpId:'fake'}});
try{
  const source=await f.source.read(),task=source.items[1].sourceTaskId;
  const recent=n=>dayOf(Date.now()-n*86400000)+'T10:00:00+08:00';
  const previous=await enrollVersion(f.pool,{corpId:'fake',projectId:source.items[0].rawSource.projectId,projectName:'隔离项目',
    versionId:'f'.repeat(24),versionName:'3.6.1 领地建设',ownerId:f.owner.id,reason:'隔离明细验收'},f.owner.id);
  await f.pool.query("UPDATE managed_versions SET display_name='3.6.2 冬日庆典' WHERE id=$1",[f.version.id]);
  await f.pool.query('UPDATE managed_versions SET sync_start_at=$1',[recent(390)]);
  await f.pool.query("UPDATE people SET display_name='周宁',position='客户端' WHERE id=$1",[f.people.worker.id]);
  source.activities=[{sourceTaskId:task,activity:{id:'start',boundToObjectId:task,boundToObjectType:'task',creatorId:'tb-worker',
    action:'update.taskflowstatus',createTime:recent(22),content:{tfsId:'active',oldTfsId:'future'}}}];
  const sync=await syncVersion(f.pool,f.version.id,async()=>source,{actorId:f.owner.id,reason:'隔离参与度验收'});
  if(sync.status!=='succeeded')throw Error('隔离同步失败');
  const testId='e'.repeat(24);
  source.items[1].sourceStatusId='done';
  source.items[1].status='已完成';
  source.items.push({...source.items[1],title:'隔离测试任务',sourceTaskId:testId,visibleKey:'3',
    typeName:'测试任务',functionName:null,sourceStatusId:'future',status:'待开始',executorSourceId:null,
    rawSource:{...source.items[1].rawSource,id:testId,uniqueId:3}});
  source.activities.push({sourceTaskId:task,activity:{...source.activities[0].activity,id:'finish',
    createTime:recent(8),content:{tfsId:'done',oldTfsId:'active'}}});
  await f.pool.query("INSERT INTO management_rules(scope,scope_key,values) VALUES('system','system',$1) ON CONFLICT(scope,scope_key) DO UPDATE SET values=excluded.values",[JSON.stringify({foundation:['客户端'],detail:[]})]);
  const team=[['黎川','服务端',338,230],['孟欣','美术',293,150],['何青','动效',166,14],['郑远','策划',88,5],['林可','测试',55,0]];
  for(const [i,[name,position,begin,finish]] of team.entries()){
    const executor='worker-'+i,root=(100+i).toString().padStart(24,'0'),work=(200+i).toString().padStart(24,'0');
    const {rows:[person]}=await f.pool.query('INSERT INTO people(id,display_name,position) VALUES(gen_random_uuid(),$1,$2) RETURNING id',[name,position]);
    await f.pool.query("INSERT INTO identity_mappings(person_id,corp_id,union_id,confirmed) VALUES($1,'fake',$2,true)",[person.id,executor]);
    await f.pool.query('INSERT INTO executor_identity_mappings(source_project_id,executor_source_id,person_id,confirmed_by,enabled) VALUES($1,$2,$3,$4,true)',[f.projectId,executor,person.id,f.owner.id]);
    const clone=(base,key,num,parent)=>({...base,sourceTaskId:key,visibleKey:String(num),parentSourceTaskId:parent,rawSource:{...base.rawSource,id:key,uniqueId:num}});
    source.items.push(clone(source.items[0],root,100+i,null),{...clone(source.items[1],work,200+i,root),executorSourceId:executor,sourceStatusId:finish?'done':'active',status:finish?'已完成':'开发中'},
      clone(source.items[2],String(300+i).padStart(24,'0'),300+i,root));
    for(const [k,ago] of [begin,finish].entries())if(ago)source.activities.push({sourceTaskId:work,activity:{...source.activities[k].activity,id:work+'-'+k,boundToObjectId:work,creatorId:executor,createTime:recent(ago)}});
  }
  const older={items:[],activities:[],binding:source.binding};
  for(const [i,batch] of [source,older].entries()){
    const titles=i?['领地发布准备','建筑升级','优化升级倒计时','修复仓库领取异常','调整领地入口','修复建造队列']:
      ['庆典发布准备','雪原探险奖励','调整兑换确认弹窗','修复跨日进度','检查资源清单','修复活动红点'];
    const root=i?'9'.repeat(24):source.items[0].sourceTaskId;
    if(i)batch.items.push({...source.items[0],sourceTaskId:root,rawSource:{...source.items[0].rawSource,id:root,uniqueId:800}});
    for(const [j,title] of titles.entries()){
      const num=108201-i*300+j,id=String(num).padStart(24,'0');
      batch.items.push({...source.items[1],sourceTaskId:id,title,visibleKey:String(num),functionName:null,
        typeName:[3,5].includes(j)?'缺陷':'任务',category:j===2?'验收总单':null,parentSourceTaskId:[1,2].includes(j)?root:null,
        rawSource:{...source.items[1].rawSource,id,uniqueId:num}});
      for(const {activity} of source.activities.slice(0,2))batch.activities.push({sourceTaskId:id,
        activity:{...activity,id:id+activity.id,boundToObjectId:id}});
    }
  }
  const prior=await syncVersion(f.pool,previous.id,async()=>older,{actorId:f.owner.id,reason:'隔离旧迭代'});
  if(prior.status!=='succeeded')throw Error('隔离旧迭代同步失败');
  const second=await syncVersion(f.pool,f.version.id,async()=>source,{actorId:f.owner.id,reason:'隔离完成与调优阶段'});
  if(second.status!=='succeeded')throw Error('隔离阶段同步失败');
  const server=createServer(async(req,res)=>{
    if(req.headers.host!==host+':'+port||req.method!=='GET'){res.writeHead(403);return res.end();}
    if(req.url==='/viewer'){
      let session;
      try{
        session=await establishSession(f.pool,{corpId:'fake',unionId:'viewer'});
      }catch{
        res.writeHead(503,{'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'});
        return res.end('隔离预览登录失败，请稍后重试。');
      }
      res.writeHead(303,{Location:'/#/participation','Cache-Control':'no-store',
        'Set-Cookie':'vpm_session='+session.token+'; HttpOnly; SameSite=Lax; Path=/'});
      return res.end();
    }
    if(req.url.startsWith('/auth/')){res.writeHead(403);return res.end();}
    app.emit('request',req,res);
  });
  server.once('error',async()=>{await f.cleanup();process.exitCode=1;});
  server.listen(port,host);
  const stop=()=>server.close(()=>f.cleanup());
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  setTimeout(stop,4*3600000).unref();
}catch{await f.cleanup();process.exitCode=1;}
