import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isAbsolute } from 'node:path';
import { resolveFunction } from './function-catalog.mjs';
import { createTeambitionSourceReader } from './version-source.mjs';

const execute = promisify(execFile);
const id = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const actions = new Map(['query','sprint-query','sfc-query','customfield-query','taskflow-query','tfs-query','task-query'].map(action=>[action,['project',action]]));
async function mapLimited(items, limit, worker) {
  const result = new Array(items.length); let next = 0, failure;
  async function run() { while (!failure) { const index = next++; if (index >= items.length) return; try { result[index] = await worker(items[index], index); } catch(error) { failure??=error; } } }
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, run));
  if(failure)throw failure;
  return result;
}
actions.set('task-detail',['task','query']);
actions.set('task-activity',['task','activity']);
export function validateTeambitionConfig(value) {
  if (!value || !isAbsolute(value.cliPath ?? '') || !/\.exe$/i.test(value.cliPath) || !id(value.organizationId) || !id(value.projectId) || (value.versionIds != null && (!Array.isArray(value.versionIds) || !value.versionIds.every(id))) || !id(value.categoryFieldId) || !id(value.functionFieldId)) throw new Error('Teambition 只读来源配置不合法');
  if (value.pollingEnabled!=null && typeof value.pollingEnabled!=='boolean')throw new Error('轮询配置不合法');
  if(value.pollIntervalSeconds!=null && (!Number.isInteger(value.pollIntervalSeconds)||value.pollIntervalSeconds<60||value.pollIntervalSeconds>86400))throw new Error('轮询间隔不合法');
  return value;
}
export function createCliQuery(cliPath, run = execute) {
  return async (action, args) => {
    if (!actions.has(action)) throw new Error('来源只允许固定的只读命令');
    try {
      const { stdout } = await run(cliPath, [...actions.get(action),...args,'--json'], {shell:false,windowsHide:true,timeout:20000,maxBuffer:8*1024*1024,encoding:'utf8'});
      const result = JSON.parse(stdout);
      if (result && [403,404].includes(result.code)) {const error=new Error('来源访问失败');error.sourceStatus=result.code;throw error;}
      if (!result || typeof result !== 'object' || Array.isArray(result) || (result.code != null && result.code !== 200) || result.errorCode || result.errorMessage || result.error || !('result' in result)) throw 0;
      return result;
    } catch (error) {
      const safe=new Error('Teambition 只读查询失败');
      safe.sourceFailureKind=error.killed===true&&error.signal==='SIGTERM'?'timeout':'query_failed';
      let value;try{value=JSON.parse(error.stdout ?? '{}');}catch{}
      const status=value?.code ?? error.sourceStatus;
      if ([403,404].includes(status)) safe.sourceStatus=status;
      if(status===429)safe.sourceFailureKind='rate_limited';
      if(status===403)safe.sourceFailureKind='forbidden';
      if(status===404)safe.sourceFailureKind='not_found';
      throw safe;
    }
  };
}
function rows(page) {
  if (!Array.isArray(page.result) || page.nextPageToken) throw new Error('来源定义不完整');
  return page.result;
}
function names(definitions) {
  const map = {};
  for (const item of definitions) {
    const key = item.id ?? item._id;
    if (!id(key) || typeof item.name !== 'string' || !item.name.trim() || key in map) throw new Error('来源定义不合法');
    map[key] = item.name;
  }
  return map;
}
export function createTeambitionSource(config, query = createCliQuery(config.cliPath)) {
  validateTeambitionConfig(config);
  function allowedProject(projectId) {
    if (projectId !== config.projectId) throw new Error('来源超出已批准项目范围');
  }
  async function projectFor(projectId,run=query) {
    allowedProject(projectId);
    const projects = rows(await run('query',['--project-id',projectId]));
    const project = projects.find(p => p.id === projectId);
    if (projects.length !== 1 || project?.organizationId !== config.organizationId || typeof project.name !== 'string') throw new Error('来源企业或项目不匹配');
    return project;
  }
  async function listRows(action,args) {
    const items=[],seen=new Set();let pageToken='';
    for(let page=0;page<100;page++) {
      const response=await query(action,[...args,'--page-size','500',...(pageToken?['--page-token',pageToken]:[])]);
      if(!response || !Array.isArray(response.result) || (response.nextPageToken!=null && typeof response.nextPageToken!=='string')) throw new Error('来源迭代分页不完整');
      items.push(...response.result);const next=response.nextPageToken||'';
      if(!next)return items;
      if(seen.has(next))throw new Error('来源迭代分页重复');seen.add(next);pageToken=next;
    }
    throw new Error('来源迭代分页未完成');
  }
  async function getVersion(projectId, versionId, {activeOnly=false,run=query}={}) {
    const project=await projectFor(projectId,run);
    const versions = rows(await run('sprint-query',['--project-id',projectId,'--id',versionId]));
    const version = versions.find(v => (v.id ?? v._id) === versionId && (v.projectId ?? v._projectId) === projectId);
    if (versions.length !== 1 || !version || typeof version.name !== 'string') throw new Error('来源迭代不匹配');
    if (activeOnly && version.status !== 'active') throw new Error('只能选择进行中的来源迭代');
    return {projectId,versionId,projectName:project.name,versionName:version.name,startDate:version.startDate??null,dueDate:version.dueDate??null,status:version.status,uniqueIdPrefix:typeof project.uniqueIdPrefix==='string'&&project.uniqueIdPrefix.trim()?project.uniqueIdPrefix:null};
  }
  async function listVersions() {
    const [project,versions]=await Promise.all([projectFor(config.projectId),listRows('sprint-query',['--project-id',config.projectId])]);
    const seen=new Set();
    return versions.map(version=>({version,versionId:version?.id ?? version?._id,versionProjectId:version?.projectId ?? version?._projectId})).filter(({version,versionId,versionProjectId})=>versionProjectId===config.projectId&&version.status==='active'&&id(versionId)&&typeof version.name==='string'&&version.name.trim()&&!seen.has(versionId)&&seen.add(versionId)).map(({version,versionId})=>({projectId:config.projectId,versionId,projectName:project.name,versionName:version.name,startDate:version.startDate??null,dueDate:version.dueDate??null,status:version.status,uniqueIdPrefix:typeof project.uniqueIdPrefix==='string'&&project.uniqueIdPrefix.trim()?project.uniqueIdPrefix:null}));
  }
  async function readActivities(taskId,run=query){
        if(!id(taskId))throw new Error('来源任务标识不合法');
        const group=[]; let pageToken; const cursors=new Set(), eventIds=new Set();
        for(let page=0;page<100;page++) {
          const data=await run('task-activity',['--task-id',taskId,'--actions=','--page-size','100',...(pageToken?['--page-token',pageToken]:[])]);
          if(!Array.isArray(data.result) || (data.nextPageToken!=null && typeof data.nextPageToken!=='string'))throw new Error('来源动态分页不合法');
          for(const activity of data.result){if(eventIds.has(activity.id))throw new Error('来源动态重复');eventIds.add(activity.id);group.push({sourceTaskId:taskId,activity});}
          pageToken=data.nextPageToken || '';
          if(!pageToken)break;
          if(page===99 || (cursors.has(pageToken)&&!data.result.length))throw new Error('来源动态分页未完成');
          cursors.add(pageToken);
        }
        return group;

  }
  return {
    projectId:config.projectId,
    listVersions,
    async readHistory({projectId,sourceTaskId}){allowedProject(projectId);return {activities:await readActivities(sourceTaskId)};},
    getVersion,
    getSelectableVersion:(projectId,versionId)=>getVersion(projectId,versionId,{activeOnly:true}),
    async read({projectId,sourceVersionId,knownTaskIds=[],includeActivities=true}) {
      const started=Date.now(),diagnostics={queries:{}};
      const runQuery=query;
      const trackedQuery=async(action,args)=>{
        const start=Date.now(),entry=diagnostics.queries[action]??={count:0,elapsedMs:0};entry.count++;
        try{return await runQuery(action,args);}catch(error){
          const safe=new Error('来源查询失败');if([403,404].includes(error.sourceStatus))safe.sourceStatus=error.sourceStatus;
          safe.sourceQueryFailure={action,kind:['timeout','rate_limited','forbidden','not_found'].includes(error.sourceFailureKind)?error.sourceFailureKind:'query_failed',...(args.includes('--task-id')&&id(args[args.indexOf('--task-id')+1])?{taskId:args[args.indexOf('--task-id')+1]}:{})};throw safe;
        }finally{entry.elapsedMs+=Date.now()-start;}
      };
      try {
      const project=await getVersion(projectId,sourceVersionId,{run:trackedQuery});
      const args = ['--project-id',projectId];
      const types = rows(await trackedQuery('sfc-query',args));
      const typeNames = names(types);
      const workflowIds = [...new Set(types.map(t=>t._taskflowId ?? t.taskflowId))];
      if (!workflowIds.length || !workflowIds.every(id)) throw new Error('任务类型缺少工作流绑定');
      const workflowNames=names(rows(await trackedQuery('taskflow-query',[...args,'--id',workflowIds.join(',')])));
      if(workflowIds.some(id=>!Object.hasOwn(workflowNames,id)))throw new Error('工作流名称定义不完整');
      const statusGroups = await Promise.all(workflowIds.map(async workflowId => rows(await trackedQuery('tfs-query',[...args,'--taskflow-id',workflowId])).map(status=>({...status,workflowId}))));
      const statuses = statusGroups.flat();
      const statusNames = names(statuses);
      const definitions = rows(await trackedQuery('customfield-query',[...args,'--id',config.categoryFieldId+','+config.functionFieldId]));
      for (const [fieldId,name] of [[config.categoryFieldId,'工单分类'],[config.functionFieldId,'职能']]) {
        const matches = definitions.filter(f => (f.id ?? f._id) === fieldId);
        if (matches.length !== 1 || matches[0].name !== name || matches[0].type !== 'dropDown') throw new Error('来源字段绑定不匹配');
      }
      const functionDefinition=definitions.find(f=>(f.id??f._id)===config.functionFieldId);
      const functionOptions=Array.isArray(functionDefinition?.choices)?functionDefinition.choices.map(choice=>typeof choice==='string'?choice:choice.value).filter(value=>typeof value==='string'):[];
      const fieldMap = {category:config.categoryFieldId,function:config.functionFieldId,typeNames,statusNames};
      const read = createTeambitionSourceReader({projectId,versionId:sourceVersionId,fieldMap,listTasks:({pageSize,pageToken}) => trackedQuery('task-query',[
        ...args,'--tql',`sprintId = '${sourceVersionId}' AND isArchived = false ORDER BY updated DESC`,'--page-size',String(pageSize),
        ...(pageToken ? ['--page-token',pageToken] : [])
      ])});
      const snapshot = await read();
      const currentIds=new Set(snapshot.items.map(item=>item.sourceTaskId)),targetVersions=new Map();
      const reconciliations=await mapLimited(knownTaskIds.filter(id=>!currentIds.has(id)),4,async taskId=>{
        if(!id(taskId))throw new Error('来源任务标识不合法');
        let detail;
        try {const found=rows(await trackedQuery('task-detail',['--task-id',taskId,'--include-archived']));if(found.length>1)throw new Error('任务详情不唯一');detail=found[0];}
        catch(error){if(error.sourceStatus===403){return {sourceTaskId:taskId,presence:'access_restricted'};}if(error.sourceStatus===404){return {sourceTaskId:taskId,presence:'missing_unknown'};}throw error;}
        if(detail && (detail.id ?? detail.taskId)!==taskId)throw new Error('任务详情对象不匹配');
        const presence=!detail?'missing_unknown':detail.isDeleted===true?'deleted_confirmed':detail.isArchived===true?'archived':(id(detail.projectId)&&detail.projectId!==projectId)||(detail.projectId===projectId&&(detail.sprintId===null||id(detail.sprintId))&&detail.sprintId!==sourceVersionId)?'out_of_scope':'missing_unknown';
        let scopeTarget;
        if(presence==='out_of_scope') {
          const targetId=detail.sprintId??null;
          let versionName=null;
          if(detail.projectId===projectId&&id(targetId)) {
            if(!targetVersions.has(targetId)) {
              targetVersions.set(targetId,(async()=>{const versions=rows(await trackedQuery('sprint-query',[...args,'--id',targetId]));return versions.find(v=>(v.id??v._id)===targetId)?.name??null;})());
            }
            versionName=await targetVersions.get(targetId);
          }
          scopeTarget={projectId:detail.projectId,versionId:targetId,versionName};
        }
        return {sourceTaskId:taskId,presence,...(scopeTarget?{scopeTarget}:{})};
      });
      // shortcut: six concurrent activity reads; lower this if Teambition rate limits the source.
      const activityGroups = includeActivities ? await mapLimited(snapshot.items,6,item=>readActivities(item.sourceTaskId,trackedQuery)) : [];
      const activities=includeActivities?activityGroups.flat():undefined;
      diagnostics.elapsedMs=Date.now()-started;
      return {...snapshot,reconciliations,activities,sourceDiagnostics:diagnostics,versionMetadata:{startDate:project.startDate,dueDate:project.dueDate,status:project.status},binding:{uniqueIdPrefix:project.uniqueIdPrefix,organizationId:config.organizationId,categoryFieldId:config.categoryFieldId,functionFieldId:config.functionFieldId,functionOptions,typeNames,statusNames,statusDefinitions:statuses.map(status=>({id:status.id??status._id,name:status.name,workflowId:status.workflowId,workflowName:workflowNames[status.workflowId]}))}};
      }catch(error){const safe=new Error('Teambition 来源读取未完成');diagnostics.elapsedMs=Date.now()-started;if(error.sourceQueryFailure)diagnostics.failure=error.sourceQueryFailure;safe.sourceDiagnostics=diagnostics;throw safe;}
    }
  };
}