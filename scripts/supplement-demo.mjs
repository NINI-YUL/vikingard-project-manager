import {createServer} from 'node:http';
import {manualFixture} from '../tests/manual-notifications-fixture.mjs';
import {createApplication} from '../app/server.mjs';
import {establishSession} from '../app/security.mjs';
import {syncVersion} from '../app/version-source.mjs';

const f=await manualFixture();
const host='127.0.0.4',port=4340,origin='http://'+host+':'+port;
const app=createApplication(f.pool,{host,port,origin,loginEnabled:true,dingtalk:{corpId:'fake'}});
try{
  await f.pool.query("UPDATE managed_versions SET sync_start_at='2026-12-01'");
  await f.pool.query("UPDATE status_mappings SET markers=$1 WHERE status_id='active'",[JSON.stringify(['development_start'])]);
  const source=await f.source.read(),task=source.items[1].sourceTaskId;
  source.activities=[{sourceTaskId:task,activity:{id:'demo-start',boundToObjectId:task,boundToObjectType:'task',
    action:'update.taskflowstatus',createTime:'2026-12-19T00:00:00Z',content:{tfsId:'active',oldTfsId:'future'}}}];
  const sync=await syncVersion(f.pool,f.version.id,async()=>source,{actorId:f.owner.id,reason:'隔离补录验收'});
  if(sync.status!=='succeeded')throw Error('Fixture sync failed');
  const root=(await f.pool.query("SELECT id FROM work_items WHERE type_name='需求'")).rows[0].id;
  const server=createServer(async(req,res)=>{
    if(req.headers.host!==host+':'+port){res.writeHead(400);return res.end();}
    if(req.url==='/owner'||req.url==='/viewer'){
      const session=await establishSession(f.pool,{corpId:'fake',unionId:req.url.slice(1)});
      res.writeHead(303,{Location:'/#/requirements?version='+f.version.id+'&requirement='+root,
        'Set-Cookie':'vpm_session='+session.token+'; HttpOnly; SameSite=Lax; Path=/'});
      return res.end();
    }
    app.emit('request',req,res);
  });
  server.listen(port,host);
  process.once('SIGINT',()=>server.close(()=>f.cleanup()));
}catch{await f.cleanup();process.exitCode=1;}
