import {spawn} from 'node:child_process';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {appendFileSync,existsSync,renameSync,statSync,readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {createServer} from 'node:net';
import {get as httpsGet} from 'node:https';
import {loadConfig} from '../app/config.mjs';

export function record(file,event,limit=1024*1024) {
  if(existsSync(file) && statSync(file).size>=limit){
    for(let i=4;i>=0;i--){
      const src=i?file+'.'+i:file;
      if(existsSync(src))renameSync(src,file+'.'+(i+1));
    }
  }
  appendFileSync(file,new Date().toISOString()+' '+event+'\n');
}

export function retryDelay(failures) {
  return [0,60000,120000,300000][failures] ?? null;
}

async function portFree(port,host='127.0.0.1'){
  const server=createServer();
  return new Promise(resolve=>{
    server.once('error',()=>resolve(false));
    server.listen(port,host,()=>server.close(()=>resolve(true)));
  });
}

export async function ready(config){
  const url=config.origin+'/healthz';
  const signal=AbortSignal.timeout(4000);
  if(url.startsWith('http:')){
    const response=await fetch(url,{signal,redirect:'error'});
    return response.status===200 && (await response.json()).status==='ready';
  }
  return new Promise((resolve,reject)=>{
    httpsGet(url,{signal,ca:readFileSync(config.tls.certPath)},res=>{
      let body='';
      res.on('error',reject);
      res.on('data',chunk=>body+=chunk);
      res.on('end',()=>{
        try{resolve(res.statusCode===200 && JSON.parse(body).status==='ready');}
        catch{resolve(false);}
      });
    }).on('error',reject);
  });
}

export async function supervise(home){
  if(!isAbsolute(home))throw Error();
  const enabled=()=>existsSync(join(home,'app','enabled'));
  if(!enabled())return;
  const log=event=>record(join(home,'logs','host.log'),event);
  const data=join(home,'data','postgres');
  const configPath=join(home,'security','application.json');
  const config=loadConfig(configPath);
  if(!config.lan && (config.host!=='127.0.0.1'||config.origin!=='http://127.0.0.1:'+config.port))throw Error();
  // On Windows the database can keep pg_ctl's pipes open after pg_ctl exits.
  const ctl=(action,...args)=>new Promise((resolve,reject)=>{
    const job=spawn(join(home,'runtime','pgsql','bin','pg_ctl.exe'),
      [action,'-D',data,...args],{windowsHide:true,timeout:70000,stdio:'ignore'});
    job.once('error',reject);
    job.once('exit',code=>code===0?resolve():reject(Object.assign(Error(),{code})));
  });
  async function database(){
    try{await ctl('status');}
    catch(e){
      if(e.code!==3 || !await portFree(55432) || !enabled())throw Error();
      await ctl('start','-w','-t','60','-l',join(home,'logs','postgres.log'),'-o','-h 127.0.0.1 -p 55432');
      log('database started');
    }
    const pid=readFileSync(join(data,'postmaster.pid'),'utf8').split(/\r?\n/);
    if(pid[3]!=='55432'||pid[5]!=='127.0.0.1'||pid[7]?.trim()!=='ready')throw Error();
  }
  let child,failures=0,healthy=0,misses=0,next=0;
  function retry(){
    healthy=0;
    const delay=retryDelay(++failures);
    if(delay===null){log('manual check required');next=Infinity;}
    else {log('retry in '+delay/1000+'s');next=Date.now()+delay;}
  }
  log('supervisor started');
  while(enabled()){
    if(Date.now()>=next){
      try{
        await database();
        if(!child){
          if(!await portFree(config.port,config.host)) {log('application port occupied');retry();continue;}
          if(!enabled())break;
          if(JSON.stringify(loadConfig(configPath))!==JSON.stringify(config))throw Error();
          child=spawn(process.execPath,[fileURLToPath(new URL('../app/main.mjs',import.meta.url))],{
            windowsHide:true,stdio:['ignore','ignore','pipe','ipc'],
            env:{...process.env,VIKINGPM_CONFIG:configPath}
          });
          child.stderr.on('data',chunk=>log(chunk.toString().includes('数据库空闲连接已断开')?'idle connection lost':'application diagnostic'));
          child.once('error',()=>log('application launch failed'));
          child.once('close',code=>{
            log('application exited '+code);
            child=null;
            if(enabled())retry();
          });
          log('application started pid='+child.pid);
        }
        await wait(2000);
        if(!await ready(config)||!child)throw Error();
        if(!healthy)log('ready');
        if(++healthy>=3)failures=0;
        misses=0;
        next=Date.now()+60000;
      }catch{
        if(next>Date.now())continue;
        healthy=0;
        log('database or application check failed');
        if(!child || ++misses>=3)retry();
        else next=Date.now()+10000;
      }
    }
    await wait(1000);
  }
  if(child?.connected)child.send('shutdown',()=>{});
  log('maintenance requested');
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await supervise(process.argv[2]);}catch{console.error('Host configuration or runtime check failed');process.exitCode=1;}
}
