import {setupProgressFeedback} from './progress-feedback-ui.js';
import { renderHistoryPage } from './history-ui.js';
import { positions as POSITION_NAMES } from '../position-catalog.mjs';
import { setupManagement } from './management-ui.js';
import { functions as FUNCTION_NAMES } from '../function-catalog.mjs';
const ROLE_NAMES = { none: '无后台权限', viewer: '查看者', admin: '系统管理员', owner: '系统所有者' };
const SYNC_NAMES = { never: '待首次同步', running: '同步中', succeeded: '同步成功', failed: '同步失败，保留原数据' };
const PRESENCE_NAMES = {
  current: '本次可读',
  archived: '来源已归档',
  out_of_scope: '已移出管理范围',
  access_restricted: '来源访问受限，原因待核对',
  missing_unknown: '来源缺失，原因不明',
  deleted_confirmed: '来源明确标记删除'
};
const ISSUE_NAMES = {
  missing_function: '缺少职能',
  unknown_task_type: '未知任务类型',
  unknown_status: '未知来源状态',
  customfields_missing: '自定义字段结构缺失',
  missing_title: '缺少标题',
  parent_missing: '父任务未纳入',
  self_parent: '父任务指向自身'
};
const state = {
  actor: null,
  actualTimeReady: false,
  currentFactsSync: false,
  syncProgress: null,
  versions: null,
  management: new Map(),
  tasks: new Map(),
  filters: new Map(),
  expandedTasks: new Set(),
  actionTab: 'delivery',
  versionRailCollapsed: false,
  personRailCollapsed: false,
  personnel: new Map(),
  anomalies: null,
  versionTaskContext: null,
  taskDrawer: null,
  routeRevision: 0
};

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const $ = id => document.getElementById(id);

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = String(text);
  return element;
}

function link(text, href, className) {
  const element = node('a', className, text);
  element.href = href;
  return element;
}

function button(label, onClick, className = 'button small') {
  const element = node('button', className, label);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

function loading(text = '正在读取本机数据，请等待结果…') {
  return node('div', 'loading', text);
}

function errorCard(message, retry) {
  const box = node('div', 'error-box');
  box.append(node('p', null, message));
  if (retry) box.append(button('重试', retry));
  return box;
}

function emptyCard(message) {
  return node('div', 'empty', message);
}

function setTitle(title, sub) {
  $('page-title').textContent = title;
  $('page-sub').textContent = sub;
  $('page-sub').hidden = !sub;
}

function showMessage(text, kind = 'info') {
  const element = $('message');
  element.textContent = text;
  element.className = 'message' + (kind === 'error' ? ' error' : kind === 'success' ? ' success' : '');
  element.hidden = false;
}

function clearMessage() {
  const element = $('message');
  element.hidden = true;
  element.textContent = '';
}

function formatDate(value) {
  if (!value) return '尚无记录';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '时间未知';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

function formatRiskDay(value) {
  if (!value) return '/';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '/';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(date);
}

function formatRiskDateTime(value) {
  if (!value) return '/';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '/';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(date);
  const get = name => parts.find(part => part.type === name)?.value || '';
  return get('year') + '-' + get('month') + '-' + get('day') + ' ' + get('hour') + ':' + get('minute');
}

function riskNoteValues(note) {
  const values = { '风险原因': '/', '预估延期时间': '/', '所需协助': '/' };
  for (const line of String(note || '').split(/\r?\n/)) {
    const index = line.indexOf('：');
    if (index > 0 && Object.hasOwn(values, line.slice(0, index))) values[line.slice(0, index)] = line.slice(index + 1).trim() || '/';
  }
  return '原因：' + values['风险原因'] + '\n延期时间：' + values['预估延期时间'] + '\n协助：' + values['所需协助'];
}

function formatDay(value) {
  if (!value) return '日期未配置';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '日期未知';
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function dayValue(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function dayKey(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function timelineShortDay(value) {
  const key = dayKey(value);
  return key ? key.slice(5).replace('-', '.') : value ? '日期未知' : '未配置';
}

function timelineTone(item) {
  if (item.due?.overdue) return 'risk';
  if (['delivered', 'non_delivery'].includes(item.semantic)) return 'done';
  if (item.semantic === 'not_started') return 'pending';
  return item.semantic ? 'active' : 'unknown';
}

export function actualTimelineSpan(item, todayKey = dayKey(new Date()), now = new Date()) {
  const unknownState=item.historySync==='pending'?'history_pending':item.historySync==='failed'?'history_failed':'unknown';
  const timing = item.typeName?.includes('测试') ? item.timing?.test : item.timing?.development;
  const rounds = Array.isArray(timing?.rounds) ? timing.rounds : [];
  if (!rounds.length) return { state: item.semantic === 'not_started' ? 'not_started' : unknownState };
  if (rounds.every(round => !round.start) && dayKey(rounds.at(-1).end)) return { state: 'unknown', end: rounds.at(-1).end };
  if ((timing.unknown && !timing.dateCorrected) || !todayKey) return { state: unknownState };
  for (const round of rounds) {
    const start = dayKey(round?.start), end = dayKey(round?.end);
    if (!start || round.unknown || (round.end != null && (!end || end < start))) return { state: unknownState };
  }
  const start = rounds[0].start, startKey = dayKey(start);
  const startsLater = value => dayKey(value) > todayKey || (dayKey(value) === todayKey && !/^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(value) > new Date(now));
  if (startsLater(start)) return { state: 'not_started' };
  if (rounds.some(round => startsLater(round.start))) return { state: unknownState };
  const end = rounds.at(-1).end ?? null, endKey = end ? dayKey(end) : todayKey;
  if (endKey < startKey) return { state: unknownState };
  const ended = end !== null;
  const terminal = ['delivered', 'non_delivery'].includes(item.semantic);
  return {
    state: ended ? 'done' : 'doing', start, startKey, end, endKey, ended,
    completed: ended && terminal, terminal, durationUnverified: Boolean(timing.durationUnverified), workingDays: timing.workingDays ?? null
  };
}

function timelineEstimateText(item) {
  const start = timelineShortDay(item.plannedStartAt), end = timelineShortDay(item.plannedDueAt);
  if (start === '未配置' && end === '未配置') return '估：未配置';
  return '估：' + start + ' - ' + end + (item.planWorkingDays === null || item.planWorkingDays === undefined ? '' : ' · ' + item.planWorkingDays + '个工作日');
}

function timelineStatusText(item) {
  const status = item.rawStatus || '状态未知';
  if (['delivered', 'non_delivery'].includes(item.semantic)) return status;
  const feedback = item.risk?.feedback;
  if (!feedback || feedback.progressPercent == null || !feedback.situation || !feedback.submittedAt) return status;
  return status + '·' + feedback.progressPercent + '%·' + feedback.situation + '（' + formatRiskDateTime(feedback.submittedAt) + '）';
}

export function timelineActualText(actual, {historical = false} = {}) {
  if (historical) return '实：' + (actual.start ? timelineShortDay(actual.start) : '未知') + ' - ' + (actual.end ? timelineShortDay(actual.end) : '未知') + ' · ' + (actual.workingDays === null || actual.workingDays === undefined ? '不可计算' : actual.workingDays + '个工作日');
  if(actual.state==='history_pending')return '实：历史待同步';
  if(actual.state==='history_failed')return '实：历史同步未完成，请重试';
  if (actual.state === 'not_started') return '实：未开始';
  if (actual.state === 'unknown') return actual.end ? '实：未知 - ' + timelineShortDay(actual.end) : '实：实际时间不可判断';
  const end = actual.ended ? timelineShortDay(actual.end) : '';
  const suffix = actual.completed ? (actual.workingDays !== null && actual.workingDays !== undefined ? '已完成 ' + actual.workingDays + ' 个工作日' : actual.durationUnverified ? '已完成' : '已完成 · 工作日未知') : actual.ended ? '实际已结束，状态未完成' : actual.terminal ? '结束时间缺失' : actual.durationUnverified ? '进行中' : actual.workingDays === null || actual.workingDays === undefined ? '进行中 · 历时未知' : '已进行 ' + actual.workingDays + ' 工作日';
  return '实：' + timelineShortDay(actual.start) + ' - ' + end + ' · ' + suffix + (actual.durationUnverified ? ' · 历时待核实' : '');
}

export function stagePlannedCompletionText(stage) {
  const { latestDate = null, unknownCount = 0 } = stage?.plannedCompletion ?? {};
  return (latestDate || '') + (unknownCount ? '（' + unknownCount + '个未知）' : '') || '/';
}

export function sortTimelineItems(items) {
  return items.map((item, index) => ({ item, index })).sort((a, b) => {
    const dueA = dayValue(a.item.plannedDueAt), dueB = dayValue(b.item.plannedDueAt);
    if (dueA === null && dueB !== null) return 1;
    if (dueA !== null && dueB === null) return -1;
    if (dueA !== null && dueB !== null && dueA !== dueB) return dueA - dueB;
    const startA = dayValue(a.item.plannedStartAt), startB = dayValue(b.item.plannedStartAt);
    if (startA === null && startB !== null) return 1;
    if (startA !== null && startB === null) return -1;
    if (startA !== null && startB !== null && startA !== startB) return startA - startB;
    return a.index - b.index;
  }).map(entry => entry.item);
}

function formatSync(version) {
  const name = SYNC_NAMES[version.syncStatus] ?? '同步状态未知';
  const cls = version.syncStatus === 'failed' ? 'bad' : version.syncStatus === 'running' ? 'warn' : version.syncStatus === 'succeeded' ? 'ok' : '';
  return { name, cls };
}

function ownerText(version) {
  if (!version.ownerName) return '待确认';
  return version.ownerConfirmed ? version.ownerName : version.ownerName + '（身份待确认）';
}

export function formatTaskNumber(value, prefix) {
  const key = String(value ?? '').trim();
  if (!key) return '无编号';
  if (!/^\d+$/.test(key)) return key;
  const projectPrefix = String(prefix ?? '').trim().replace(/-+$/, '');
  return projectPrefix ? projectPrefix + '-' + key : key + '（前缀待核对）';
}

function stageSummary(progress, key) {
  const stage = progress?.[key];
  if (!stage) return { text: '未知', detail: '尚未取得计算结果' };
  if (!stage.total) return { text: '暂无核心需求', detail: '分母为零，不计算比例' };
  if (stage.percent === null) return { text: stage.completed + ' / ' + stage.total, detail: '有 ' + stage.unknown + ' 个需求不可计算' };
  return { text: stage.completed + ' / ' + stage.total, detail: Math.round(stage.percent) + '% · 已知完成' };
}

function optimizationSummary(progress) {
  const item = progress?.optimization;
  if (!item) return { text: '未知', detail: '尚未取得计算结果' };
  return { text: item.stateComplete + ' / ' + item.total, detail: item.unknown ? item.unknown + ' 个未知' : '自身状态完成' };
}

function requirementStage(stage) {
  if (!stage) return { text: '未知', cls: '' };
  const count = Number.isInteger(stage.completedCount) && Number.isInteger(stage.totalCount) ? stage.completedCount + ' / ' + stage.totalCount + ' · ' : '';
  if (!stage.calculable) return { text: count + '不可计算', cls: 'amber' };
  return stage.complete ? { text: count + '已完成', cls: 'green' } : { text: count + '未完成', cls: 'blue' };
}

function appendStageDetails(cell, stage) {
  const incomplete = stage?.incompleteFunctions ?? [];
  if (incomplete.length) cell.append(node('div', 'cell-note', '未完成职能：' + incomplete.join('、')));
}

function stageCell(progress, key) {
  const summary = stageSummary(progress, key);
  const cell = node('td');
  cell.append(node('div', null, summary.text), node('div', 'cell-note', summary.detail));
  return cell;
}

function statusNode(version) {
  const status = formatSync(version);
  return node('span', 'status ' + status.cls, status.name);
}

function statusCell(version) {
  const cell = node('td');
  cell.append(statusNode(version));
  return cell;
}

function api(path, { method = 'GET', body, headers = {} } = {}) {
  return (async () => {
    const response = await fetch(path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'x-csrf-token': state.actor?.csrf ?? '' } : {}),
        ...headers
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      if (state.actor) showLogin('登录已过期，请重新使用钉钉登录后继续。');
      throw new ApiError(401, '401：登录已过期，请重新登录。');
    }
    if (response.ok && method !== 'GET') { state.personnel = new Map(); state.anomalies = null; }
    if (!response.ok) throw new ApiError(response.status, response.status + '：' + (data.error ?? '请求失败'));
    if (method === 'POST' && ['/api/management/save', '/api/management/verify'].includes(path)) state.management.clear();
    if (data?.anomalyWarning) showMessage(data.anomalyWarning, 'error');
    return data;
  })();
}

async function loadVersions(force = false) {
  if (!force && state.versions) return state.versions;
  const versions = await api('/api/versions');
  state.versions = versions.filter(v=>(!v.lifecycle||v.lifecycle==='enrolled')&&!v.resumePending);
  return state.versions;
}

function managementFor(versionId, force = false) {
  if (force) state.management.delete(versionId);
  if (!state.management.has(versionId)) {
    const promise = api('/api/management/versions/' + versionId).catch(error => {
      state.management.delete(versionId);
      throw error;
    });
    state.management.set(versionId, promise);
  }
  return state.management.get(versionId);
}

function tasksFor(versionId, offset, force = false) {
  const key = versionId + ':' + offset;
  if (force) state.tasks.delete(key);
  if (!state.tasks.has(key)) {
    const promise = api('/api/versions/' + versionId + '/tasks?offset=' + offset).catch(error => {
      state.tasks.delete(key);
      throw error;
    });
    state.tasks.set(key, promise);
  }
  return state.tasks.get(key);
}

function clearVersionCaches(versionId) {
  state.management.delete(versionId);
  for (const key of [...state.tasks.keys()]) if (key.startsWith(versionId + ':')) state.tasks.delete(key);
}

async function loadVersionContexts(force = false) {
  const versions = await loadVersions(force);
  return Promise.all(versions.map(async version => {
    try {
      return { version, management: await managementFor(version.id, force), error: null };
    } catch (error) {
      return { version, management: null, error };
    }
  }));
}

export function summarizeManagement(management) {
  const items = Array.isArray(management?.items) ? management.items : [];
  return {
    overdue: items.filter(item => item.due?.overdue).length,
    dueSoon: items.filter(item => item.due?.dueSoon).length,
    issueTasks: items.filter(item => Array.isArray(item.issues) && item.issues.length > 0).length,
    issueCount: items.reduce((total, item) => total + (Array.isArray(item.issues) ? item.issues.length : 0), 0),
    developmentUnknown: items.filter(item => item.timing?.development?.unknown).length,
    testUnknown: items.filter(item => item.timing?.test?.unknown).length
  };
}

export function actionHash(versionId = '', functions = [], tab = null) {
  const query = new URLSearchParams();
  if (versionId) query.set('version', versionId);
  for (const name of functions) query.append('function', name);
  if (tab === 'data') query.set('tab', 'data');
  return '#/action' + (query.size ? '?' + query : '');
}

export function selectedFunctions(raw) {
  const query = new URLSearchParams(String(raw).split('?')[1] ?? '');
  return [...new Set(query.getAll('function'))];
}

export function scopeActionContexts(contexts, versionId, functions = [], dataTab = false) {
  return contexts.filter(context => !versionId || context.version.id === versionId).map(context => ({
    ...context,
    management: context.management ? { ...context.management, items: context.management.items.filter(item =>
      dataTab || (item.kind === 'professional' && (!functions.length || functions.includes(item.functionName)))) } : null
  }));
}

export function actionRiskSummary(facts) {
  const groups=new Map(),owners=new Map();
  const ownerKey=item=>item.executorPersonId||item.version.id+'/'+(item.executorSourceId||item.sourceTaskId);
  const riskItems=facts.filter(item=>['high','watch'].includes(item.risk?.level));
  for(const item of facts){
    const key=item.version.id+'/'+item.parentSourceTaskId;
    if(!groups.has(key))groups.set(key,{version:item.version,sourceTaskId:item.parentSourceTaskId,title:item.requirementTitle,items:[],level:'unknown'});
    groups.get(key).items.push(item);
  }
  for(const group of groups.values())group.level=group.items.some(i=>i.risk?.level==='high')?'high':group.items.some(i=>i.risk?.level==='watch')?'watch':group.items.some(i=>!i.risk||i.risk.level==='unknown')?'unknown':group.items.every(i=>i.risk?.level==='pending')?'pending':'normal';
  for(const item of riskItems){
    const key=ownerKey(item);
    if(!owners.has(key))owners.set(key,{name:item.executorName||'执行者身份待核对',items:[],all:[]});
    owners.get(key).items.push(item);
  }
  for(const item of facts)owners.get(ownerKey(item))?.all.push(item);
  return {groups:[...groups.values()],owners:[...owners.values()],riskItems,unknown:facts.filter(i=>!i.risk||i.risk.level==='unknown').length};
}

function riskPill(risk) {
  const styles={high:['red','高风险'],watch:['amber','需关注'],normal:['green','正常'],pending:['','待开始'],unknown:['','未知']};
  const [tone,label]=styles[risk?.level]||styles.unknown;
  return node('span','pill '+tone,label);
}

function feedbackSummary(item) {
  const risk=item.risk,feedback=risk?.feedback;
  if(!feedback)return risk?.reason||'尚无有效反馈';
  const plan=risk.plannedProgressPercent;
  return '反馈 '+feedback.progressPercent+'% · 提交 '+formatDate(feedback.submittedAt)+(plan==null?' · 计划进度不可计算':' · 提交时计划 '+Number(plan.toFixed(1))+'% · 落后 '+Number(risk.lagPercentagePoints.toFixed(1))+' 个百分点');
}

export function syncTargetVersions(versions, selectedVersionId = '') {
  return selectedVersionId ? versions.filter(version => version.id === selectedVersionId) : versions;
}

async function syncLatestTb() {
  if(state.syncProgress){try{const targets=syncTargetVersions(await loadVersions(),$('version-select').value);if(!targets.length)throw new ApiError(404,'没有可同步的活跃版本。');await state.syncProgress.start(targets.map(v=>v.id));}catch(e){showMessage(e.message,'error');}return;}
  const control = $('tb-sync');
  if (control.disabled) return;
  const originalText = control.textContent;
  control.disabled = true;
  $('feedback-sync').disabled = true;
  control.textContent = '正在获取…';
  clearMessage();
  try {
    const versions = await loadVersions();
    const targets = syncTargetVersions(versions, $('version-select').value);
    if (!targets.length) throw new ApiError(404, '没有可同步的活跃版本。');
    const results = [];
    const concurrency = 2;
    for (let index = 0; index < targets.length; index += concurrency) {
      const batch = targets.slice(index, index + concurrency);
      const settled = await Promise.all(batch.map(async version => {
        try {
          const result = await api('/api/versions/' + version.id + '/sync', { method: 'POST', body: { reason: '顶部按钮手动获取最新 TB 工单状态', ...(state.currentFactsSync?{currentOnly:true}:{}) } });
          return { version, result };
        } catch (error) { return { version, error, skipped: error.status === 409 && error.message === '409：该版本正在同步，请稍后刷新' }; }
      }));
      results.push(...settled);
      if (settled.some(item => [401, 403, 503].includes(item.error?.status))) break;
    }
    state.versions = null;
    state.management.clear();
    state.tasks.clear();
    await route();
    const succeeded = results.filter(item => item.result?.status === 'succeeded');
    const skipped = results.filter(item => item.skipped);
    const failed = results.filter(item => !item.skipped && item.result?.status !== 'succeeded');
    const unattempted = targets.length - results.length;
    if (!failed.length && !skipped.length && !unattempted) {
      const detail = targets.length === 1
        ? '同步 ' + succeeded[0].result.importedCount + ' 张工单，' + succeeded[0].result.issueCount + ' 张存在结构问题。'
        : succeeded.length + '/' + targets.length + ' 个版本同步成功。';
      showMessage('已获取最新 TB。' + detail + (state.currentFactsSync?' 当前工单数据已更新；历史动态由后台同步，本次未重读历史。':''), 'success');
    } else {
      const errorNames = { SOURCE_READ_FAILED: 'TB 来源读取未完成，请稍后重试', SOURCE_STRUCTURE_INVALID: '来源数据校验未通过，请检查异常与审计' };
      const parts = ['获取完成：' + succeeded.length + ' 个版本同步成功', skipped.length + ' 个版本正在同步，本次跳过', failed.length + ' 个版本同步失败'];
      if (unattempted) parts.push(unattempted + ' 个版本尚未尝试');
      const details = [
        ...skipped.map(item => item.version.displayName + '：正在同步，本次跳过，请稍后刷新查看结果'),
        ...failed.map(item => item.version.displayName + '：' + (item.error?.message || item.result?.errorDetail || errorNames[item.result?.errorCode] || '同步未完成，请稍后重试'))
      ];
      showMessage(parts.join('；') + '。' + details.join('；') + (failed.length ? '。未成功更新的版本保留上次成功数据。' : ''), failed.length || unattempted ? 'error' : 'info');
    }
  } catch (error) {
    if (error.status !== 401) showMessage('获取最新 TB 失败：' + error.message, 'error');
  } finally {
    control.disabled = false;
    $('feedback-sync').disabled = false;
    control.textContent = originalText;
  }
}

async function syncLatestFeedback() {
  const control = $('feedback-sync');
  if (control.disabled) return;
  control.disabled = true;
  $('tb-sync').disabled = true;
  control.textContent = '正在获取反馈…';
  clearMessage();
  try {
    const targets = syncTargetVersions(await loadVersions(), $('version-select').value);
    if (!targets.length) throw new ApiError(404, '没有可读取反馈的活跃版本。');
    const results = [], requests = [];
    for (const version of targets) {
      try {
        const overview = await api('/api/feedback/versions/' + version.id);
        const sources = (overview.sources ?? []).filter(source => source.enabled);
        if (!sources.length) throw new ApiError(409, '未配置可用反馈来源，请在功能验收核对反馈来源。');
        requests.push({ versionId: version.id, sourceIds: sources.map(source => source.id) });
      } catch (error) {
        results.push({ version, readCount: 0, error });
        if ([401, 403].includes(error.status)) throw error;
      }
    }
    if (requests.length) {
      try {
        const data = await api('/api/feedback/read', { method: 'POST', body: { requests, reason: '顶部按钮手动获取最新反馈并核对当前 TB 事实' } });
        for (const request of requests) {
          const result = data.results?.find(item => item.versionId === request.versionId);
          results.push({ version: targets.find(v => v.id === request.versionId), readCount: result?.readCount ?? 0, error: result && !result.error ? null : new ApiError(result?.status ?? 503, result?.error || '未收到该版本的反馈读取结果') });
        }
      } catch (error) {
        if ([401, 403].includes(error.status)) throw error;
        for (const request of requests) results.push({ version: targets.find(v => v.id === request.versionId), readCount: 0, error });
      }
    }
    state.versions = null;
    state.management.clear();
    state.tasks.clear();
    await route();
    const succeeded = results.filter(item => !item.error);
    const errors = results.filter(item => item.error).map(item => item.version.displayName + '：' + item.error.message);
    const unfinished = targets.length - succeeded.length;
    const counts = succeeded.map(item => item.version.displayName + '读取 ' + item.readCount + ' 条来源记录').join('；');
    showMessage((unfinished ? '获取最新反馈未全部完成：' : '已获取最新反馈：') + succeeded.length + '/' + targets.length + ' 个版本完成。' + counts + (errors.length ? '。' + errors.join('；') : '') + '。记录包含已有提交；有效性校验和风险复核仍按现有规则执行。', unfinished ? 'error' : 'success');
  } catch (error) {
    if (error.status !== 401) showMessage('获取最新反馈失败：' + error.message, 'error');
  } finally {
    control.disabled = false;
    $('tb-sync').disabled = false;
    control.textContent = '获取最新反馈';
  }
}

function syncFunctionFilter(current) {
  $('function-filter').hidden = current.name !== 'action' || current.tab === 'data';
  const selected = selectedFunctions(current.raw);
  $('function-summary').textContent = '职能：' + (selected.length ? selected.join('、') : '全部');
  const options = $('function-options');
  options.replaceChildren();
  for (const name of ['', ...FUNCTION_NAMES]) {
    const label = node('label');
    const input = node('input');
    input.type = 'checkbox';
    input.checked = name ? selected.includes(name) : selected.length === 0;
    input.addEventListener('change', () => {
      const next = !name ? [] : input.checked ? [...selected, name] : selected.filter(value => value !== name);
      navigate(actionHash(current.versionId, next, current.tab));
    });
    label.append(input, document.createTextNode(name || '全部'));
    options.append(label);
  }
}

export function parseHash(raw = '') {
  const text = String(raw).replace(/^#/, '') || '/action';
  const [pathPart, queryPart = ''] = text.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  const query = new URLSearchParams(queryPart);
  const offsetValue = Number(query.get('offset') ?? 0);
  const base = {
    raw: text,
    offset: Number.isSafeInteger(offsetValue) && offsetValue >= 0 ? offsetValue : 0,
    taskId: query.get('task') || null,
    versionId: query.get('version') || null,
    requirementId: query.get('requirement') || null,
    personId: query.get('person') || null,
    tab: query.get('tab') || null
  };
  if (parts.length === 0 || parts[0] === 'action') return { ...base, name: 'action' };
  if (parts[0] === 'versions' && parts.length === 1) return { ...base, name: 'versions' };
  if (parts[0] === 'versions' && parts.length === 2) return { ...base, name: 'versionDetail', versionId: parts[1] };
  if (parts[0] === 'requirements') return { ...base, name: 'requirements' };
  if (parts[0] === 'people') return { ...base, name: 'people' };
  if (parts[0] === 'anomalies') return { ...base, name: 'anomalies', kind: query.get('kind') || '', from: query.get('from') || '', to: query.get('to') || '' };
  if (parts[0] === 'participation') return { ...base, name: 'participation', filters: query.toString() };
  if (parts[0] === 'config') return { ...base, name: 'config' };
  if (parts[0] === 'history') return { ...base, name: 'history', versionId: parts[1] || null, requirementId: parts[2] || null, year: query.get('year') || '', sort: query.get('sort') || 'release-desc' };
  return { ...base, name: 'notFound' };
}

function routeKey(route) {
  if (route.name === 'versionDetail') return 'versions';
  return route.name;
}

function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function versionHash(versionId) {
  return '#/versions/' + versionId;
}

function taskHash(versionId, offset, taskId) {
  const query = new URLSearchParams({ offset: String(offset) });
  if (taskId) query.set('task', taskId);
  return '#/versions/' + versionId + '?' + query.toString();
}

function requirementsHash(versionId, requirementId) {
  const query = new URLSearchParams();
  if (versionId) query.set('version', versionId);
  if (requirementId) query.set('requirement', requirementId);
  return '#/requirements' + (query.toString() ? '?' + query.toString() : '');
}

function setNav(route) {
  const key = routeKey(route);
  for (const item of document.querySelectorAll('.nav[data-route]')) {
    const active = item.dataset.route === key;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
}

function populateVersionSelect(versions) {
  const select = $('version-select');
  select.replaceChildren();
  const all = node('option', null, '全部活跃版本');
  all.value = '';
  select.append(all);
  for (const version of versions) {
    const option = node('option', null, version.displayName);
    option.value = version.id;
    select.append(option);
  }
  select.disabled = versions.length === 0;
}

function syncVersionSelect(route) {
  const selected = route.versionId || '';
  $('version-select').value = selected && [...$('version-select').options].some(option => option.value === selected) ? selected : '';
}

async function route() {
  if (!state.actor) return;
  const current = parseHash(location.hash);
  if(current.name!=='participation')state.participationCache=null;
  const taskContext = state.versionTaskContext;
  if (current.name === 'versionDetail' && taskContext && current.versionId === taskContext.version.id && current.offset === taskContext.current.offset && current.taskId !== taskContext.current.taskId) {
    taskContext.current = current;
    state.taskDrawer?.remove();
    state.taskDrawer = null;
    if (current.taskId) openVersionTaskDrawer(taskContext);
    return;
  }
  state.taskDrawer?.remove();
  state.taskDrawer = null;
  state.versionTaskContext = null;
  const revision = ++state.routeRevision;
  $('requirement-switcher').replaceChildren();
  $('requirement-switcher').hidden = true;
  clearMessage();
  if (!location.hash) history.replaceState(null, '', '#/action');
  document.body.classList.toggle('history-route', current.name === 'history');
  document.body.classList.toggle('version-page', ['versions', 'versionDetail'].includes(current.name));
  document.body.classList.toggle('requirement-page', current.name === 'requirements');
  document.body.classList.toggle('personnel-page', current.name === 'people');
  document.body.classList.toggle('v2-page', ['versions', 'versionDetail', 'requirements', 'config', 'people', 'anomalies', 'history'].includes(current.name));
  document.body.classList.toggle('config-page', current.name === 'config');
  setNav(current);
  void updateFollowBadge();
  syncVersionSelect(current);
  syncFunctionFilter(current);
  const view = $('view');
  const cachedPeople = current.name === 'people' && state.personnel.has('directory:' + (current.versionId || ''));
  const content = cachedPeople ? view : node('div');
  if (!cachedPeople) view.replaceChildren(loading());
  try {
    await renderRoute(current, content, revision);
  } catch (error) {
    if (error.status === 401 || revision !== state.routeRevision) return;
    content.replaceChildren(errorCard(error.message ?? '页面读取失败', () => route()));
  }
  if (!state.actor || revision !== state.routeRevision) return;
  if(current.name==='participation'){
    state.participationCache=content.participationCache;
    setTitle('人力参与度看板',content.participationSubtitle);
    if(content.participationHash)document.querySelector('[data-route="participation"]').href=content.participationHash;
  }
  if (content !== view) { view.replaceChildren(...content.childNodes); view.restoreHistoryState = content.restoreHistoryState; }
  const requirementPicker = view.querySelector('.requirement-picker');
  if (requirementPicker) {
    $('requirement-switcher').append(requirementPicker);
    $('requirement-switcher').hidden = false;
  }
  view.focus({ preventScroll: true });
  if (current.name === 'history') view.restoreHistoryState?.();
  else window.scrollTo({ top: 0, behavior: 'auto' });
  state.versionTaskContext = content.versionTaskContext ?? null;
  if (state.versionTaskContext?.current.taskId) openVersionTaskDrawer(state.versionTaskContext);
}

async function renderRoute(current, view, revision) {
  if (current.name === 'history') return renderHistory(view, current);
  const versions = await loadVersions();
  if (revision !== state.routeRevision) return;
  populateVersionSelect(versions);
  syncVersionSelect(current);
  if (!['versions', 'versionDetail'].includes(current.name)) state.expandedTasks.clear();
  if (current.name === 'action') return renderAction(current, view);
  if (current.name === 'versions') return renderVersions(view);
  if (current.name === 'versionDetail') return renderVersionDetail(current, view);
  if (current.name === 'requirements') return renderRequirements(current, view);
  if (current.name === 'people') return renderPeople(current, view);
  if (current.name === 'anomalies') return renderAnomalies(current, view);
  if (current.name === 'participation') return renderParticipation(view,current);
  if (current.name === 'config') return renderConfig(view, current);
  if (current.name === 'history') return renderHistory(view, current);
  setTitle('页面不存在', '请从左侧导航重新选择');
  view.replaceChildren(errorCard('该地址没有对应页面，可能来自旧链接。', () => navigate('#/action')));
}

function tabsNode(active, current) {
  const functions = selectedFunctions(current.raw);
  const tabs = node('div', 'tabs');
  const delivery = link('风险与到期', actionHash(current.versionId, functions), 'tab' + (active === 'delivery' ? ' active' : ''));
  const data = link('数据待处理', actionHash(current.versionId, functions, 'data'), 'tab' + (active === 'data' ? ' active' : ''));
  tabs.append(delivery, data);
  return tabs;
}

function metricCard(label, value, detail, tone = '') {
  const card = node('div', 'metric-card');
  card.append(
    node('div', 'metric-label', label),
    node('div', 'metric-value ' + tone, value),
    node('div', 'metric-detail', detail)
  );
  return card;
}

function tableWrap(caption) {
  const wrap = node('div', 'table-wrap');
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', caption);
  return wrap;
}

function buildTable(caption, columns, rows, emptyText) {
  const wrap = tableWrap(caption);
  const table = node('table');
  const cap = node('caption', 'sr-only', caption);
  const thead = node('thead');
  const headRow = node('tr');
  for (const column of columns) headRow.append(node('th', null, column));
  thead.append(headRow);
  const tbody = node('tbody');
  if (!rows.length) {
    const row = node('tr');
    const cell = node('td', 'empty-cell', emptyText);
    cell.colSpan = columns.length;
    row.append(cell);
    tbody.append(row);
  } else {
    for (const row of rows) tbody.append(row);
  }
  table.append(cap, thead, tbody);
  wrap.append(table);
  return wrap;
}

async function dataTabNode(contexts, versionId = null) {
  const data = versionId ? await api('/api/anomalies?version=' + encodeURIComponent(versionId)) : await anomaliesFor();
  const wrap = node('div');
  const summary = contexts.map(item => ({ ...item, counts: data.perVersion?.find(v => v.versionId === item.version.id) || null }));
  const issueTasks = Number.isInteger(data.metrics?.affected) ? data.metrics.affected : '未知';
  const issueCount = Number.isInteger(data.metrics?.pending) ? data.metrics.pending : '未知';
  const metrics = node('div', 'metrics');
  metrics.append(
    metricCard('受影响工单', issueTasks, data.metrics?.affected == null ? '已确认关联 ' + (data.metrics?.knownAffected ?? '未知') + ' 张，其余待核对' : '去重到工单，不等同异常事项数', 'amber'),
    metricCard('待处理异常事项', issueCount, '同一工单可关联多个异常事项', 'amber'),
    metricCard('待确认人员映射', Number.isInteger(data.metrics?.pendingMappings) ? data.metrics.pendingMappings : '未知', '', 'blue')
  );

  const rows = summary.map(item => {
    const row = node('tr');
    const versionCell = node('td');
    versionCell.append(link(item.version.displayName, versionHash(item.version.id), 'version-name'), node('div', 'cell-note', item.version.projectName ?? ''));
    row.append(versionCell);
    if (item.error) {
      const cell = node('td');
      cell.append(node('div', null, '读取失败'), node('div', 'cell-note', item.error.message));
      row.append(cell, node('td', null, '未知'), node('td', null, formatDate(item.version.lastSuccessAt)));
    } else {
      const types = new Map(item.counts?.types || []);
      const typeText = [...types.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([text, count]) => text + ' ' + count).join('；') || (item.counts?.pending == null ? '当前状态待核对' : '当前无待处理异常');
      row.append(
        node('td', null, Number.isInteger(item.counts?.affected) ? item.counts.affected + ' 张' : '未知'),
        node('td', 'wrap', typeText),
        node('td', null, formatDate(item.management.sourceSnapshotAt))
      );
    }
    const action = node('td');
    action.append(link('打开版本', versionHash(item.version.id), 'row-link'));
    row.append(action);
    return row;
  });

  wrap.append(metrics, buildTable('数据待处理汇总', ['版本', '受影响工单', '问题类型', '来源快照', '操作'], rows, '尚未纳入版本，暂无数据待处理汇总。'));
  for (const failure of data.errors || []) wrap.append(errorCard(failure.message, () => { state.anomalies = null; void route(); }));
  const notice = node('div', 'notice');
  notice.append(node('p', null, '本页与“异常与审计”使用同一份当前异常统计。'));
  const actions = node('div', 'section-actions');
  actions.append(link('查看异常与审计', '#/anomalies' + (versionId ? '?version=' + encodeURIComponent(versionId) : ''), 'button small'), link('打开功能验收', '/acceptance', 'button small'));
  notice.append(actions);
  wrap.append(node('div', null, ''), notice);
  return wrap;
}

async function renderAction(current, view) {
  setTitle('行动中心', '');

  const allContexts = await loadVersionContexts();
  updateAnomalyBadge(allContexts);
  if (current.versionId && !allContexts.some(context => context.version.id === current.versionId)) {
    view.replaceChildren(errorCard('所选版本不存在或已退出活跃范围，请重新选择版本。'));
    return;
  }
  const active = current.tab === 'data' ? 'data' : 'delivery';
  const contexts = scopeActionContexts(allContexts, current.versionId, selectedFunctions(current.raw), active === 'data');
  const wrap = node('div', 'action-page');
  wrap.append(tabsNode(active, current));
  if (active === 'data') {
    wrap.append(await dataTabNode(contexts, current.versionId));
    view.replaceChildren(wrap);
    return;
  }

  const failed = contexts.filter(context => context.error).length;
  const facts = contexts.flatMap(context => {
    const fullManagement = allContexts.find(candidate => candidate.version.id === context.version.id)?.management ?? context.management;
    const requirementIds = new Map((fullManagement?.requirements ?? []).flatMap(requirement => { const root = (fullManagement.items ?? []).find(item => item.id === requirement.id); return [[requirement.id, requirement.id], ...(root?.sourceTaskId ? [[root.sourceTaskId, requirement.id]] : [])]; }));
    return (context.management?.items ?? []).map(item => ({ ...item, requirementId: requirementIds.get(item.parentSourceTaskId), version: context.version }));
  });
  const riskSummary = actionRiskSummary(facts);
  const overdue = facts.filter(item => item.due?.overdue);
  const dueSoon = facts.filter(item => item.due?.dueSoon);
  const scope = node('div', 'scope');
  scope.append(node('span', null, '当前范围：' + contexts.length + ' 个活跃版本'));
  const guide = node('details', 'scope-guide');
  guide.append(node('summary', null, '统计口径与说明'), node('p', null,
    '顶部按核心专业子单逐张统计，不按需求聚合数量；高风险与需关注不重复计数。仅统计核心需求下的核心专业子单。三日内按公司工作日历计算；缺少计划时间或状态映射的工单无法判断到期。职能筛选不影响数据待处理。有效反馈“存在风险”为高风险；反馈比提交时的计划进度落后至少20个百分点为需关注。不把缺失数据填成正常，不按采集节点自动判断未反馈。'));
  scope.append(node('span', 'note', '仅统计核心需求下的核心专业子单'), guide);
  wrap.append(scope);
  if (failed) wrap.append(errorCard(failed + ' 个版本读取失败。以下仅列出读取成功的工单，总数未知。', () => route()));
  const unknownDue = facts.filter(item => item.due == null && !['delivered', 'non_delivery'].includes(item.semantic)).length;
  if (unknownDue) wrap.append(node('p', 'note', unknownDue + ' 张核心专业子单因计划、状态或来源问题无法判断到期，请在异常与审计核对。'));

  const metrics = node('div', 'metrics action-workitem-metrics');
  metrics.append(
    metricCard('高风险工单', failed ? '未知' : riskSummary.riskItems.filter(item=>item.risk.level==='high').length, '依据人工反馈中存在风险统计'+(riskSummary.unknown?'（'+riskSummary.unknown+'个工单风险未知）':''), 'red'),
    metricCard('需关注工单', failed ? '未知' : riskSummary.riskItems.filter(item=>item.risk.level==='watch').length, '依据时间进度-人工反馈进度>20%统计'+(riskSummary.unknown?'（'+riskSummary.unknown+'个工单风险未知）':''), 'amber'),
    metricCard('已逾期工单', failed || unknownDue ? '未知' : overdue.length, unknownDue ? '已知逾期 ' + overdue.length + ' 张；另 ' + unknownDue + ' 张到期未知' : '按已知计划与当前状态判断', 'red'),
    metricCard('三日内到期', failed || unknownDue ? '未知' : dueSoon.length, unknownDue ? '已知三日内到期 ' + dueSoon.length + ' 张；另 ' + unknownDue + ' 张到期未知' : '按公司工作日历计算', 'blue')
  );
  wrap.append(metrics);

  const grid = node('div', 'action-grid');
  const main = node('div', 'action-main');
  const side = node('div', 'action-side');
  function section(title, count) {
    const card = node('section', 'card action-section');
    const head = node('div', 'section-head');
    head.append(node('h2', 'section-title', title));
    if (count != null) head.append(node('span', 'pill', count));
    card.append(head);
    return card;
  }
  const risk = section('风险关注');risk.classList.add('action-risk-section');
  const riskGroups=riskSummary.groups.filter(g=>['high','watch'].includes(g.level));
  const riskHead=risk.firstElementChild,copy=node('div','risk-head-copy');
  copy.append(node('h2','section-title','风险关注'));
  riskHead.replaceChildren(copy,node('span','pill red risk-section-count',failed?'总数未知':riskGroups.length+' 个需求 · '+riskSummary.riskItems.length+' 张工单'));
  feedbackUi.unknownEntry({head:riskHead,contexts,current,functions:selectedFunctions(current.raw)});
  if(riskSummary.unknown)risk.append(node('p','note','未知不等于未反馈；点击“工单风险未知”查看原因与处理入口。'));
  for(const group of riskGroups){
    const detail=node('details','action-risk '+(group.level==='high'?'high':''));detail.open=true;
    const summary=node('summary'),title=node('div','risk-group-title');title.append(riskPill(group),node('strong',null,group.title||'所属需求待核对'));
    summary.append(title,node('div','risk-meta',group.version.displayName));detail.append(summary);
    const rows=group.items.filter(i=>['high','watch'].includes(i.risk?.level)).map(item=>{
      const feedback=item.risk.feedback||{};
      const row=node('tr'),identity=node('td');identity.append(link(item.title,item.requirementId?requirementsHash(item.version.id,item.requirementId):taskHash(item.version.id,0,item.sourceTaskId),'row-link'),riskPill(item.risk));
      row.append(identity,
        node('td',null,item.executorName||'身份待核对'),
        node('td',null,item.rawStatus||'状态未知'),
        node('td',null,feedback.progressPercent==null?'/':feedback.progressPercent+'%'),
        node('td',null,item.timeProgressPercent==null?'／':Number(item.timeProgressPercent.toFixed(1))+'%'),
        node('td',null,formatRiskDay(item.plannedDueAt)),
        node('td',null,feedback.situation||'/'),
        node('td','risk-feedback-note',riskNoteValues(feedback.note)),
        node('td',null,formatRiskDateTime(feedback.submittedAt)));
      return row;
    });
    detail.append(buildTable('风险核心专业子单',['任务','执行者','TB状态','反馈进度','时间进度','截止时间','风险情况','风险备注','反馈时间'],rows,''));risk.append(detail);
  }
  if(!riskSummary.riskItems.length)risk.append(emptyCard(failed?'风险信息读取不完整，不能判断为零。':riskSummary.unknown?'已知范围暂无风险工单，其余工单风险未知。':'当前范围暂无已知高风险或需关注工单。'));
  main.append(risk);

  const overdueCard = section('已逾期工单', failed ? '总数未知' : overdue.length + ' 张工单');
  const rows = overdue.map(item => {
    const row = node('tr');
    const identity = node('td');
    identity.append(link(item.title, requirementsHash(item.version.id, item.requirementId), 'row-link'),
      node('div', 'cell-note', (item.requirementTitle || '所属需求待核对') + ' · ' + item.version.displayName));
    const days = node('td');
    days.append(node('span', 'overdue-days', '逾期 ' + item.due.workingDays + ' 日'));
    row.append(identity, node('td', null, item.executorName || '身份待核对'), days, node('td', null, item.rawStatus || '状态未知'));
    return row;
  });
  overdueCard.append(buildTable('已逾期核心专业子单', ['工单 / 所属需求', '执行者', '逾期', '当前情况'], rows,
    failed ? '暂无可读取的逾期明细，不能判断为零。' : unknownDue ? '可判断的工单中暂无逾期，其余工单到期未知。' : '当前范围暂无已逾期核心专业子单。'));
  main.append(overdueCard);

  const dueCard = section('即将到期工单', failed ? '总数未知' : dueSoon.length + ' 张工单');
  const timeline = node('div', 'due-timeline');
  const groups = new Map();
  for (const item of dueSoon.sort((a, b) => String(a.plannedDueAt).localeCompare(String(b.plannedDueAt)))) {
    const key = item.due.deadlineDate || item.plannedDueAt;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  for (const [date, items] of groups) {
    const days = items[0].due.workingDaysUntil;
    const label = date === items[0].due.today ? '今天' : days === 0 ? '非工作日到期' : Number.isInteger(days) ? days + ' 个工作日后' : '三日内到期';
    const group = node('div', 'due-group');
    group.append(node('h3', 'due-heading', label + ' · ' + (date || '日期待核对') + ' · ' + items.length + ' 张'));
    for (const item of items) {
      const card = link('', taskHash(item.version.id, 0, item.sourceTaskId), 'due-item');
      card.append(node('strong', null, item.title), node('span', 'cell-note',
        (item.requirementTitle || '所属需求待核对') + ' · ' + (item.executorName || '执行者身份待核对')),
        node('span', 'cell-note', item.version.displayName + ' · ' + (item.rawStatus || '状态未知') + ' · 截止 ' + formatDate(item.plannedDueAt)));
      group.append(card);
    }
    timeline.append(group);
  }
  if (!dueSoon.length) timeline.append(emptyCard(failed ? '到期信息读取不完整。' : unknownDue ? '可判断的工单中暂无三日内到期，其余工单到期未知。' : '暂无三日内到期核心子单'));
  dueCard.append(timeline);
  const executors = section('风险工单负责人');executors.classList.add('action-risk-section');
  for(const owner of riskSummary.owners){
    const card=node('div','action-risk-owner'),head=node('div','owner-summary');
    head.append(node('span',null,owner.name));
    const signals=node('div','action-owner-signals');for(const [label,count,tone] of [['风险',owner.items.length,'amber'],['逾期',owner.all.filter(i=>i.due?.overdue).length,'red'],['三日内',owner.all.filter(i=>i.due?.dueSoon).length,'blue']])signals.append(node('span','pill '+tone,count+' '+label));
    card.append(head,signals);executors.append(card);
  }
  if(!riskSummary.owners.length)executors.append(emptyCard(failed?'执行人风险信息读取不完整。':'暂无已知风险工单负责人'));
  side.append(dueCard, executors);
  grid.append(main, side);
  wrap.append(grid);
  view.replaceChildren(wrap);
}

async function renderVersions(view) {
  setTitle('版本', '活跃版本列表与版本详情');
  const versions = await loadVersions();
  if (versions.length) {
    const current = parseHash(versionHash(versions[0].id));
    history.replaceState(null, '', versionHash(versions[0].id));
    syncVersionSelect(current);
    return renderVersionDetail(current, view);
  }
  view.replaceChildren(emptyCard('暂无活跃版本。管理员可从功能验收纳入受控版本。'));
}

async function renderVersionDetail(current, view) {
  const versions = await loadVersions();
  const version = versions.find(item => item.id === current.versionId);

  if (!version) {
    setTitle('版本不存在', '该对象可能已移除，或链接不属于当前可见版本');
    view.replaceChildren(errorCard('当前可见版本中没有该对象。请返回活跃版本重新选择。', () => navigate('#/versions')));
    return;
  }
  setTitle('版本', '活跃版本列表与版本详情');
  view.replaceChildren(loading());

  const [contexts, tasksResult] = await Promise.all([
    loadVersionContexts(),
    Promise.allSettled([tasksFor(version.id, current.offset)]).then(results => results[0])
  ]);
  updateAnomalyBadge(contexts);
  const context = contexts.find(item => item.version.id === version.id);
  const management = context?.management ?? null;
  const tasks = tasksResult.status === 'fulfilled' ? tasksResult.value : null;
  const wrap = node('div');
  const workspace = node('div', 'version-workspace' + (state.versionRailCollapsed ? ' rail-collapsed' : ''));
  const rail = node('aside', 'version-rail');
  rail.setAttribute('aria-label', '活跃版本');
  const railHead = node('div', 'version-rail-head');
  const railTitle = node('div', 'version-rail-title');
  railTitle.append(node('span', null, '活跃版本'), node('span', 'pill blue', contexts.length));
  const toggle = button(state.versionRailCollapsed ? '→' : '←', () => {
    state.versionRailCollapsed = !state.versionRailCollapsed;
    workspace.classList.toggle('rail-collapsed', state.versionRailCollapsed);
    toggle.textContent = state.versionRailCollapsed ? '→' : '←';
    toggle.setAttribute('aria-label', state.versionRailCollapsed ? '展开活跃版本列表' : '收起活跃版本列表');
  }, 'version-rail-toggle');
  toggle.setAttribute('aria-label', state.versionRailCollapsed ? '展开活跃版本列表' : '收起活跃版本列表');
  railHead.append(railTitle, toggle);
  const railList = node('div', 'version-rail-list');
  for (const item of contexts) {
    const active = item.version.id === version.id;
    const entry = link('', versionHash(item.version.id), 'version-rail-item' + (active ? ' active' : ''));
    if (active) entry.setAttribute('aria-current', 'page');
    const count = item.error ? '详情读取失败' : item.management.progress.coreRequirementCount + ' 个核心需求';
    entry.append(node('b', null, item.version.displayName), node('span', null, count));
    railList.append(entry);
  }
  rail.append(railHead, railList);

  const detailPane = node('section', 'version-detail-pane');
  const breadcrumbs = node('div', 'breadcrumbs');
  breadcrumbs.append(link('全部活跃版本', '#/versions'), node('span', null, '/'), node('b', null, version.displayName));
  const hero = node('div', 'version-detail-hero');
  hero.append(node('div', 'note', '版本'), node('h1', 'version-detail-title', version.displayName), node('div', 'sub', 'Teambition 同步起点：' + formatDate(version.syncStartAt)));
  detailPane.append(breadcrumbs, hero);
  const detailLayout = node('div', 'version-detail-layout');
  const detailMain = node('div', 'version-detail-main');
  const detailSide = node('div', 'version-detail-side');
  detailLayout.append(detailMain, detailSide);
  let changesCard;

  if (context?.error) {
    detailPane.append(errorCard('计算事实读取失败：' + context.error.message, async () => {
      clearVersionCaches(version.id);
      await route();
    }));
  }

  if (management) {
    const counts = summarizeManagement(management);
    const progress = management.progress;
    const metrics = node('div', 'version-kpis');
    const foundation = stageSummary(progress, 'foundation');
    const opt = optimizationSummary(progress);
    metrics.append(
      metricCard('核心需求', progress.coreRequirementCount, '基础流程 ' + foundation.text + ' · ' + foundation.detail),
      metricCard('优化需求', progress.optimization.total, opt.text + ' · ' + opt.detail),
      metricCard('风险需求', management.requirements.filter(r=>['high','watch'].includes(r.risk?.level)).length, '按核心需求内最高已知风险汇总；未知 '+management.requirements.filter(r=>!r.risk||r.risk.level==='unknown'||r.risk.unknown>0).length+' 项', 'amber')
    );
    detailPane.append(metrics);

    const reqCard = node('div', 'card version-requirements');
    const reqHead = node('div', 'section-head');
    const reqTitles = node('div');
    reqTitles.append(node('div', 'section-title', '核心需求概况'));
    const reqActions = node('div', 'section-actions');
    reqActions.append(link('查看需求页', requirementsHash(version.id), 'button small'));
    reqHead.append(reqTitles, reqActions);
    reqCard.append(reqHead);
    const reqRows = management.requirements.map(requirement => {
      const row = node('tr', 'version-requirement-row');
      row.addEventListener('click', event => {
        if (event.target.closest('a, button, input, select')) return;
        navigate(requirementsHash(version.id, requirement.id));
      });
      const name = node('td');
      const root = management.items.find(item => item.id === requirement.id);
      name.append(link(requirement.title || '未命名需求', requirementsHash(version.id, requirement.id), 'version-name'), node('div', 'cell-note task-number', formatTaskNumber(root?.key, version.uniqueIdPrefix)));
      row.append(name);
      const owner = root?.executorName;
      row.append(node('td', null, owner || '身份待核对'));
      const foundationStage = requirementStage(requirement.stages.foundation);
      const foundationCell = node('td');
      foundationCell.append(node('span', 'pill ' + foundationStage.cls, foundationStage.text));
      appendStageDetails(foundationCell, requirement.stages.foundation);
      row.append(foundationCell, node('td', 'stage-planned-completion', stagePlannedCompletionText(requirement.stages.foundation)));
      const detailStage = requirementStage(requirement.stages.detail);
      const detailCell = node('td');
      detailCell.append(node('span', 'pill ' + detailStage.cls, detailStage.text));
      appendStageDetails(detailCell, requirement.stages.detail);
      row.append(detailCell, node('td', 'stage-planned-completion', stagePlannedCompletionText(requirement.stages.detail)));
      const riskCell = node('td');
      riskCell.append(riskPill(requirement.risk));
      if(requirement.risk?.unknown)riskCell.append(node('div','cell-note',requirement.risk.unknown+' 张工单风险未知'));
      row.append(riskCell);
      return row;
    });
    reqCard.append(buildTable('核心需求概况', ['核心需求', '负责人', '基础流程', '基础预计完成时间', '全部内容', '全部预计完成时间', '风险'], reqRows, '当前版本没有可识别的核心需求。'));

    const signalCard = node('div', 'card');
    signalCard.append(node('div', 'section-title', '当前管理信号'));
    const signalList = node('div', 'version-signal-list');
    const signals = [
      ['已逾期', counts.overdue ? counts.overdue + ' 张工单已逾期' : '当前可判断工单中暂无逾期', counts.overdue ? 'red' : 'green'],
      ['即将到期', counts.dueSoon ? counts.dueSoon + ' 张工单在三个工作日内到期' : '当前可判断工单中暂无三日内到期', counts.dueSoon ? 'amber' : 'green'],
      ['数据异常', counts.issueTasks ? counts.issueTasks + ' 张工单存在 ' + counts.issueCount + ' 项数据问题' : '当前读取范围未发现数据问题', counts.issueTasks ? 'amber' : 'green']
    ];
    for (const [label, text, tone] of signals) {
      const signal = node('div', 'version-signal ' + tone);
      signal.append(node('b', null, label), node('div', 'note', text));
      signalList.append(signal);
    }
    signalCard.append(signalList);

    changesCard = node('div', 'card version-changes');
    changesCard.append(node('div', 'section-title', '最近变化'), node('div', 'note', '只记录当前可核对的同步与计算事实'));
    const timeline = node('div', 'version-timeline');
    const changes = [
      [version.lastSuccessAt, '来源同步', formatSync(version).name + (version.lastErrorCode ? ' · ' + version.lastErrorCode : '')],
      [management.sourceSnapshotAt, '来源快照', '当前管理计算使用的 Teambition 快照'],
      [management.calculatedAt, '管理计算', 'revision ' + management.revision]
    ];
    for (const [at, label, text] of changes) {
      const item = node('div', 'version-timeline-item');
      item.append(node('span', 'note', formatDate(at)), node('b', null, label), node('div', 'note', text));
      timeline.append(item);
    }
    changesCard.append(timeline);
    detailMain.append(reqCard);
    detailSide.append(signalCard, changesCard);
  }

  const taskCard = node('details', 'card version-tasks');
  taskCard.open = state.expandedTasks.has(version.id) || Boolean(current.taskId) || current.offset > 0;
  taskCard.addEventListener('toggle', () => {
    if (!taskCard.isConnected) return;
    if (taskCard.open) state.expandedTasks.add(version.id);
    else state.expandedTasks.delete(version.id);
  });
  const taskSummary = node('summary', 'task-summary');
  taskSummary.append(node('span', 'section-title', '任务详情'), node('span', 'note', '点击展开 / 收起'));
  taskCard.append(taskSummary);
  const taskBody = node('div', 'task-body');
  const taskHead = node('div', 'section-head');
  const taskTitles = node('div');
  taskTitles.append(node('div', 'note', '点击任务查看来源事实、计算问题与来源历史；筛选仅作用于当前页'));
  const taskActions = node('div', 'section-actions');
  taskActions.append(button('刷新本页', async () => {
    clearVersionCaches(version.id);
    await route();
  }));
  taskHead.append(taskTitles, taskActions);
  taskBody.append(taskHead);
  taskCard.append(taskBody);
  detailMain.append(taskCard);
  detailPane.append(detailLayout);

  if (!tasks) {
    taskSummary.append(node('span', 'pill red', '读取失败'));
    taskBody.append(errorCard('任务详情读取失败：' + tasksResult.reason.message, async () => {
      state.tasks.delete(version.id + ':' + current.offset);
      await route();
    }));
    workspace.append(rail, detailPane);
    wrap.append(workspace);
    view.replaceChildren(wrap);
    return;
  }

  const layout = node('div', 'task-layout');
  const taskList = node('div');
  taskList.append(renderTaskList(version, tasks, current));
  layout.append(taskList);
  view.versionTaskContext = { version, tasks, management, current };
  taskBody.append(layout);
  workspace.append(rail, detailPane);
  wrap.append(workspace);
  view.replaceChildren(wrap);
}

function taskFilter(versionId) {
  if (!state.filters.has(versionId)) state.filters.set(versionId, { q: '', type: '', fn: '', issues: false });
  return state.filters.get(versionId);
}

function renderTaskList(version, tasks, current) {
  const wrap = node('div');
  const filters = taskFilter(version.id);
  const types = [...new Set(tasks.items.map(item => item.typeName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const functions = [...new Set(tasks.items.map(item => item.functionName || (item.functionResolution === 'missing' ? '未填写' : '职能待配置')).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));

  const toolbar = node('div', 'toolbar-row');
  const searchField = node('label', 'field grow');
  searchField.append(node('span', null, '搜索编号或标题'));
  const search = node('input', 'input');
  search.type = 'search';
  search.placeholder = '输入编号或标题';
  search.value = filters.q;
  searchField.append(search);
  const typeField = node('label', 'field');
  typeField.append(node('span', null, '类型'));
  const typeSelect = node('select', 'select');
  const typeAll = node('option', null, '全部类型');
  typeAll.value = '';
  typeSelect.append(typeAll);
  for (const type of types) {
    const option = node('option', null, type);
    option.value = type;
    typeSelect.append(option);
  }
  typeSelect.value = filters.type;
  typeField.append(typeSelect);
  const functionField = node('label', 'field');
  functionField.append(node('span', null, '职能'));
  const functionSelect = node('select', 'select');
  const functionAll = node('option', null, '全部职能');
  functionAll.value = '';
  functionSelect.append(functionAll);
  for (const value of functions) {
    const option = node('option', null, value);
    option.value = value;
    functionSelect.append(option);
  }
  functionSelect.value = filters.fn;
  functionField.append(functionSelect);
  const issuesField = node('label', 'check-field');
  const issues = node('input');
  issues.type = 'checkbox';
  issues.checked = filters.issues;
  issuesField.append(issues, node('span', null, '只看结构问题'));
  toolbar.append(searchField, typeField, functionField, issuesField);

  const countLine = node('p', 'count-line');
  const tableRows = tasks.items.map(item => {
    const row = node('tr');
    row.dataset.search = (formatTaskNumber(item.visibleKey, version.uniqueIdPrefix) + ' ' + item.title).toLowerCase();
    row.dataset.type = item.typeName ?? '';
    row.dataset.fn = item.functionName || (item.functionResolution === 'missing' ? '未填写' : '职能待配置');
    row.dataset.issues = (item.structureIssues?.length ? '1' : '0');
    row.tabIndex = 0;

    const keyCell = node('td', 'task-number');
    keyCell.append(link(formatTaskNumber(item.visibleKey, version.uniqueIdPrefix), taskHash(version.id, current.offset, item.sourceTaskId), 'version-name'));
    keyCell.append(node('div', 'cell-note', item.category ?? '分类未填写'));
    const titleCell = node('td', 'wrap');
    titleCell.append(node('div', null, item.title || '未填写标题'));
    const typeCell = node('td');
    typeCell.append(node('div', null, item.typeName ?? '未知类型'), node('div', 'cell-note', item.functionName || (item.functionResolution === 'confirmed' ? '' : '职能待配置')));
    const parentCell = node('td', 'task-number');
    parentCell.append(node('div', null, item.parentVisibleKey ? formatTaskNumber(item.parentVisibleKey, version.uniqueIdPrefix) : (item.parentSourceTaskId ? '父任务未纳入' : '无')));
    const statusCell = node('td');
    statusCell.append(node('div', null, item.rawStatus ?? '未知'), node('div', 'cell-note', PRESENCE_NAMES[item.sourcePresence] ?? '来源状态待核对'));
    const issueCell = node('td', 'wrap');
    const issueText = item.structureIssues?.length ? item.structureIssues.map(code => ISSUE_NAMES[code] ?? code).join('；') : (item.availability === 'unknown' ? '待识别' : '当前结构检查通过');
    issueCell.append(node('div', null, issueText), node('div', 'cell-note', '最近同步 ' + formatDate(item.lastSyncedAt)));
    const action = node('td');
    action.append(link('打开', taskHash(version.id, current.offset, item.sourceTaskId), 'row-link'));
    row.append(keyCell, titleCell, typeCell, parentCell, statusCell, issueCell, action);

    row.addEventListener('click', event => {
      if (event.target.closest('a,button')) return;
      navigate(taskHash(version.id, current.offset, item.sourceTaskId));
    });
    row.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        navigate(taskHash(version.id, current.offset, item.sourceTaskId));
      }
    });
    return row;
  });

  const apply = () => {
    let visible = 0;
    for (const row of tableRows) {
      const matchesSearch = !filters.q || row.dataset.search.includes(filters.q.toLowerCase());
      const matchesType = !filters.type || row.dataset.type === filters.type;
      const matchesFunction = !filters.fn || row.dataset.fn === filters.fn;
      const matchesIssues = !filters.issues || row.dataset.issues === '1';
      const show = matchesSearch && matchesType && matchesFunction && matchesIssues;
      row.hidden = !show;
      if (show) visible++;
    }
    countLine.textContent = '共 ' + tasks.total + ' 张；本页 ' + tasks.items.length + ' 张，当前筛选显示 ' + visible + ' 张。筛选仅检查本页 ' + tasks.items.length + ' 张。';
  };

  search.addEventListener('input', () => { filters.q = search.value.trim(); apply(); });
  typeSelect.addEventListener('change', () => { filters.type = typeSelect.value; apply(); });
  functionSelect.addEventListener('change', () => { filters.fn = functionSelect.value; apply(); });
  issues.addEventListener('change', () => { filters.issues = issues.checked; apply(); });

  const table = buildTable('任务详情列表', ['编号', '标题', '类型与职能', '父任务编号', '原始状态与来源', '结构检查', '操作'], tableRows, '当前页没有任务。');
  wrap.append(toolbar, countLine, table);

  const pagination = node('div', 'pagination');
  const previous = button('上一页', () => navigate(taskHash(version.id, Math.max(0, current.offset - 100), null)));
  previous.disabled = current.offset === 0;
  const next = button('下一页', () => navigate(taskHash(version.id, tasks.nextOffset, null)));
  next.disabled = tasks.nextOffset === null;
  const range = node('span', 'note', '偏移 ' + current.offset + ' · 下一页 ' + (tasks.nextOffset ?? '无'));
  const actions = node('div', 'pagination-actions');
  actions.append(previous, next);
  pagination.append(range, actions);
  wrap.append(pagination);
  apply();
  return wrap;
}

function factFromManagement(management, taskId) {
  return management?.items?.find(item => item.sourceTaskId === taskId) ?? null;
}

function openTaskDrawer(version, tasks, management, current, { onClose = () => {}, onSaved = null, returnFocus = document.activeElement } = {}) {
  const dialog = node('dialog', 'requirement-task-dialog');
  dialog.setAttribute('aria-label', '任务详情');
  dialog.append(renderTaskPanel(version, tasks, management, current, () => dialog.close(), onSaved ? () => { dialog.close(); onSaved(); } : null));
  dialog.addEventListener('click', event => {
    const bounds = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
  });
  dialog.addEventListener('close', () => {
    const active = state.taskDrawer === dialog;
    if (active) state.taskDrawer = null;
    dialog.remove();
    if (!active) return;
    onClose();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  }, { once: true });
  document.body.append(dialog);
  state.taskDrawer = dialog;
  dialog.showModal();
  return dialog;
}

function openVersionTaskDrawer(context) {
  openTaskDrawer(context.version, context.tasks, context.management, context.current, {
    onClose: () => {
      if (state.versionTaskContext !== context) return;
      history.replaceState(null, '', taskHash(context.version.id, context.current.offset, null));
      context.current = { ...context.current, taskId: null };
    }
  });
}

function renderTaskPanel(version, tasks, management, current, onClose = () => navigate(taskHash(version.id, current.offset, null)), onActualSaved = null) {
  const panel = node('aside', 'task-panel');
  panel.setAttribute('aria-label', '任务详情');
  const close = button('关闭', onClose, 'button small');
  const task = tasks.items.find(item => item.sourceTaskId === current.taskId);
  const fact = factFromManagement(management, current.taskId);
  if (!task && !fact) {
    const head = node('div', 'panel-head');
    head.append(node('h2', 'panel-title', '任务不可见'), close);
    panel.append(head, errorCard('该任务不在当前页，也未出现在当前版本计算事实中。可能已移出管理范围或链接已过期。', () => navigate(taskHash(version.id, current.offset, null))));
    return panel;
  }

  const head = node('div', 'panel-head');
  const titleBox = node('div');
  titleBox.append(node('h2', 'panel-title', task?.title || fact?.title || '未命名任务'));
  titleBox.append(node('div', 'note task-number', formatTaskNumber(task?.visibleKey || fact?.key, version.uniqueIdPrefix) + ' · ' + (task?.typeName || '计算事实')));
  head.append(titleBox, close);
  panel.append(head);

  const facts = node('dl', 'facts');
  const addFact = (label, value) => {
    const item = node('div', 'fact');
    item.append(node('dt', null, label), node('dd', null, value || '未知'));
    facts.append(item);
  };
  addFact('来源工单 ID', task?.sourceTaskId || fact?.sourceTaskId);
  addFact('原始状态', task?.rawStatus || fact?.rawStatus);
  addFact('职能', (task?.functionName || fact?.functionName) || (task?.functionResolution === 'missing' ? '未填写' : '待配置'));
  if (fact?.manualDeletion?.state === 'review') addFact('原人工删除原因', fact.manualDeletion.reason);
  addFact('来源可用性', PRESENCE_NAMES[task?.sourcePresence ?? fact?.sourcePresence] ?? '待核对');
  addFact('最近同步', formatDate(task?.lastSyncedAt ?? fact?.lastSyncedAt));
  const parentSourceTaskId = task?.parentSourceTaskId ?? fact?.parentSourceTaskId;
  const parentKey = task?.parentVisibleKey || management?.items.find(item => item.sourceTaskId === parentSourceTaskId)?.key;
  addFact('父任务编号', parentKey ? formatTaskNumber(parentKey, version.uniqueIdPrefix) : parentSourceTaskId ? '父任务未纳入' : '无');
  panel.append(facts);

  const issues = [...new Set([...(task?.structureIssues ?? []).map(code => ISSUE_NAMES[code] ?? code), ...(fact?.issues ?? [])])];
  if (issues.length) {
    const section = node('section', 'panel-section');
    section.append(node('h3', null, '当前问题'));
    const list = node('ul', 'issue-list');
    for (const item of issues) list.append(node('li', null, item));
    section.append(list);
    panel.append(section);
  }

  if (fact) {
    const section = node('section', 'panel-section');
    section.append(node('h3', null, '计算事实'));
    const facts2 = node('dl', 'facts');
    const add = (label, value) => {
      const item = node('div', 'fact');
      item.append(node('dt', null, label), node('dd', null, value));
      facts2.append(item);
    };
    const dev = fact.timing?.development?.workingDays;
    const test = fact.timing?.test?.workingDays;
    if(fact.risk){add('业务风险',({high:'高风险',watch:'需关注',normal:'正常',pending:'待开始',unknown:'未知'})[fact.risk.level]);add('反馈与计划对比',feedbackSummary(fact));add('风险说明',fact.risk.reason);if(fact.risk.feedback?.note)add('风险原因 / 所需协助',fact.risk.feedback.note);}
    add('计划工作日', fact.planWorkingDays === null || fact.planWorkingDays === undefined ? '未知' : fact.planWorkingDays + ' 日');
    const terminalDue = fact.semantic === 'delivered' ? '已完成，无需到期提醒' : fact.semantic === 'non_delivery' ? '已结束，无需到期提醒' : null;
    add('到期判断', terminalDue ?? (fact.due?.overdue ? '已逾期 ' + fact.due.workingDays + ' 个工作日' : fact.due?.dueSoon ? '3 个工作日内到期' : fact.due ? '未逾期' : '不可判断'));
    add('开发计时', dev === null || dev === undefined ? '未知' : dev + ' 个工作日');
    add('测试计时', test === null || test === undefined ? '未知' : test + ' 个工作日');
    section.append(facts2);
    panel.append(section);
  }

  if (onActualSaved && fact && fact.kind !== 'requirement') {
    const section = node('section', 'panel-section');
    section.append(node('h3', null, '实际时间'));
    for (const correction of fact.timingCorrections ?? []) section.append(node('p', correction.conflicts.length ? 'notice' : 'note', correction.message || '已使用人工修正；未修改字段继续跟随 TB。'));
    const edit = button(['owner', 'admin'].includes(state.actor?.role) ? '修改实际时间' : '查看实际时间记录', () => openActualTimeEditor(version, fact, onActualSaved), 'button small');
    edit.disabled = !state.actualTimeReady;
    const supplement = button(['admin','owner'].includes(state.actor?.role) ? '补录日历外时段' : '查看补录记录',
      () => openSupplement(version, fact, onActualSaved));
    supplement.disabled = edit.disabled;
    const controls = node('div', 'section-actions');
    controls.append(edit, supplement);
    section.append(controls);
    if (!state.actualTimeReady) section.append(node('p', 'note', '实际时间修正尚未启用，请联系管理员完成服务更新。'));
    panel.append(section);
  }

  const historySection = node('section', 'panel-section');
  historySection.append(node('h3', null, '来源历史'));
  const historyActions = node('div', 'section-actions');
  const historyBox = node('div', 'history-list');
  historyBox.append(node('div', 'history-item', '选择历史类型后读取。来源动态时间不等于系统观察时间。'));
  const read = kind => {
    historyBox.replaceChildren(node('div', 'history-item', '正在读取历史，请等待结果…'));
    api('/api/versions/' + version.id + '/tasks/' + encodeURIComponent(current.taskId) + '/history?kind=' + kind + '&offset=0')
      .then(data => renderHistoryItems(historyBox, data, kind))
      .catch(error => historyBox.replaceChildren(errorCard('历史读取失败：' + error.message)));
  };
  historyActions.append(button('来源动态', () => read('activities')), button('系统观察', () => read('observations')));
  historySection.append(historyActions, historyBox);
  panel.append(historySection);
  return panel;
}


export function actualTimeInput(value) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (!dayKey(value)) return '';
  return dayKey(value) + 'T' + new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
}
function actualTimeLabel(value) {
  const time = actualTimeInput(value);
  return time ? time.replace('T', ' ') + (time.length === 10 ? '（时分未提供）' : '') : '未知';
}
async function openSupplement(version, fact, onSaved) {
  const path = '/api/management/versions/' + version.id + '/items/' + fact.id;
  const editable = ['owner','admin'].includes(state.actor?.role);
  const dialog = node('dialog','actual-time-dialog');
  dialog.setAttribute('aria-label','日历外时段');
  const head = node('div','actual-time-head'), body = node('div','actual-time-body'), actions = node('div','actual-time-actions section-actions');
  head.append(node('h2','section-title','日历外时段'),button('关闭',()=>dialog.close()));
  dialog.append(head,body,actions);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  body.append(node('p','note','正在读取工单记录…'));
  let data;
  try { data = await api(path+'/actual-time'); }
  catch (e) { body.textContent=e.message; return; }
  if (!dialog.open) return;
  const {item,supplements=[]}=data;
  const names={development:'开发',test:'测试'};
  const choices=Object.entries(names).flatMap(([stage,name])=>item.timing[stage].rounds.map((r,i)=>({
    stage,key:r.key,round:r,label:name+' · 第 '+(i+1)+' 轮'
  })));
  const label=(text,control)=>{
    const field=node('label','field');
    field.append(node('span',null,text),control);
    return field;
  };
  function render(old=null,action='add') {
    body.replaceChildren(node('h3','section-title',item.key+' · '+item.title));
    actions.replaceChildren();
    const match=s=>choices.find(c=>c.key===s.round_key&&c.stage===s.stage);
    const canEdit=editable&&(old||choices.length);
    if (canEdit) {
      const select=node('select'), source=node('p','note'), grid=node('div','actual-time-grid');
      choices.forEach((c,i)=>select.add(new Option(c.label,String(i))));
      if(old&&!match(old))select.add(new Option(names[old.stage]+' · 原轮次已变化','-1'));
      select.selectedIndex=old&&match(old)?choices.indexOf(match(old)):old?choices.length:0;
      select.disabled=!!old;
      const start=node('input'),end=node('input'),reason=node('textarea'),evidence=node('textarea');
      for(const input of [start,end]) {input.type='datetime-local';input.disabled=action==='revoke';}
      if(old){start.value=actualTimeInput(old.starts_at);end.value=actualTimeInput(old.ends_at);}
      reason.maxLength=evidence.maxLength=2000;
      function showSource(){
        const r=choices[Number(select.value)]?.round;
        source.textContent=r?'来源 '+actualTimeLabel(r.source?.start)+' 至 '+(r.source?.end?actualTimeLabel(r.source.end):'未结束')+
          ' · 本轮 '+(r.workingDays??'未知')+' 工作日':'原轮次待核对';
      }
      select.onchange=showSource;
      showSource();
      grid.append(label('开始时间（北京）',start),label('结束时间（北京）',end));
      const verb={add:'补录',replace:'更正',revoke:'撤销'}[action];
      const result=node('p','notice');
      result.hidden=true;
      result.setAttribute('role','status');
      body.append(label('阶段与轮次',select),source,grid,label(verb+'原因',reason),label('核对依据',evidence),result);
      let preview=null,revision=0;
      const submit=button('预览'+verb,async()=>{
        const c=choices[Number(select.value)];
        const payload={snapshot:data.snapshot,stage:old?.stage??c.stage,roundKey:old?.round_key??c.key,action,id:old?.id,
          start:start.value,end:end.value,reason:reason.value,evidence:evidence.value,confirmed:!!preview,previewToken:preview?.previewToken};
        const ticket=revision;
        submit.disabled=true;
        try {
          const value=await api(path+'/work-supplements',{method:'POST',body:payload});
          if (value.saved) { clearVersionCaches(version.id);dialog.close();onSaved();return; }
          if(ticket!==revision)return;
          preview=value;
          result.textContent='有效时长变化 '+(value.deltaMinutes>0?'+':'')+value.deltaMinutes+' 分钟 · 本轮 '+(value.roundDays??'未知')+
            ' 工作日 · '+names[payload.stage]+'累计从 '+(value.previousDays??'未知')+' 变为 '+(value.totalDays??'未知')+' 工作日';
          submit.textContent='确认'+verb;
        } catch(e) { result.textContent=e.message;preview=null;submit.textContent='预览'+verb; }
        finally {submit.disabled=false;}
        result.hidden=false;
        result.scrollIntoView({block:'nearest'});
      },'button primary');
      body.oninput=()=>{revision++;preview=null;result.hidden=true;submit.textContent='预览'+verb;};
      if(old)actions.append(button('取消',()=>render()));
      actions.append(submit);
    } else if(editable)body.append(node('p','note','暂无可补录的计时轮次，请先核对实际时间。'));
    body.append(node('h3','section-title','补录记录'));
    if(!supplements.length)body.append(node('p','note','暂无补录记录'));
    for (const s of supplements) {
      const entry=node('div','actual-time-preview-round');
      entry.append(node('h4',null,(match(s)?.label??names[s.stage]+' · 原轮次已变化')+' · '+(s.revoked_at?(supplements.some(v=>v.replaces===s.id)?'已更正':'已撤销'):s.problem?'待核对':'已确认')),
        node('p',null,actualTimeLabel(s.starts_at)+' 至 '+actualTimeLabel(s.ends_at)),
        node('p','note',s.operator+' · '+actualTimeLabel(s.confirmed_at)+' · '+s.reason+' · 依据 '+s.evidence));
      if(s.problem&&!s.revoked_at)entry.append(node('p','notice',s.problem));
      if(editable&&!s.revoked_at&&!old){
        if(match(s))entry.append(button('更正',()=>render(s,'replace')));
        entry.append(button('撤销',()=>render(s,'revoke')));
      }
      body.append(entry);
    }
    body.scrollTop=0;
  }
  render();
}

async function openActualTimeEditor(version, fact, onSaved) {
  const endpoint = '/api/management/versions/' + version.id + '/items/' + fact.id + '/actual-time';
  const editable = ['owner', 'admin'].includes(state.actor?.role);
  const dialog = node('dialog', 'actual-time-dialog'); dialog.setAttribute('aria-label', editable ? '修改实际时间' : '实际时间记录');
  const head = node('div', 'actual-time-head');
  head.append(node('h2', 'section-title', editable ? '修改实际时间' : '实际时间记录'), button('关闭', () => dialog.close(), 'button small'));
  const form = node('form'), body = node('div', 'actual-time-body'), actions = node('div', 'actual-time-actions section-actions');
  form.append(body, actions); dialog.append(head, form); document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true }); dialog.showModal();
  const errorBox = node('div', 'error-box'); errorBox.setAttribute('role', 'alert'); errorBox.hidden = true;
  const fail = error => { errorBox.textContent = error?.message || '读取或保存失败，请重试'; errorBox.hidden = false; errorBox.scrollIntoView({ block: 'nearest' }); };
  let data, stage = fact.typeName?.includes('测试') ? 'test' : 'development', selected, draft, reason = '', pendingCount;
  const drafts = new Map(), stageName = value => value === 'test' ? '测试' : '开发';
  const label = (text, control) => { const field = node('label', 'field'); field.append(node('span', null, text), control); return field; };
  const option = (select, value, text) => { const item = node('option', null, text); item.value = value; select.append(item); };
  const rawRounds = () => data.item.sourceTiming?.[stage]?.rounds ?? [];
  const choices = () => [ ...rawRounds().map((r, i) => ({ key: r.anchors?.[0] ?? 'empty', label: '第 ' + (i + 1) + ' 轮 · ' + actualTimeLabel(r.start) + ' 至 ' + actualTimeLabel(r.end), raw: r })), ...(rawRounds().length ? [] : [{ key: 'empty', label: '尚无来源轮次（可补充实际时间）', raw: { start: null, end: null } }]), ...(data.item.timingCorrections ?? []).filter(c => c.stage === stage && c.pending).map(c => ({ key: 'pending:' + c.id, label: '待核对修正 · ' + actualTimeLabel(c.lastValid?.start) + ' 至 ' + actualTimeLabel(c.lastValid?.end), correction: c })) ];
  const fieldChanged = (d, field) => JSON.stringify(d.fields[field]) !== JSON.stringify(d.initial[field]);
  const dirty = d => d.resolution || d.rebind || (d.correction?.pending && d.target !== d.initialTarget) || ['start', 'end'].some(f => fieldChanged(d, f));
  const modified = () => [...drafts.values()].filter(dirty);
  const updateCount = () => { if (pendingCount) pendingCount.textContent = '已修改 ' + modified().length + ' 个轮次'; };
  const choose = key => {
    selected = choices().find(c => c.key === key) ?? choices().at(-1);
    const correction = selected.correction ?? data.item.timingCorrections?.find(c => c.stage === stage && c.key === selected.key && !c.pending);
    const draftKey = stage + ':' + selected.key;
    if (!drafts.has(draftKey)) {
      const fields = Object.fromEntries(['start', 'end'].map(f => [f, { mode: correction?.fields[f]?.mode ?? 'inherit', value: actualTimeInput(correction?.fields[f]?.value) }]));
      const target = rawRounds()[0]?.anchors?.[0] ?? 'empty';
      drafts.set(draftKey, { stage, key: selected.key, label: selected.label, correction, fields, initial: structuredClone(fields), target, initialTarget: target, rebind: false, resolution: null, raw: selected.raw });
    }
    draft = drafts.get(draftKey); draw();
  };
  const load = async () => {
    body.replaceChildren(node('p', 'note', '正在读取实际时间…'));
    try { data = await api(endpoint); drafts.clear(); choose(choices().at(-1).key); }
    catch (error) { body.replaceChildren(errorBox); fail(error); actions.replaceChildren(button('重新读取', load, 'button')); }
  };
  const draw = () => {
    body.replaceChildren(errorBox); errorBox.hidden = true;
    body.append(node('p', 'task-number', formatTaskNumber(data.item.key, version.uniqueIdPrefix) + ' · ' + data.item.title));
    const pickers = node('div', 'actual-time-grid'), stageSelect = node('select'), roundSelect = node('select');
    stageSelect.setAttribute('aria-label', '计时阶段'); roundSelect.setAttribute('aria-label', '计时轮次');
    for (const value of ['development', 'test']) option(stageSelect, value, stageName(value)); stageSelect.value = stage;
    for (const choice of choices()) option(roundSelect, choice.key, choice.label); roundSelect.value = selected.key;
    stageSelect.addEventListener('change', () => { stage = stageSelect.value; choose(choices().at(-1).key); });
    roundSelect.addEventListener('change', () => choose(roundSelect.value));
    pickers.append(label('计时阶段', stageSelect), label('计时轮次', roundSelect)); body.append(pickers);
    if (draft.correction?.pending) {
      body.append(node('p', 'notice', '来源轮次发生变化，本条修正尚未套用。请核对后重新关联目标轮次，或恢复使用 TB 时间。'));
      const target = node('select'); target.setAttribute('aria-label', '重新关联目标轮次');
      for (const choice of choices().filter(c => c.raw)) option(target, choice.key, choice.label); target.value = draft.target;
      target.addEventListener('change', () => { draft.target = target.value; draw(); }); body.append(label('重新关联目标轮次', target));
      if (editable) { const check = node('input'); check.type = 'checkbox'; check.checked = draft.rebind; check.addEventListener('change', () => { draft.rebind = check.checked; updateCount(); }); body.append(label('已核对，确认将这条修正关联到所选轮次', check)); }
    } else if (draft.correction?.conflicts.length) body.append(node('p', 'notice', '来源时间有变化，待核对。当前继续保留人工值；时间倒置时保留上次有效结果。'));
    const raw = draft.correction?.pending ? choices().find(c => c.key === draft.target)?.raw : selected.raw;
    const comparison = node('dl', 'facts');
    for (const f of ['start', 'end']) {
      const item = node('div', 'fact'), override = draft.correction?.fields[f];
      const effective = draft.correction ? (draft.correction.effective ?? draft.correction.lastValid)?.[f] : raw?.[f];
      item.append(node('dt', null, f === 'start' ? '实际开始' : '实际结束'), node('dd', null, 'TB：' + actualTimeLabel(raw?.[f]) + ' ｜ 当前：' + actualTimeLabel(effective) + '（' + (override ? override.mode === 'unknown' ? '人工清空' : '人工修正' : '跟随 TB') + '）')); comparison.append(item);
    }
    body.append(comparison);
    if (editable) {
      const fields = node('div', 'actual-time-grid');
      for (const f of ['start', 'end']) {
        const box = node('div'), mode = node('select'), date = node('input'), time = node('input'), inputs = node('div', 'actual-time-inputs');
        const name = f === 'start' ? '实际开始' : '实际结束'; date.type = 'date'; time.type = 'time'; time.step = '60';
        date.value = draft.fields[f].value.slice(0, 10); time.value = draft.fields[f].value.includes('T') ? draft.fields[f].value.slice(11, 16) : '';
        mode.setAttribute('aria-label', name + '时间处理方式'); date.setAttribute('aria-label', name + '日期'); time.setAttribute('aria-label', name + '时分');
        for (const [value, text] of [['inherit', '跟随 TB'], ['date', '指定时间'], ['unknown', '清空为未知']]) option(mode, value, text); mode.value = draft.fields[f].mode;
        const update = () => { draft.fields[f].mode = mode.value; inputs.hidden = date.disabled = time.disabled = mode.value !== 'date'; date.required = time.required = mode.value === 'date' && fieldChanged(draft, f); updateCount(); };
        mode.addEventListener('change', update);
        for (const input of [date, time]) input.addEventListener('input', () => { draft.fields[f].value = date.value + (time.value ? 'T' + time.value : ''); update(); });
        update(); inputs.append(date, time); box.append(label(name + '时间', mode), inputs); fields.append(box);
      }
      body.append(fields);
      const reasonInput = node('textarea'); reasonInput.value = reason; reasonInput.required = true; reasonInput.maxLength = 2000; reasonInput.setAttribute('aria-label', '修改原因');
      reasonInput.addEventListener('input', () => { reason = reasonInput.value; }); body.append(label('修改原因（本次所有轮次共用）', reasonInput));
      body.append(node('p', 'note', '按北京时间保存到分钟，允许未来时间。确认保存即视为人工核实，按生效起止和公司日历计算工作日，并扣除本轮 TB 已知暂停及其他不计时区间。旧日期修正包含起止当天的工作时段。可切换阶段和轮次一起保存，未修改字段继续跟随 TB。'));
    }
    if (data.item.timing?.[stage]?.durationUnverified) body.append(node('p', 'note', '工作日暂不可计算：请检查实际开始时间是否缺失，以及起止范围是否有效。人工确认的有效起止可直接计算，无需再次核实。'));
    const history = node('details', 'actual-time-history'); history.append(node('summary', null, '修正记录（' + data.history.length + '）'));
    for (const event of data.history) {
      const entry = node('div', 'history-item'), after = event.after_value, before = event.before_value;
      entry.append(node('b', null, event.actor + ' · ' + formatDate(event.occurred_at) + ' · ' + stageName(after.stage)), node('p', null, '原因：' + event.reason));
      if (after.evidence) entry.append(node('p', 'note', '历史依据：' + after.evidence));
      for (const field of ['start', 'end']) entry.append(node('p', 'note', (field === 'start' ? '开始' : '结束') + '：' + actualTimeLabel(before ? before.effective?.[field] : after.source?.[field]) + ' → ' + actualTimeLabel(after.effective?.[field]) + ' · ' + (after.fields[field] ? after.fields[field].mode === 'unknown' ? '人工清空' : '人工修正' : '跟随 TB')));
      entry.append(node('p', 'note', '轮次来源事件：' + (after.anchors.join('、') || '无来源轮次') + (after.rebind ? ' · 人工重新关联' : '') + (after.active ? '' : ' · 已恢复来源'))); history.append(entry);
    }
    body.append(history);
    actions.replaceChildren(button('取消', () => dialog.close(), 'button'));
    if (editable) {
      pendingCount = node('span', 'note'); actions.append(pendingCount); updateCount();
      actions.append(button('预览修改', () => preview(), 'button primary'));
      if (draft.correction) {
        if (!draft.correction.pending && draft.correction.conflicts.length) actions.append(button('保留人工修正', () => preview('keep'), 'button'));
        actions.append(button('恢复使用 TB 时间', () => preview('restore'), 'button'));
      }
    }
  };
  const changeFor = d => {
    const fields = Object.fromEntries(['start', 'end'].map(f => {
      if (!fieldChanged(d, f)) {
        const previous = d.correction?.fields[f];
        return [f, previous ? { mode: previous.mode, ...(previous.mode === 'date' ? { value: previous.value } : {}) } : { mode: 'inherit' }];
      }
      const field = d.fields[f];
      return [f, { mode: field.mode, ...(field.mode === 'date' ? { value: field.value + ':00+08:00' } : {}) }];
    }));
    return { stage: d.stage, roundKey: d.correction?.pending ? d.target : d.key, ...(d.correction ? { correctionId: d.correction.id } : {}), rebind: Boolean(d.correction?.pending && d.rebind), fields, ...(d.resolution ? { resolution: d.resolution } : {}) };
  };
  const preview = resolve => {
    if (resolve) draft.resolution = resolve;
    const changed = modified();
    if (!changed.length) { fail(new Error('请先修改至少一个轮次')); return; }
    if (!reason.trim()) { fail(new Error('请填写修改原因')); return; }
    for (const d of changed) {
      if (d.correction?.pending && d.resolution !== 'restore' && !d.rebind) { fail(new Error(stageName(d.stage) + ' · ' + d.label + '：请确认重新关联或恢复来源')); return; }
      if (d.resolution !== 'restore') for (const f of ['start', 'end']) if (fieldChanged(d, f) && d.fields[f].mode === 'date' && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(d.fields[f].value)) { fail(new Error(stageName(d.stage) + ' · ' + d.label + '：请补充' + (f === 'start' ? '开始' : '结束') + '日期和时分')); return; }
    }
    const changes = changed.map(changeFor), summary = node('section', 'actual-time-preview'); summary.append(node('h3', null, '确认修改内容（' + changes.length + ' 个轮次）'));
    for (const d of changed) {
      const group = node('div', 'actual-time-preview-round'); group.append(node('h4', null, stageName(d.stage) + ' · ' + d.label));
      for (const f of ['start', 'end']) {
        const field = d.fields[f], text = d.resolution === 'restore' || field.mode === 'inherit' ? '恢复／继续跟随 TB' : field.mode === 'unknown' ? '清空为未知' : field.value.replace('T', ' ');
        const before = d.correction ? (d.correction.effective ?? d.correction.lastValid)?.[f] : d.raw?.[f];
        group.append(node('p', null, (f === 'start' ? '实际开始：' : '实际结束：') + actualTimeLabel(before) + ' → ' + text));
      }
      if (d.resolution === 'keep') group.append(node('p', 'note', '保留人工修正，并确认本次 TB 来源。')); summary.append(group);
    }
    summary.append(node('p', null, '修改原因：' + reason), node('p', 'note', '本次修改一次提交、全部成功或全部不保存。预估时间、TB 状态和完成门槛保持现状；确认保存即视为人工核实；缺少开始时间或区间无效时不补造工作日数。'));
    body.replaceChildren(errorBox, summary); errorBox.hidden = true;
    const save = button('确认保存', async () => {
      save.disabled = true;
      try {
        await api(endpoint, { method: 'POST', body: { snapshot: data.snapshot, changes, reason, confirmed: true } });
        clearVersionCaches(version.id); dialog.close(); onSaved();
      } catch (error) { fail(error); save.disabled = false; if (error.status === 409) actions.append(button('重新读取并核对', load, 'button')); }
    }, 'button primary');
    actions.replaceChildren(button('返回编辑', draw, 'button'), button('取消', () => dialog.close(), 'button'), save);
  };
  form.addEventListener('submit', event => { event.preventDefault(); }); await load();
}

export function renderWorkTimeline(timelineItems, management, {requirement = {}, onOpen, rangeItems = timelineItems, historical = false, cutoff = null, plannedCompletion = null, actualCompletion = null} = {}) {
  const todayKey = dayKey(cutoff ?? new Date());
  const actualSpans = new Map(timelineItems.map(item => [item.id, historical ? (item.actualStart && item.actualEnd ? {state:'done',start:item.actualStart,startKey:dayKey(item.actualStart),end:item.actualEnd,endKey:dayKey(item.actualEnd),ended:true,completed:['delivered','non_delivery'].includes(item.semantic),workingDays:item.period?.working} : {state:'unknown'}) : actualTimelineSpan(item,todayKey)]));
  const visible = [...actualSpans.values()].filter(span => span.state === 'doing' || span.state === 'done');
  const starts = [...rangeItems.map(item => dayValue(item.plannedStartAt)),...(historical ? [dayValue(plannedCompletion),dayValue(actualCompletion)] : []),...visible.map(span => dayValue(span.start))].filter(value => value !== null);
  const ends = [...rangeItems.map(item => dayValue(item.plannedDueAt)),...(historical ? [dayValue(plannedCompletion),dayValue(actualCompletion)] : []),...visible.map(span => dayValue(span.endKey))].filter(value => value !== null);
  const timelineStart = starts.length ? Math.min(...starts) : null, timelineEnd = ends.length ? Math.max(...ends) : null;
    const timelineCard = node('div', 'card requirement-timeline-card');
    if (!timelineItems.length) {
      timelineCard.append(emptyCard('当前需求没有可识别的核心专业子单或测试工作单。'));
    } else {
      const timeline = node('div', 'requirement-timeline');
      const timelineInner = node('div', 'requirement-timeline-inner');
      timeline.tabIndex = 0;
      timeline.setAttribute('role', 'region');
      timeline.setAttribute('aria-label', '按日工单时间线，可横向滚动；左侧工单信息固定');
      const days = requirementCalendar(timelineStart, timelineEnd, management.calendar ?? {});
      if (historical && !management.calendar) for (const day of days) { day.working=null; day.special=false; }
      timelineInner.style.setProperty('--day-count', String(Math.max(1, days.length)));
      const axis = node('div', 'requirement-timeline-axis');
      axis.append(node('div', 'requirement-axis-corner', historical ? '工单' : '工单 / 预估 / 实际'));
      const axisTrack = node('div', 'requirement-axis-track');
      if (days.length) {
        const weeks = node('div', 'requirement-weeks'), dates = node('div', 'requirement-dates');
        for (let index = 0; index < days.length;) {
          let end = index + 1;
          while (end < days.length && days[end].weekday !== 1) end++;
          const week = node('span', null, 'W' + (weeks.childElementCount + 1) + ' · ' + days[index].key.slice(5) + '–' + days[end - 1].key.slice(5));
          week.style.gridColumn = 'span ' + (end - index);
          weeks.append(week); index = end;
        }
        for (const day of days) {
          const cell = node('div', 'requirement-day' + (day.working===false ? ' rest' : day.special ? ' special' : ''));
          cell.append(node('strong', null, day.key.slice(8)), node('small', null, '日一二三四五六'[day.weekday]));
          if (day.working===false || day.special) cell.append(node('em', null, day.special ? '班' : '休'));
          dates.append(cell);
        }
        axisTrack.append(weeks, dates);
      } else {
        axisTrack.append(node('span', 'requirement-range-note', '日期范围未完整配置或超过十年；请查看每张工单的起止时间'));
      }
      axis.append(axisTrack);
      timelineInner.append(axis);
      const today = historical ? null : requirementCalendar(new Date(), new Date())[0]?.key;
      const todayIndex = days.findIndex(day => day.key === today);
      for (const item of timelineItems) {
        const row = node('div', 'requirement-timeline-row');
        if (historical) { row.dataset.kind=item.kind; row.dataset.function=item.functionName??''; }
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.setAttribute('aria-label', '查看任务详情：' + item.title);
        const openTask = () => onOpen?.(item, row);
        row.addEventListener('click', openTask);
        row.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openTask(); }
        });
        const actual = actualSpans.get(item.id) ?? { state: 'unknown' };
        const actualText = timelineActualText(historical ? {start:item.actualStart,end:item.actualEnd,workingDays:item.period?.working} : actual, {historical});
        const label = node('div', 'requirement-timeline-label');
        const taskTitle = node('div', 'timeline-task-title');
        const taskName = node('b', null, item.title || '未命名工单');
        if (item.kind === 'professional' && requirement.rules?.foundation?.value?.includes(item.functionName)) {
          const star = node('span', 'foundation-task-star', '★');
          star.title = '基础流程任务';
          star.setAttribute('aria-label', '基础流程任务');
          taskTitle.append(star);
        }
        taskTitle.append(taskName);
        label.append(taskTitle, node('span', 'gantt-estimate-label', timelineEstimateText(item)), node('span', 'gantt-actual-label ' + (actual.state === 'not_started' ? 'is-pending' : actual.state === 'unknown' ? 'is-unknown' : 'is-active'), actualText));
        const track = node('div', 'requirement-track');
        const itemDays = requirementCalendar(item.plannedStartAt, item.plannedDueAt);
        const startIndex = days.findIndex(day => day.key === itemDays[0]?.key);
        const endIndex = days.findIndex(day => day.key === itemDays.at(-1)?.key);
        const actualStartIndex = actual.startKey ? days.findIndex(day => day.key === actual.startKey) : -1;
        const actualEndIndex = actual.endKey ? days.findIndex(day => day.key === actual.endKey) : -1;
        for (const day of days) track.append(node('span', 'requirement-day-cell' + (!day.working ? ' rest' : day.special ? ' special' : '')));
        if (todayIndex >= 0) {
          const marker = node('span', 'requirement-today');
          marker.style.left = ((todayIndex + .5) / days.length * 100) + '%';
          marker.title = '今天（北京时间）：' + today;
          track.append(marker);
        }
        const tone = timelineTone(item);
        if (startIndex >= 0 && endIndex >= startIndex) {
          const hasFeedback = !['delivered', 'non_delivery', 'not_started'].includes(item.semantic) && Boolean(item.risk?.feedback?.progressPercent != null && item.risk?.feedback?.situation && item.risk?.feedback?.submittedAt);
          const bar = node('div', 'requirement-bar ' + tone + (hasFeedback ? ' has-feedback' : ''), timelineStatusText(item));
          bar.style.left = (startIndex / days.length * 100) + '%';
          bar.style.width = ((endIndex - startIndex + 1) / days.length * 100) + '%';
          bar.title = item.title + ' · ' + timelineStatusText(item) + ' · ' + timelineEstimateText(item);
          track.append(bar);
        } else {
          track.append(node('div', 'requirement-unplanned', historical ? '未排期，不绘制计划时间条' : '周期未配置，不绘制预估时间条'));
        }
        if (actual.state === 'doing' || actual.state === 'done') {
          if (actualStartIndex >= 0 && actualEndIndex >= actualStartIndex) {
            const actualBar = node('div', 'requirement-actual-bar ' + tone);
            actualBar.style.left = (actualStartIndex / days.length * 100) + '%';
            actualBar.style.width = ((actualEndIndex - actualStartIndex + 1) / days.length * 100) + '%';
            actualBar.title = item.title + ' · ' + actualText;
            if (actual.completed) actualBar.append(node('i', null));
            track.append(actualBar);
          }
        }
        if (historical) {
          for (const [value, kind, title] of (dayKey(plannedCompletion) && dayKey(plannedCompletion)===dayKey(actualCompletion) ? [[actualCompletion,'actual','计划/实际完成']] : [[plannedCompletion,'plan','计划完成'],[actualCompletion,'actual','实际完成']])) {
            const index = days.findIndex(day => day.key === dayKey(value));
            if (index >= 0) { const marker = node('span', 'history-completion ' + kind); marker.style.left = ((index + .5) / days.length * 100) + '%'; marker.title = title + '：' + dayKey(value); if(item===timelineItems[0]) marker.append(node('span','history-marker-caption',title+' '+dayKey(value).slice(5))); track.append(marker); }
          }
          const dueIndex = days.findIndex(day => day.key === dayKey(item.plannedDueAt));
          if (dueIndex >= 0 && actualEndIndex > dueIndex) { const extension = node('div','history-extension'); extension.style.left = ((dueIndex + 1) / days.length * 100) + '%'; extension.style.width = ((actualEndIndex - dueIndex) / days.length * 100) + '%'; track.append(extension); }
        }
        row.append(label, track);
        timelineInner.append(row);
      }
      timeline.append(timelineInner);
      const legend = node('div', 'requirement-timeline-legend');
      for (const [tone, text] of [['done', '终态'], ['active', '进行中 / 处理中'], ['pending', '未开始'], ['risk', '已逾期'], ['rest', '休息日（不计工作日）'], ['special', '特殊工作日（计工作日）']]) {
        const entry = node('span'); entry.append(node('i', 'requirement-legend-dot ' + tone), node('span', null, text)); legend.append(entry);
      }
      legend.append(node('span', null, '实线：实际执行起止（包含暂停间隔）；历时按有效计时累计；圆点：有实际结束且已进入终态；灰线：今天（北京时间）'));
      if (historical) {
        legend.replaceChildren();
        for(const [kind,text] of [['planned','计划（最终计划快照）'],['art','实际 · 资产类'],['dev','实际 · 生产类'],['test','实际 · 测试'],['accept','实际 · 验收'],['extension','超出计划期限'],['plan-marker','计划完成线'],['actual-marker','实际完成线']]) { const entry=node('span'); entry.append(node('i','history-legend-dot '+kind),document.createTextNode(text)); legend.append(entry); }
        legend.append(node('div','history-timeline-note',management.calendar?'时间线可左右滑动查看完整区间；灰色为休息日、浅绿色为特殊工作日。计划与实际同日完成时合并标记；空白表示环节衔接间隙，不作工单计时历时。':'冻结日历缺失，不标注历史休息日或特殊工作日；工作日周期不可计算。'));
      }
      timelineCard.append(timeline, legend);
    }

  return timelineCard;
}

function renderHistoryItems(container, data, kind) {
  container.replaceChildren();
  if (!data.items.length) {
    container.append(node('div', 'history-item', kind === 'activities' ? '当前没有来源动态记录。' : '当前没有系统观察记录。'));
    return;
  }
  for (const item of data.items) {
    const row = node('div', 'history-item');
    if (kind === 'activities') {
      row.append(node('b', null, item.action || '来源动态'), node('span', null, '发生：' + formatDate(item.occurredAt) + ' · 读取：' + formatDate(item.fetchedAt)));
    } else {
      let factsText = '';
      try {
        factsText = Object.entries(item.facts ?? {}).slice(0, 6).map(([key, value]) => key + '=' + (typeof value === 'object' ? JSON.stringify(value) : value)).join(' · ');
      } catch {
        factsText = '观察事实无法展开';
      }
      row.append(node('b', null, '系统观察到来源更新'), node('span', null, '观察：' + formatDate(item.observedAt) + ' · 来源更新：' + formatDate(item.sourceUpdatedAt)));
      if (factsText) row.append(node('div', 'cell-note', factsText));
    }
    container.append(row);
  }
  if (data.nextOffset !== null && data.nextOffset !== undefined) {
    container.append(node('div', 'history-item', '当前最多显示前 100 条；更多历史将在后续批次支持翻页。'));
  }
}

// Calendar geometry uses Beijing calendar days, independent of task time-of-day.
export function requirementCalendar(start, end, calendar = {}) {
  const localDay = value => {
    if (value === null || value === undefined || value === '') return null;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return null;
    const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
    return Date.parse(key + 'T00:00:00Z');
  };
  const first = localDay(start), last = localDay(end);
  if (first === null || last === null || last < first || last - first > 3659 * 86400000) return [];
  const days = [];
  for (let at = first; at <= last; at += 86400000) {
    const key = new Date(at).toISOString().slice(0, 10), weekday = new Date(at).getUTCDay();
    const weekend = weekday === 0 || weekday === 6, entry = calendar[key];
    const working = typeof entry === 'boolean' ? entry : entry?.working ?? !weekend;
    days.push({ key, at, weekday, working, special: weekend && working });
  }
  return days;
}

async function renderRequirements(current, view) {
  setTitle('核心需求详情', '核心交付时间线与其他直属工作单');
  const versions = await loadVersions();
  if (!versions.length) {
    view.replaceChildren(emptyCard('暂无活跃版本，当前没有可查看的核心需求。'));
    return;
  }

  const version = current.versionId ? versions.find(item => item.id === current.versionId) : versions[0];
  if (!version) {
    setTitle('版本不存在', '当前可见版本中没有该对象');
    view.replaceChildren(errorCard('当前可见版本中没有该对象。', () => navigate('#/requirements')));
    return;
  }
  let management;
  try {
    management = await managementFor(version.id);
  } catch (error) {
    view.replaceChildren(errorCard('需求与阶段读取失败：' + error.message, () => route()));
    return;
  }
  const requirement = current.requirementId
    ? management.requirements.find(item => item.id === current.requirementId)
    : management.requirements[0] ?? null;
  if (!current.versionId || (!current.requirementId && requirement)) {
    const hash = requirementsHash(version.id, requirement?.id);
    history.replaceState(null, '', hash);
    syncVersionSelect(parseHash(hash));
  }
  const breadcrumbs = node('div', 'breadcrumbs');
  breadcrumbs.append(link('行动中心', '#/action'), node('span', null, '/'), link(version.displayName, versionHash(version.id)), node('span', null, '/'), node('b', null, requirement?.title || '核心需求'));
  const wrap = node('div');
  const requirementHeader = node('div', 'requirement-header');
  const requirementPicker = node('label', 'requirement-picker');
  requirementPicker.append(node('span', 'sr-only', '切换核心需求'));
  const requirementSelect = node('select', 'select');
  for (const candidate of management.requirements) {
    const option = node('option', null, candidate.title || '未命名需求');
    option.value = candidate.id;
    option.selected = candidate.id === requirement?.id;
    requirementSelect.append(option);
  }
  requirementSelect.disabled = management.requirements.length === 0;
  requirementSelect.addEventListener('change', event => navigate(requirementsHash(version.id, event.target.value)));
  requirementPicker.append(requirementSelect);
  requirementHeader.append(breadcrumbs, requirementPicker);
  wrap.append(requirementHeader);

  if (current.requirementId && !requirement) {
    wrap.append(errorCard('当前版本计算事实中没有该需求。', () => navigate(requirementsHash(version.id))));
  } else if (requirement) {
    const root = management.items.find(item => item.id === requirement.id);
    const direct = root ? management.items.filter(item => item.parentSourceTaskId === root.sourceTaskId) : [];
    const timelineItems = sortTimelineItems(direct.filter(item => item.kind === 'professional' || item.typeName?.includes('测试')));
    const otherItems = direct.filter(item => !timelineItems.includes(item));
    const plannedStarts = direct.map(item => dayValue(item.plannedStartAt)).filter(value => value !== null);
    const plannedEnds = direct.map(item => dayValue(item.plannedDueAt)).filter(value => value !== null);
    const plannedStart = plannedStarts.length ? Math.min(...plannedStarts) : null;
    const plannedEnd = plannedEnds.length ? Math.max(...plannedEnds) : null;
    const terminalCount = direct.filter(item => ['delivered', 'non_delivery'].includes(item.semantic)).length;
    const issueCount = direct.filter(item => item.issues?.length).length;
    const currentStage = !requirement.stages.foundation?.complete ? '基础流程'
      : !requirement.stages.detail?.complete ? '全部内容制作'
        : !requirement.stages.test?.complete ? '测试阶段' : '已完成';

    const overview = node('section', 'card requirement-overview');
    const overviewMain = node('div', 'requirement-overview-main');
    overviewMain.append(node('div', 'note task-number', '核心需求 · ' + formatTaskNumber(root?.key, version.uniqueIdPrefix)), node('h1', 'requirement-title', requirement.title || '未命名需求'));
    overviewMain.append(node('div', 'requirement-meta', '需求负责人：' + (root?.executorName || '身份待核对') + ' · 版本：' + version.displayName + ' · 预计完成：' + formatDay(plannedEnd)));
    const tags = node('div', 'requirement-tags');
    const foundation = requirementStage(requirement.stages.foundation);
    tags.append(node('span', 'pill blue', '核心需求'), node('span', 'pill', direct.length + ' 张直属工作单'), node('span', 'pill', '基础流程 ' + foundation.text), riskPill(requirement.risk));
    overviewMain.append(tags);
    const facts = node('div', 'requirement-overview-facts');
    const overviewFacts = [
      ['计划周期', plannedStart && plannedEnd ? formatDay(plannedStart) + ' → ' + formatDay(plannedEnd) : '日期未完整配置'],
      ['终态工作单', terminalCount + ' / ' + direct.length],
      ['当前阶段', currentStage],
      ['数据异常', issueCount + ' 张']
    ];
    const factGroups = [node('div', 'requirement-fact-group'), node('div', 'requirement-fact-group')];
    for (const [index, [label, value]] of overviewFacts.entries()) {
      const fact = node('div', 'requirement-overview-fact');
      fact.append(node('span', 'note', label), node('b', null, value));
      factGroups[index % 2].append(fact);
    }
    facts.append(...factGroups);
    overview.append(overviewMain, facts);
    wrap.append(overview);

    const timelineSection = node('section', 'requirement-section');
    const timelineHead = node('div', 'section-head');
    timelineHead.append(node('div', null));
    timelineHead.firstChild.append(node('div', 'section-title', '工单时间线'), node('div', 'note', timelineItems.length + ' 张核心专业子单与测试工作单'));
    timelineHead.append(link('打开版本任务', versionHash(version.id), 'button small'));
    timelineSection.append(timelineHead);
    const timelineCard = renderWorkTimeline(timelineItems, management, {requirement,rangeItems:direct,onOpen:(item,row)=>openTaskDrawer(version,{items:[]},management,{...current,taskId:item.sourceTaskId},{returnFocus:row,onSaved:()=>route()})});
    timelineSection.append(timelineCard);
    wrap.append(timelineSection);

    const otherSection = node('section', 'requirement-section');
    const otherHead = node('div', 'section-head');
    otherHead.append(node('div', null), node('span', 'pill', otherItems.length + ' 张'));
    otherHead.firstChild.append(node('div', 'section-title', '其他直属工作单'), node('div', 'note', '不展开第二层后代；完整来源事实从版本任务进入'));
    otherSection.append(otherHead);
    if (!otherItems.length) {
      otherSection.append(emptyCard('当前需求没有其他直属工作单。'));
    } else {
      const grid = node('div', 'requirement-other-grid');
      for (const item of otherItems) {
        const card = node('article', 'card requirement-work-card');
        const cardHead = node('div', 'requirement-work-head');
        cardHead.append(node('span', 'pill', item.typeName || item.kind), node('span', 'pill ' + (item.due?.overdue ? 'red' : 'blue'), item.rawStatus || '状态未知'));
        card.append(cardHead, node('div', 'requirement-work-name', item.title), node('div', 'note', (item.executorName || '执行者身份待核对') + ' · ' + formatDay(item.plannedStartAt) + ' → ' + formatDay(item.plannedDueAt)), node('div', 'requirement-work-foot', item.issues?.length ? item.issues.length + ' 项数据问题' : '当前无数据问题'));
        grid.append(card);
      }
      otherSection.append(grid);
    }
    wrap.append(otherSection);
  }

  if(requirement&&wrap.querySelector('.requirement-overview'))feedbackUi.requirementTab({wrap,overview:wrap.querySelector('.requirement-overview'),version,requirement,current});
  view.replaceChildren(wrap);
}

export function peopleHash(personId, versionId = null, tab = null, offset = 0) {
  const query = new URLSearchParams();
  if (personId) query.set('person', personId);
  if (versionId) query.set('version', versionId);
  if (tab === 'history') { query.set('tab', 'history'); if (offset) query.set('offset', offset); }
  return '#/people' + (query.size ? '?' + query : '');
}

function renderPeople(current, view) {
  setTitle('人员详情', '');
  const revision = state.routeRevision;
  const workspace = node('div', 'person-workspace' + (state.personRailCollapsed ? ' person-rail-collapsed' : ''));
  const rail = node('aside', 'person-rail'); rail.setAttribute('aria-label', '人员列表');
  const railHead = node('div', 'person-rail-head'), railTitle = node('div', 'person-rail-title');
  railTitle.append(node('span', null, '人员列表'));
  const toggle = button('', () => { state.personRailCollapsed = !state.personRailCollapsed; updateRail(); }, 'person-rail-toggle');
  const updateRail = () => {
    workspace.classList.toggle('person-rail-collapsed', state.personRailCollapsed);
    toggle.textContent = state.personRailCollapsed ? '→' : '←';
    toggle.setAttribute('aria-label', (state.personRailCollapsed ? '展开' : '收起') + '人员列表');
    toggle.setAttribute('aria-expanded', String(!state.personRailCollapsed));
    railList.hidden = state.personRailCollapsed;
  };
  const railList = node('div', 'person-rail-list'); railList.append(loading('正在加载人员…'));
  railHead.append(railTitle, toggle); rail.append(railHead, railList);
  const pane = node('section', 'person-pane'); pane.setAttribute('aria-label', '人员详情'); pane.setAttribute('aria-live', 'polite');
  const kpis = node('div', 'person-kpis');
  const fillMetrics = data => {
    kpis.replaceChildren();
    for (const [key, title, tone] of [['inHand','在手核心子单',''],['concurrency','并发关注','amber'],['overdue','已逾期','red'],['dueSoon','三日内到期','blue']]) {
      const card = node('div', 'card person-kpi');
      card.append(node('div', 'note', title), node('div', 'person-metric ' + tone, data === 'loading' ? '加载中' : Number.isInteger(data?.[key]) ? data[key] : '未知'));
      kpis.append(card);
    }
  };
  const hero = node('div', 'person-hero');
  const layout = node('div', 'person-detail-layout'), main = node('section', 'card person-tasks'), recent = node('aside', 'card person-recent');
  main.setAttribute('aria-label', '当前承担的核心专业子单'); recent.setAttribute('aria-label', '最近变化');
  main.append(node('h2', 'section-title', '当前承担的核心专业子单'), loading('正在加载任务…'));
  recent.append(node('h2', 'section-title', '最近变化'), loading('正在加载变化…'));
  layout.append(main, recent); pane.append(hero, kpis, layout); workspace.append(rail, pane); view.replaceChildren(workspace); fillMetrics('loading'); updateRail();
  const live = () => state.actor && state.routeRevision === revision;
  const suffix = current.versionId ? '?version=' + encodeURIComponent(current.versionId) : '';
  const cache = state.personnel, directoryKey = 'directory:' + (current.versionId || '');
  const directoryError = node('div'), detailError = node('div'); pane.prepend(directoryError, detailError);
  const reportRefreshError = (container, message, retry) => container.replaceChildren(errorCard(message + '，当前显示上次成功读取的数据。', retry));
  const historyLink = person => button('查看完整历史', event => openHistory(person, event.currentTarget), 'row-link person-history-link');
  let activePerson;
  const renderHero = data => {
    const crumbs = node('div', 'breadcrumbs');
    crumbs.append(link('行动中心', '#/action'), node('span', null, '/'), node('span', null, current.versionId ? state.versions?.find(v => v.id === current.versionId)?.displayName || '所选版本' : '全部活跃版本'), node('span', null, '/'), node('b', null, data.name || '姓名待确认'));
    const heading = node('div', 'person-heading'), title = node('div');
    title.append(node('h1', 'person-title', data.name || '姓名待确认'));
    const mapping = { confirmed: '人员映射已确认', pending: '人员映射待确认', disabled: '人员映射已停用' }[data.mappingStatus] || '人员映射状态未知';
    const delivery = { none: '尚无消息投递记录', sent: '最近消息已发送', failed: '最近消息投递失败', unknown: '消息投递结果未知', unavailable: '钉钉消息不可投递或身份待核对' }[data.deliveryStatus] || '消息投递状态未知';
    title.append(node('p', 'person-sub', (data.position || '岗位待配置') + ' · ' + mapping + ' · ' + delivery));
    heading.append(title);
    hero.replaceChildren(crumbs, heading);
  };
  const openPersonTask = async (item, trigger) => {
    trigger.setAttribute('aria-busy', 'true');
    try {
      const version = state.versions?.find(v => v.id === item.versionId);
      if (!version) throw new Error('任务所属活跃版本不可用');
      const management = await managementFor(version.id);
      if (!live()) return;
      openTaskDrawer(version, { items: [] }, management, { ...current, taskId: item.sourceTaskId }, { returnFocus: trigger, onSaved: () => { void loadDetail(activePerson); } });
    } catch (error) { if (live()) showMessage('任务详情读取失败：' + error.message, 'error'); }
    finally { trigger.removeAttribute('aria-busy'); }
  };
  const renderChanges = (container, events) => {
    const list = node('div', 'person-timeline');
    for (const event of events) {
      const entry = node('div', 'person-change');
      entry.append(node('time', null, formatRiskDateTime(event.at)), node('div', 'note', event.text || '变化内容未知'));
      if (event.sourceTaskId) entry.append(node('div', 'task-number person-change-task', formatTaskNumber(event.taskNumber, event.uniqueIdPrefix)));
      if (event.kind === 'observation') entry.append(node('div', 'person-observed', '系统观察时间'));
      list.append(entry);
    }
    container.append(events.length ? list : node('p', 'note', '暂无相关变化记录'));
  };
  const openHistory = (person, trigger, offset = 0) => {
    const dialog = node('dialog', 'actual-time-dialog person-history-dialog');
    dialog.setAttribute('aria-label', '人员变化历史');
    const head = node('div', 'actual-time-head');
    head.append(node('h2', 'section-title', (person.name || '人员') + ' · 变化历史'), button('关闭', () => dialog.close(), 'button small'));
    const body = node('div', 'actual-time-body');
    dialog.append(head, body); workspace.append(dialog);
    let request = 0;
    dialog.addEventListener('close', () => { request++; dialog.remove(); if (live() && trigger?.isConnected) trigger.focus({ preventScroll: true }); }, { once: true });
    dialog.addEventListener('click', event => {
      const bounds = dialog.getBoundingClientRect();
      if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
    });
    const load = async pageOffset => {
      const ticket = ++request;
      body.replaceChildren(loading('正在读取已有变化记录…'));
      try {
        const data = await api('/api/personnel/' + encodeURIComponent(person.id) + '/history' + (suffix ? suffix + '&' : '?') + 'offset=' + pageOffset);
        if (!live() || !dialog.open || ticket !== request) return;
        if (data.error) throw new Error(data.error);
        body.replaceChildren(node('p', 'note', '仅展示已保存的本人关联变化；系统观察时间不等于来源事件发生时间。'));
        renderChanges(body, data.items || []);
        const pages = node('div', 'section-actions');
        if (pageOffset > 0) pages.append(button('上一页', () => load(Math.max(0, pageOffset - 50)), 'button'));
        if (data.nextOffset != null) pages.append(button('下一页', () => load(data.nextOffset), 'button'));
        body.append(pages);
      } catch (error) { if (live() && dialog.open && ticket === request) body.replaceChildren(errorCard(error.message, () => load(pageOffset))); }
    };
    dialog.showModal(); void load(offset);
  };
  let historyOpened = false;
  const renderDetail = (person, data) => {
      renderHero(data); fillMetrics(data.metrics);
      main.replaceChildren(node('h2', 'section-title', '当前承担的核心专业子单'));
      main.append(node('p', 'note', '来自 ' + (Number.isInteger(data.requirementCount) ? data.requirementCount : '未知数量的') + ' 个核心需求 · 计划时间颜色仅表示到期关系'));
      if (data.notice) main.append(node('p', 'notice', data.notice));
      const rows = (data.items || []).map(item => {
        const row = node('tr'), task = node('td');
        const open = button(item.title || '未命名任务', event => openPersonTask(item, event.currentTarget), 'person-workitem-link');
        task.append(open, node('div', 'cell-note task-number', formatTaskNumber(item.key, item.uniqueIdPrefix)));
        const requirement = node('td');
        requirement.append(item.requirementId ? link(item.requirementTitle || '需求名称未知', requirementsHash(item.versionId, item.requirementId), 'row-link') : node('span', null, '所属需求未知'));
        const dateClass = item.due?.overdue ? 'danger' : item.due?.dueSoon ? 'soon' : 'normal';
        const progress = Number.isInteger(item.risk?.feedback?.progressPercent) ? item.risk.feedback.progressPercent + '%' : !item.semantic || item.sourcePresence !== 'current' ? '未知' : '待反馈';
        const plan = node('td', 'person-date-' + dateClass);
        plan.append(node('span', 'person-plan-day', item.plannedStartAt ? formatRiskDay(item.plannedStartAt).replace(/^\/$/, '未知') : '未配置'), document.createTextNode(' - '), node('span', 'person-plan-day', item.plannedDueAt ? formatRiskDay(item.plannedDueAt).replace(/^\/$/, '未知') : '未配置'));
        row.append(task, requirement, node('td', null, item.versionName || '版本未知'), plan, node('td', null, item.rawStatus || '状态未知'), node('td', null, progress));
        return row;
      });
      main.append(buildTable('当前承担的核心专业子单明细', ['工作单', '所属需求', '版本', '计划时间', '当前状态', '进度'], rows, data.metrics?.inHand === 0 ? '当前没有承担的核心专业子单' : '暂无可确认的任务明细，请先核对映射或来源'));
      if (data.errors?.length) main.append(errorCard('部分版本读取失败或尚未同步成功，指标未知。', () => loadDetail(person)));
      recent.replaceChildren(node('h2', 'section-title', '最近变化'), node('p', 'note', '只记录本人相关的重要变化，不形成评分或排名'));
      if (data.changesError) recent.append(errorCard(data.changesError, () => loadDetail(person)));
      else renderChanges(recent, (data.changes || []).slice(0, 5));
      recent.append(historyLink(person));
      if (current.tab === 'history' && !historyOpened) {
        historyOpened = true;
        history.replaceState(null, '', peopleHash(person.id, current.versionId));
        openHistory(person, recent.querySelector('.person-history-link'), current.offset);
      }
  };
  const loadDetail = async person => {
    activePerson = person;
    const key = 'detail:' + (current.versionId || '') + ':' + person.id;
    const requestCache = state.personnel, saved = requestCache.get(key);
    if (saved) renderDetail(person, saved);
    else { renderHero(person); fillMetrics('loading'); }
    try {
      const data = await api('/api/personnel/' + encodeURIComponent(person.id) + suffix);
      if (!live() || requestCache !== state.personnel || activePerson?.id !== person.id) return;
      requestCache.set(key, data);
      detailError.replaceChildren();
      if (!saved || JSON.stringify(saved) !== JSON.stringify(data)) renderDetail(person, data);
    } catch (error) {
      if (!live() || requestCache !== state.personnel || activePerson?.id !== person.id) return;
      if (saved && error.status !== 403) { reportRefreshError(detailError, '人员详情更新失败：' + error.message, () => loadDetail(person)); return; }
      requestCache.delete(key);
      fillMetrics(null);
      main.replaceChildren(node('h2', 'section-title', '当前承担的核心专业子单'), errorCard('人员详情读取失败：' + error.message, () => loadDetail(person)));
      recent.replaceChildren(node('h2', 'section-title', '最近变化'), node('p', 'note', '人员详情未取得，变化记录未知'));
    }
  };
  const renderDirectory = (data, refreshDetail = true) => {
      railList.replaceChildren();
      const people = data.people || [];
      railTitle.replaceChildren(node('span', null, '人员列表'), node('span', 'pill blue', people.length));
      if (!people.length) {
        activePerson = null; detailError.replaceChildren();
        railList.append(node('p', 'note', '暂无人员')); hero.replaceChildren(node('h1', 'person-title', '人员详情')); fillMetrics(null);
        main.replaceChildren(node('h2', 'section-title', '当前承担的核心专业子单'), node('p', 'note', '暂无人员')); recent.replaceChildren(node('h2', 'section-title', '最近变化'), node('p', 'note', '暂无相关变化记录')); return;
      }
      const selected = people.find(p => p.id === (current.personId || cache.get('selected:' + directoryKey))) || people[0];
      if (cache === state.personnel) cache.set('selected:' + directoryKey, selected.id);
      const groupNames = [...new Set(people.map(p => p.position || '岗位待配置'))];
      groupNames.sort((a, b) => a === '岗位待配置' ? 1 : b === '岗位待配置' ? -1 : a.localeCompare(b, 'zh-CN'));
      for (const name of groupNames) {
        const group = node('div', 'person-function-group'); group.append(node('div', 'person-group-title', name));
        for (const person of people.filter(p => (p.position || '岗位待配置') === name)) {
          const trigger = button('', () => navigate(peopleHash(person.id, current.versionId)), 'person-switch' + (person.id === selected?.id ? ' active' : ''));
          trigger.dataset.personId = person.id;
          trigger.append(node('b', null, person.name || '姓名待确认'), node('span', null, Number.isInteger(person.metrics?.overdue) ? person.metrics.overdue ? person.metrics.overdue + ' 张逾期' : '无逾期' : '逾期数量未知'));
          if (person.id === selected?.id) trigger.setAttribute('aria-current', 'true');
          group.append(trigger);
        }
        railList.append(group);
      }
      if (current.personId !== selected.id) history.replaceState(null, '', peopleHash(selected.id, current.versionId, current.tab));
      if (refreshDetail || activePerson?.id !== selected.id) void loadDetail(selected);
  };
  const loadDirectory = async () => {
    const requestCache = state.personnel, saved = requestCache.get(directoryKey);
    if (saved) renderDirectory(saved);
    else railList.replaceChildren(loading('正在加载人员…'));
    try {
      const data = await api('/api/personnel' + suffix);
      if (!live() || requestCache !== state.personnel) return;
      requestCache.set(directoryKey, data);
      if (!data.people?.length) {
        for (const key of cache.keys()) if (key.startsWith('detail:' + (current.versionId || '') + ':')) cache.delete(key);
      }
      directoryError.replaceChildren();
      if (!saved || JSON.stringify(saved) !== JSON.stringify(data)) renderDirectory(data, !saved);
    } catch (error) { if (live() && requestCache === state.personnel) {
      if (saved && error.status !== 403) { reportRefreshError(directoryError, '人员列表更新失败：' + error.message, loadDirectory); return; }
      requestCache.delete(directoryKey); activePerson = null; hero.replaceChildren();
      railList.replaceChildren(errorCard('人员列表读取失败：' + error.message, loadDirectory)); fillMetrics(null); main.replaceChildren(node('h2', 'section-title', '当前承担的核心专业子单'), node('p', 'note', '人员列表未取得')); recent.replaceChildren(node('h2', 'section-title', '最近变化'), node('p', 'note', '变化记录未知')); } }
  };
  void loadDirectory();
}

function anomaliesFor(force = false) {
  if (force || state.anomalyRoute !== state.routeRevision) { state.anomalies = null; state.anomalyRoute = state.routeRevision; }
  if (!state.anomalies) {
    const request = api('/api/anomalies');
    state.anomalies = request;
    request.catch(() => { if (state.anomalies === request) state.anomalies = null; });
  }
  return state.anomalies;
}

async function updateFollowBadge() {
  const actor = state.actor, revision = state.routeRevision, badge = $('follow-badge');
  if (!['admin','owner'].includes(actor?.role)) { badge.hidden = true; return; }
  const result = await api('/api/notifications/collection?follow=count').catch(() => null);
  if (state.actor !== actor || revision !== state.routeRevision) return;
  const count = result?.count;
  badge.hidden = count === 0;
  badge.textContent = Number.isInteger(count) ? '待跟进 ' + count : '待跟进未加载';
}
if (typeof document !== 'undefined') setInterval(() => { if (!document.hidden && state.actor) void updateFollowBadge(); }, 60000);

function updateAnomalyBadge() {
  const actor = state.actor, request = anomaliesFor();
  request.then(data => {
    if (state.actor !== actor || state.anomalies !== request) return;
    const count = data.metrics?.pending;
    const badge = $('anomaly-badge');
    badge.hidden = !Number.isInteger(count) || count === 0;
    badge.textContent = Number.isInteger(count) ? String(count) : '';
    badge.title = Number.isInteger(count) ? count + ' 项待处理异常' : '异常数量未知';
  }).catch(() => { if (state.actor === actor) $('anomaly-badge').hidden = true; });
}

function openDeletionReview(version, item, action) {
  const restoring = action === 'restore';
  const title = restoring ? '确认恢复跟踪' : '人工确认删除';
  const dialog = node('dialog', 'actual-time-dialog'); dialog.setAttribute('aria-label', title);
  const focus = document.activeElement;
  const close = button('关闭', () => dialog.close(), 'button small');
  const head = node('div', 'actual-time-head'); head.append(node('h2', 'section-title', title), close);
  const form = node('form'), body = node('div', 'actual-time-body'), actions = node('div', 'actual-time-actions section-actions');
  body.append(node('p', 'task-number', formatTaskNumber(item.key, version.uniqueIdPrefix) + ' · ' + item.title));
  body.append(node('p', 'note', restoring ? '确认已核实重新可读的来源工单，清除人工删除复核提示。' : '仅记录人工确认：退出当前统计和异常列表，保留历史与审计。此操作不会删除或修改 TB 工单；若来源再次可读，将恢复可见并提示复核。'));
  const error = node('div', 'error-box'); error.setAttribute('role', 'alert'); error.hidden = true; body.append(error);
  const reason = node('textarea'); reason.required = true; reason.maxLength = 500; reason.setAttribute('aria-label', '确认原因');
  const field = node('label', 'field'); field.append(node('span', null, '确认原因'), reason); body.append(field);
  const check = node('input'); check.type = 'checkbox'; check.required = true;
  const confirmation = node('label', 'field'); confirmation.append(check, node('span', null, restoring ? '我已核实该工单应恢复跟踪' : '我已核实该工单已删除')); body.append(confirmation);
  const cancel = button('取消', () => dialog.close(), 'button');
  const save = button(restoring ? '确认恢复' : '确认已删除', () => {}, 'button button-primary'); save.type = 'submit';
  actions.append(cancel, save); form.append(body, actions); dialog.append(head, form);
  let saving = false;
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => { dialog.remove(); if (focus?.isConnected) focus.focus({ preventScroll: true }); }, { once: true });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (saving || !form.reportValidity()) return;
    saving = true; save.disabled = cancel.disabled = close.disabled = true; error.hidden = true;
    try {
      await api('/api/management/versions/' + version.id + '/items/' + item.id + '/deletion-review', { method: 'POST', body: { action, reason: reason.value.trim(), confirmed: check.checked } });
      state.management.clear(); state.tasks.clear(); dialog.close(); await route();
    } catch (failure) { error.textContent = failure.message; error.hidden = false; error.scrollIntoView({ block: 'nearest' }); }
    finally { saving = false; save.disabled = cancel.disabled = close.disabled = false; }
  });
  document.body.append(dialog); dialog.showModal();
}

function escalationReview(entry) {
  const block = node('details', 'card');
  const title = node('summary', 'section-title', '管理员汇总待核对 · ' + entry.display_name + ' · ' + entry.snapshot.length + ' 张工单');
  block.append(title, node('p', 'note', new Date(entry.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + ' 北京时间 · ' + (entry.status === 'unknown' ? '结果未知' : '发送失败')));
  for (const task of entry.snapshot) block.append(node('p', null, task.number + ' ' + task.title));
  const fields = node('div', 'anomaly-filters');
  const field = (name, control) => {
    const label = node('label');
    label.append(node('span', null, name), control);
    fields.append(label);
    return control;
  };
  const result = field('执行结果', node('select'));
  result.append(new Option('请选择', ''), new Option('平台执行成功', 'sent'), new Option('确认失败', 'failed'));
  const execution = field('执行记录编号', node('input'));
  const reason = field('核对依据', node('input'));
  execution.maxLength = 120;
  reason.maxLength = 300;
  const checked = node('input');
  checked.type = 'checkbox';
  const confirm = node('label');
  confirm.append(checked, ' 已核对原始执行记录，登记结果不会重发');
  const feedback = node('p', 'note');
  feedback.setAttribute('role', 'status');
  const save = button('登记结果', async () => {
    if (!checked.checked || !result.value || !reason.value.trim() || !execution.value.trim()) {
      feedback.textContent = '请填写执行结果、编号和依据，并确认已核对。';
      return;
    }
    save.disabled = true;
    try {
      await api('/api/notifications/escalations', { method: 'POST', body: { id: entry.id, executionId: execution.value.trim(), reason: reason.value.trim(), result: result.value, confirmed: true } });
      state.anomalies = null;
      void route();
    } catch (error) {
      feedback.textContent = error.message;
      save.disabled = false;
    }
  });
  block.append(fields, confirm, save, feedback);
  return block;
}

import {renderCollection} from './collection-ui.js';

async function renderAnomalies(current, view) {
  setTitle('异常与审计', '');
  const revision = state.routeRevision, live = () => state.actor && revision === state.routeRevision;
  const audit = current.tab === 'audit', isAdmin = ['admin', 'owner'].includes(state.actor.role);
  const scope = new URLSearchParams();
  if (current.versionId) scope.set('version', current.versionId);
  if (current.kind) scope.set('kind', current.kind);
  if (current.from) scope.set('from', current.from);
  if (current.to) scope.set('to', current.to);
  const go = changes => {
    const query = new URLSearchParams(scope);
    if (audit) query.set('tab', 'audit');
    for (const [key, value] of Object.entries(changes)) value ? query.set(key, value) : query.delete(key);
    query.delete('offset'); navigate('#/anomalies' + (query.size ? '?' + query : ''));
  };
  const page = node('div', 'anomaly-page');
  const toolbar = node('div', 'anomaly-toolbar'), tabs = node('div', 'action-tabs');
  tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '异常与审计');
  const collection = isAdmin && current.tab === 'collection';
  const options = [['pending', '待处理异常'], ['audit', '审计记录']];
  if (isAdmin) options.push(['collection', '反馈采集']);
  for (const [key, label] of options) {
    const active = key === (collection ? 'collection' : audit ? 'audit' : 'pending');
    const tab = button(label, () => go({ tab: key === 'pending' ? '' : key, kind: '', from: '', to: '' }), 'action-tab' + (active ? ' active' : ''));
    tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(active)); tabs.append(tab);
  }
  const retry = button('刷新', () => { state.anomalies = null; void route(); }, 'button small');
  toolbar.append(tabs, retry); page.append(toolbar); view.replaceChildren(page);
  if (collection) {
    page.classList.add('collection-page');
    return renderCollection({page, api, node, button, link, formatDate, live, escalationReview, version: current.versionId});
  }
  if (isAdmin && !audit) {
    const reviews = await api('/api/notifications/escalations').catch(() => {
      if (live()) page.append(emptyCard('管理员汇总核对记录加载失败，请刷新重试。'));
      return [];
    });
    if (!live()) return;
    for (const entry of reviews) page.append(escalationReview(entry));
  }
  if (audit && !isAdmin) { page.append(emptyCard('审计记录仅系统管理员及所有者可查看。')); return; }
  if (audit && current.offset) scope.set('offset', current.offset);
  const data = audit || scope.size ? await api('/api/anomalies' + (audit ? '/audit' : '') + '?' + scope) : await anomaliesFor(true);
  if (!live()) return;
  state.management.clear();
  updateAnomalyBadge();
  const filters = node('div', 'anomaly-filters');
  const type = node('select'); type.setAttribute('aria-label', '异常类型');
  for (const name of [...new Set(['', ...(data.types || []), current.kind || ''])]) { const option = node('option', null, name || '全部类型'); option.value = name; option.selected = name === (current.kind || ''); type.append(option); }
  type.addEventListener('change', () => go({ kind: type.value }));
  const typeField = node('label'); typeField.append(node('span', null, '异常类型'), type); filters.append(typeField);
  if (audit) {
    for (const [key, label] of [['from', '开始日期'], ['to', '结束日期']]) {
      const input = node('input'); input.type = 'date'; input.value = current[key] || ''; input.setAttribute('aria-label', label);
      input.addEventListener('change', () => go({ [key]: input.value }));
      const field = node('label'); field.append(node('span', null, label), input); filters.append(field);
    }
  }
  page.append(filters);
  if (audit) {
    const card = node('section', 'card'); card.append(node('h2', 'section-title', '处理与变更记录'));
    const rows = (data.items || []).map(event => {
      const row = node('tr'), content = node('td', 'wrap');
      content.append(node('div', null, event.object || '/'));
      if (event.reason) content.append(node('p', 'cell-note', event.reason));
      if (event.changes) { const detail = node('details'); detail.append(node('summary', null, '查看前后值'), node('pre', 'audit-values', JSON.stringify(event.changes, null, 2))); content.append(detail); }
      row.append(node('td', null, formatDate(event.occurredAt)), node('td', 'task-number', event.issueNumber || '/'), node('td', null, event.action), content, node('td', null, event.actor), node('td', null, event.result)); return row;
    });
    card.append(buildTable('处理与变更记录', ['时间', '异常编号', '操作', '内容', '操作人', '当时结果'], rows, '当前筛选范围内暂无审计记录。'));
    const pages = node('div', 'section-actions');
    const jump = offset => { const query = new URLSearchParams(scope); query.set('tab', 'audit'); query.set('offset', offset); navigate('#/anomalies?' + query); };
    if (current.offset) pages.append(button('上一页', () => jump(Math.max(0, current.offset - 50)), 'button small'));
    if (data.nextOffset != null) pages.append(button('下一页', () => jump(data.nextOffset), 'button small'));
    card.append(pages); page.append(card); return;
  }
  const metrics = node('div', 'metrics anomaly-metrics'), count = value => Number.isInteger(value) ? value : '未知';
  metrics.append(metricCard('待处理异常事项', count(data.metrics?.pending), '', ''), metricCard('受影响工单', count(data.metrics?.affected), data.metrics?.affected == null ? '已确认关联 ' + count(data.metrics?.knownAffected) + ' 张，其余待核对' : '', ''), metricCard('待确认人员映射', count(data.metrics?.pendingMappings), '', ''));
  page.append(metrics);
  for (const failure of data.errors || []) page.append(errorCard(failure.message, () => { state.anomalies = null; void route(); }));
  const openTask = async (work, trigger) => {
    trigger.setAttribute('aria-busy', 'true');
    try {
      const version = state.versions.find(v => v.id === work.versionId);
      if (!version) throw new Error('工单所属版本不可用');
      const management = await managementFor(version.id);
      if (live()) openTaskDrawer(version, { items: [] }, management, { ...current, taskId: work.sourceTaskId }, { returnFocus: trigger, onSaved: () => { state.anomalies = null; void route(); } });
    } catch (error) { if (live()) showMessage('工单详情读取失败：' + error.message, 'error'); }
    finally { trigger.removeAttribute('aria-busy'); }
  };
  const workButton = (work, returnTrigger = null) => button(work.number, event => { const dialog = event.currentTarget.closest('dialog'); if (dialog) dialog.close(); void openTask(work, returnTrigger || event.currentTarget); }, 'row-link link-button task-number');
  const detail = (issue, trigger) => {
    const dialog = node('dialog', 'actual-time-dialog anomaly-dialog'); dialog.setAttribute('aria-label', '异常事项详情');
    const head = node('div', 'actual-time-head'); head.append(node('div', null, issue.number + ' · ' + issue.kind), button('关闭', () => dialog.close(), 'button small'));
    const body = node('div', 'actual-time-body');
    body.append(node('h2', 'section-title', issue.object), node('p', 'note', '发现时间：' + formatDate(issue.firstSeenAt)), node('p', null, '当前影响：' + issue.impact), node('p', null, '负责处理方：' + issue.owner), node('p', 'notice', issue.guide));
    if (issue.sourceRecordId) {
      for (const [label, value] of [['反馈记录', issue.feedbackRecord], ['来源反馈记录 ID', issue.sourceRecordId], ['表单工单编号（原始填写）', issue.submittedTaskNumber], ['表单任务名称（原始填写）', issue.submittedTaskTitle], ['反馈提交时间', issue.submittedAt ? formatDate(issue.submittedAt) : null]]) body.append(node('p', 'note', label + '：' + (value || '未提供')));
    }
    if (issue.observedAt) body.append(node('p', 'note', '证据记录时间：' + formatDate(issue.observedAt)));
    if (issue.sourceCode) body.append(node('p', 'note', '来源错误代码：' + issue.sourceCode));
    const works = node('div', 'anomaly-works'); for (const work of issue.works) { const entry = node('div'); entry.append(workButton(work, trigger), node('span', 'cell-note', work.title + ' · ' + work.versionName)); works.append(entry); }
    body.append(node('h3', 'section-title', '受影响工单'), issue.works.length ? works : node('p', 'note', '工单归属待确认'));
    if (issue.configSection) body.append(link('查看对应配置', '#/config?section=' + issue.configSection, 'button small'));
    if (issue.verdict === 'review' && isAdmin) {
      const form = node('form', 'anomaly-review'), reason = node('input'), check = node('input');
      reason.required = true; reason.maxLength = 500; reason.setAttribute('aria-label', '复核依据'); check.type = 'checkbox'; check.required = true;
      const label = node('label', 'field'); label.append(node('span', null, '复核依据'), reason);
      const confirmation = node('label'); confirmation.append(check, node('span', null, '已核对风险原因、影响及所需协助充分'));
      const error = node('p', 'danger'), save = button('确认风险说明', () => {}, 'button small'); save.type = 'submit';
      form.append(label, confirmation, node('p', 'note', '仅复用已有风险说明复核。错误工单、身份或资格不能人工放行。'), error, save);
      form.addEventListener('submit', async event => {
        event.preventDefault(); if (!form.reportValidity() || save.disabled) return;
        save.disabled = true; error.textContent = '';
        try { await api('/api/feedback/approve', { method: 'POST', body: { validationId: issue.validationId, confirmed: check.checked, reason: reason.value.trim() } }); dialog.close(); await route(); }
        catch (failure) { error.textContent = failure.message; }
        finally { save.disabled = false; }
      }); body.append(form);
    }
    dialog.append(head, body); document.body.append(dialog);
    dialog.addEventListener('click', event => { const box = dialog.getBoundingClientRect(); if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) dialog.close(); });
    dialog.addEventListener('close', () => { dialog.remove(); if (trigger.isConnected) trigger.focus({ preventScroll: true }); }, { once: true });
    dialog.addEventListener('click', event => { if (event.target.closest('a')) dialog.close(); }); dialog.showModal();
  };
  for (const [section, title] of [['task', '异常工单明细'], ['feedback', '异常反馈与通知明细']]) {
    const card = node('section', 'card anomaly-section'); card.append(node('h2', 'section-title', title));
    const items = (data.items || []).filter(issue => section === 'task' ? issue.section === 'task' : issue.section !== 'task');
    const rows = items.map(issue => {
      const row = node('tr'), object = node('td', 'wrap'), impact = node('td', 'wrap'), actions = node('td', 'anomaly-actions');
      object.append(node('div', 'anomaly-number', issue.number + ' · ' + issue.kind), button(issue.object, event => issue.works.length === 1 && issue.object === issue.works[0].title ? void openTask(issue.works[0], event.currentTarget) : detail(issue, event.currentTarget), 'row-link link-button'));
      const works = node('div', 'anomaly-works'); for (const work of issue.works.slice(0,3)) works.append(workButton(work)); object.append(works);
      if (issue.works.length > 3) object.append(node('span', 'cell-note', '共 ' + issue.works.length + ' 张，详情查看全部'));
      object.append(node('div', 'cell-note', issue.versionName || '版本待确认'));
      impact.append(node('div', null, issue.impact));
      if (issue.sourceRecordId) {
        object.append(node('div', 'cell-note', '反馈记录：' + (issue.feedbackRecord || '未提供')));
        object.append(node('div', 'cell-note', '表单工单编号（原始填写）：' + (issue.submittedTaskNumber || '未提供')));
        object.append(node('div', 'cell-note', '表单任务名称（原始填写）：' + (issue.submittedTaskTitle || '未提供')));
        impact.append(node('div', 'cell-note', '反馈提交时间：' + (issue.submittedAt ? formatDate(issue.submittedAt) : '未提供')));
      }
      if (section !== 'task') impact.append(node('div', 'cell-note', '校验 / 记录时间：' + formatDate(issue.observedAt || issue.firstSeenAt)));
      actions.append(button('查看详情', event => detail(issue, event.currentTarget), 'row-link link-button'));
      if (issue.works.length === 1) {
        const work = issue.works[0]; actions.append(button('查看工单', event => void openTask(work, event.currentTarget), 'row-link link-button anomaly-view-task'));
        if (isAdmin) {
          const restoring = work.manualDeletion?.state === 'review' && work.sourcePresence === 'current';
          if (restoring || (work.manualDeletion?.state !== 'confirmed' && ['missing_unknown','deleted_confirmed'].includes(work.sourcePresence))) actions.append(button(restoring ? '确认恢复跟踪' : '删除', async () => {
            const version = state.versions.find(v => v.id === work.versionId), management = await managementFor(version.id);
            const fact = management.items.find(item => item.id === work.id); if (live() && fact) openDeletionReview(version, fact, restoring ? 'restore' : 'confirm');
          }, restoring ? 'link-button' : 'link-button anomaly-delete'));
        }
      }
      row.append(object, impact, node('td', null, issue.owner), actions); return row;
    });
    card.append(buildTable(title, ['异常 / 工单', '问题与影响', '负责处理方', '处理入口'], rows, data.errors?.length ? '读取不完整，不能判断为无异常。' : '当前筛选范围内暂无此类异常。')); page.append(card);
  }
}

function placeholderPage(view, title, sub, heading, paragraphs, bullets, actions) {
  setTitle(title, sub);

  const box = node('div', 'placeholder');
  box.append(node('h2', null, heading));
  for (const text of paragraphs) box.append(node('p', null, text));
  if (bullets.length) {
    const list = node('ul');
    for (const text of bullets) list.append(node('li', null, text));
    box.append(list);
  }
  const actionBox = node('div', 'section-actions');
  for (const [label, href, primary] of actions) actionBox.append(link(label, href, 'button ' + (primary ? 'primary' : 'small')));
  box.append(actionBox);
  view.replaceChildren(box);
}

async function renderParticipation(view,current) {
  setTitle('人力参与度看板','正在读取参与度数据…');
  const {renderParticipationPage}=await import('./participation-ui.js');
  const actor=state.actor;
  const cache=state.participationCache;
  await renderParticipationPage(view,{api,navigate,formatTaskNumber,filters:current.filters,cache:cache?.actor===actor?cache:null});
  if(view.participationCache)view.participationCache.actor=actor;
}

async function renderConfig(view, current) {
  setTitle('配置库', '版本范围、三级规则和工作日历');
  const editable = ['admin', 'owner'].includes(state.actor.role);
  const params = new URLSearchParams(current.raw.split('?')[1] ?? '');
  const spaces = {
    version: { title: '版本与规则', sub: '版本范围、三级规则和工作日历', tabs: [['scope', '版本范围'], ['rules', '规则设置'], ['calendar', '工作日历']] },
    status: { title: '状态语义', sub: '按 Teambition 项目和工作流维护原始状态映射', tabs: [['mapping', '状态映射'], ['impact', '影响与恢复']] },
    people: { title: '人员与通知', sub: '人员身份、业务角色、系统权限与通知规则', tabs: [['people', '人员与权限'], ['notice', '通知对象']] }
  };
  let space = params.get('section') === 'status' ? 'status' : params.get('section') === 'people' ? 'people' : 'version';
  let tab = params.get('tab') || spaces[space].tabs[0][0];
  if (!spaces[space].tabs.some(([key]) => key === tab)) tab = spaces[space].tabs[0][0];
  let catalog, currentRules, currentScope, currentKey;
  let management;
  let calendarMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
  const response = await fetch('/management-forms.html');
  if (!response.ok) throw new Error('配置表单读取失败，请重试。');
  const template = new DOMParser().parseFromString(await response.text(), 'text/html');
  const forms = template.querySelector('#management-rules');
  if (!forms) throw new Error('配置表单不完整，请联系管理员。');
  forms.hidden = false;
  forms.className = 'config-forms config-v2-form-host';
  const control = id => forms.querySelector('#' + id);
  forms.querySelector('h2').remove();
  forms.querySelector(':scope > p').remove();
  control('mg-results').hidden = true;
  const versionLabel = forms.querySelector('[for="mg-version"]');
  versionLabel.textContent = '版本';
  const ruleForm = control('mg-rules-form');
  const ruleDetails = ruleForm.closest('details');
  const calendarForm = control('mg-calendar-form');
  const calendarDetails = calendarForm.closest('details');
  const mappingForm = control('mg-mapping-form');
  const mappingDetails = mappingForm.closest('details');
  const layout = node('div', 'config-layout config-v2-shell');
  const rail = node('aside', 'config-v2-rail');
  const main = node('div', 'config-v2-main');
  const header = node('header', 'config-v2-top');
  const heading = node('div');
  const mobile = node('select', 'select config-v2-mobile');
  mobile.setAttribute('aria-label', '配置工作区');
  const tabs = node('nav', 'config-v2-subtabs');
  tabs.setAttribute('aria-label', '工作区页面');
  const content = node('div', 'config-content config-v2-content');
  const pages = {};
  function panel(title, description) {
    const box = node('section', 'config-v2-section');
    const head = node('div', 'config-v2-section-head');
    const text = node('div');
    text.append(node('h2', 'section-title', title));
    if (description) text.append(node('p', 'note', description));
    const body = node('div', 'config-v2-section-body');
    head.append(text); box.append(head, body);
    return { box, head, body };
  }
  function createEditor(title, form) {
    const dialog = node('dialog', 'config-v2-dialog');
    dialog.setAttribute('aria-label', title);
    const head = node('div', 'config-v2-section-head');
    head.append(node('h2', 'section-title', title), button('关闭', () => dialog.close(), 'button small'));
    dialog.append(head, form);
    forms.append(dialog);
    return dialog;
  }
  const ruleEditor = createEditor('编辑配置', ruleForm);
  const calendarEditor = createEditor('日期配置', calendarForm);
  const mappingEditor = createEditor('编辑状态映射', mappingForm);
  mappingEditor.classList.add('status-dialog');
  mappingForm.classList.add('status-mapping-form');
  const editors = [ruleEditor, calendarEditor, mappingEditor];
  ruleDetails.remove();
  const calendarList = control('mg-calendar-list');
  calendarDetails.removeChild(calendarList);
  const calendarNote = calendarDetails.querySelector('p');
  calendarDetails.removeChild(calendarNote); calendarDetails.remove();
  const projectLabel = mappingDetails.querySelector('[for="mg-project"]');
  const workflowLabel = mappingDetails.querySelector('[for="mg-workflow"]');
  const projectSelect = control('mg-project'), workflowSelect = control('mg-workflow');
  mappingDetails.removeChild(projectSelect); mappingDetails.removeChild(workflowSelect);
  mappingDetails.removeChild(projectLabel); mappingDetails.removeChild(workflowLabel); mappingDetails.remove();
  const versionsPanel = panel('版本管理', '');
  versionsPanel.box.classList.add('version-scope-panel');
  pages['version/scope'] = versionsPanel.box;
  const rulesPage = node('div', 'config-rules-workspace');
  const objectPanel = panel('配置层级', '选择作用范围，查看配置或在一个窗口内编辑。');
  const scopeControls = node('div', 'config-rule-controls');
  scopeControls.classList.add('config-rule-object-controls');
  const scopeSelect = control('mg-scope');
  const scopeField = node('div', 'field config-rule-scope-field');
  const scopeLabel = ruleForm.querySelector('[for="mg-scope"]');
  scopeField.append(scopeLabel);
  const scopeButtons = node('div', 'config-rule-scope-buttons');
  const syncScopeButtons = () => scopeButtons.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.scope === scopeSelect.value)));
  for (const option of scopeSelect.options) {
    const button = node('button', null, option.textContent);
    button.type = 'button'; button.dataset.scope = option.value;
    button.onclick = () => { scopeSelect.value = option.value; scopeSelect.dispatchEvent(new Event('change', { bubbles: true })); syncScopeButtons(); };
    scopeButtons.append(button);
  }
  scopeSelect.classList.add('config-rule-native-select');
  scopeSelect.addEventListener('change', syncScopeButtons);
  scopeField.append(scopeButtons, scopeSelect); scopeControls.append(scopeField);
  for (const [label, select] of [[versionLabel, control('mg-version')], [ruleForm.querySelector('[for="mg-requirement"]'), control('mg-requirement')]]) {
    const field = node('div', 'field'); field.append(label, select); scopeControls.append(field);
  }
  syncScopeButtons();
  objectPanel.body.append(scopeControls, control('mg-scope-note'));
  const editRules = button('编辑配置', () => {
    control('mg-scope').dispatchEvent(new Event('change'));
    control('mg-rule-reason').value = '';
    ruleEditor.showModal();
  }, 'button primary');
  editRules.hidden = !editable; objectPanel.head.append(editRules);
  const ruleSummary = node('div', 'config-rule-summary');
  rulesPage.append(objectPanel.box, ruleSummary);
  // Keep confirmed baseline and function-exemption operations accessible in this workspace.
  const extraDetails = [...forms.querySelectorAll(':scope > details')];
  for (const details of extraDetails) { details.classList.add('config-v2-section', 'config-extra'); rulesPage.append(details); }
  pages['version/rules'] = rulesPage;
  const calendarPanel = panel('公司工作日历', '点任意日期设置类型与说明。');
  calendarPanel.box.classList.add('cal-panel');
  calendarPanel.body.classList.add('cal-body');
  const calendarBoard = node('div', 'config-calendar');
  const calendarIntro = node('div', 'cal-intro');
  calendarIntro.append(node('b', null, '工作日是日期单位'), document.createTextNode('，不表示个人工时，也不录入半天。日期调整影响计划周期、到期判断和开发 / 测试历时；正式修改前须展示具体受影响对象，历史复盘保留上线时口径。'));
  const specialPanel = panel('本月特殊日期', '管理员可新增 / 修改。');
  specialPanel.box.classList.add('cal-panel');
  specialPanel.body.append(calendarList);
  const defaultPanel = panel('默认工作周');
  defaultPanel.box.classList.add('cal-panel');
  const defaults = node('div', 'cal-defaults');
  for (const [label, value] of [['默认工作日', '周一 ~ 周五'], ['默认休息日', '周六 / 周日'], ['历史口径', '历史复盘保留上线时口径']]) {
    const item = node('div'); item.append(node('span', null, label), node('b', null, value)); defaults.append(item);
  }
  defaultPanel.body.append(defaults);
  const calendarAside = node('aside', 'cal-aside'); calendarAside.append(specialPanel.box, defaultPanel.box);
  const calendarLayout = node('div', 'cal-layout'); calendarLayout.append(calendarPanel.box, calendarAside);
  const calendarWorkspace = node('div', 'cal-workspace'); calendarWorkspace.append(calendarIntro, calendarLayout);
  calendarPanel.body.append(calendarBoard);
  const editCalendar = button('编辑日期', () => openCalendarDate(), 'button primary');
  editCalendar.hidden = !editable; calendarPanel.head.append(editCalendar);
  pages['version/calendar'] = calendarWorkspace;
  const statusPanel = panel('状态语义映射', '保留 Teambition 原始状态，用统一语义驱动完成判断、历时和风险通知。');
  statusPanel.box.classList.add('status-mapping-panel');
  statusPanel.body.classList.add('status-mapping-body');
  const statusContext = node('div', 'config-rule-controls status-context');
  const projectField = node('div', 'field'), workflowField = node('div', 'field');
  projectField.append(projectLabel, projectSelect); workflowField.append(workflowLabel, workflowSelect);
  statusContext.append(projectField, workflowField);
  const statusSummary = node('div', 'status-summary-content'); statusPanel.body.append(statusContext, statusSummary);
  const editMapping = button('编辑映射', () => { management.discardMapping(); control('mg-mapping-reason').value = ''; mappingEditor.showModal(); }, 'button primary');
  editMapping.hidden = !editable; statusPanel.head.append(editMapping);
  pages['status/mapping'] = statusPanel.box;
  const impactPanel = panel('影响与恢复', '保存映射后仍需重新同步并验证；未恢复前，相关异常继续保留。');
  impactPanel.box.classList.add('status-impact-panel');
  impactPanel.body.classList.add('status-impact-body');
  const recoverySummary = node('div', 'status-current-summary');
  const currentCard = node('section', 'status-current-card');
  currentCard.append(node('div', 'status-eyebrow', '当前状态'), recoverySummary);
  const pendingCard = node('section', 'status-card status-pending-card');
  pendingCard.append(node('h2', null, '待处理问题'), node('div', 'status-pending-content'));
  const verify = control('mg-verify'); verify.classList.add('status-verify-button');
  const auditLink = link('打开异常与审计', '#/anomalies', 'row-link status-audit-link');
  const verifyCard = node('section', 'status-card status-verification-card');
  verifyCard.append(node('h2', null, '验证恢复'), node('div', 'status-verification-note', '保存映射后可验证；全部映射补齐后才可验证成功。'), verify, auditLink);
  const recoveryGrid = node('div', 'status-recovery-grid'); recoveryGrid.append(pendingCard, verifyCard);
  impactPanel.body.append(currentCard, recoveryGrid);
  pages['status/impact'] = impactPanel.box;
  const peoplePanel = panel('人员与权限', '业务角色与系统权限分别维护；权限和身份状态维护仅对所有者开放。');
  peoplePanel.box.classList.add('people-access-panel');
  peoplePanel.body.classList.add('people-access-body');
  const peopleBody = node('div', 'people-list'); peoplePanel.body.append(peopleBody, link('身份与权限维护', '/acceptance', 'button small people-acceptance-link'));
  pages['people/people'] = peoplePanel.box;
  const noticePanel = panel('通知节点与接收规则', '只读展示已确认规则；本页操作不会发送消息。');
  noticePanel.box.classList.add('people-notice-panel');
  noticePanel.body.classList.add('people-notice-body');
  const noticeRows = [['基础流程完成', '核心需求参与者中的测试、运营、策划、PM'], ['细节完整完成', '核心需求参与者中的测试、运营、策划、PM'], ['优化需求完成', '相关策划角色']].map(cells => { const row = node('tr'); for (const cell of cells) row.append(node('td', null, cell)); return row; });
  const noticeTable = buildTable('通知节点与接收规则', ['通知节点', '接收规则'], noticeRows, '');
  noticeTable.classList.add('cfg-table-notices'); noticeTable.querySelector('table')?.classList.add('people-notice-table');
  const noticeConditions = node('div', 'people-notice-conditions');
  for (const [label, value] of [['投递条件', '通知节点已触发、需求关系符合规则、身份映射已确认。'], ['权限边界', '系统权限不增加通知资格；无法投递时，不自动替换接收人。'], ['接收人核对', '在对应需求中查看具体接收人；本页不逐人模拟或推算人数。']]) { const line = node('div'); line.append(node('span', null, label), node('span', null, value)); noticeConditions.append(line); }
  noticePanel.body.append(noticeTable, noticeConditions);
  pages['people/notice'] = noticePanel.box;
  const feedback = control('mg-feedback');
  const refresh = control('mg-refresh'); refresh.textContent = '刷新配置'; refresh.className = 'button small';
  header.append(heading, refresh);
  const brand = node('div', 'config-v2-brand'); brand.append(node('span', 'mark', '配'), node('span', null, '项目配置库'));
  rail.append(brand, link('返回行动中心', '#/action', 'button small'), node('div', 'config-v2-label', '配置工作区'));
  for (const [key, info] of Object.entries(spaces)) {
    const entry = button('', () => selectSpace(key), 'config-v2-nav'); entry.dataset.workspace = key;
    entry.append(node('b', null, info.title), node('small', null, info.sub)); rail.append(entry);
    const option = node('option', null, info.title); option.value = key; mobile.append(option);
  }
  rail.append(node('p', 'config-v2-rail-note', '异常与审计留在主导航；配置库只处理规则和映射。'));
  mobile.addEventListener('change', () => selectSpace(mobile.value));
  content.append(tabs, feedback, forms); forms.append(...Object.values(pages));
  main.append(header, content); layout.append(rail, main); view.append(layout);
  function updateLocation() {
    const query = new URLSearchParams({ section: space, tab });
    history.replaceState(null, '', '#/config?' + query);
  }
  function renderTabs() {
    tabs.replaceChildren();
    for (const [key, title] of spaces[space].tabs) {
      const entry = button(title, () => { tab = key; showPage(); updateLocation(); }, 'config-v2-subtab');
      entry.classList.toggle('active', tab === key); if (tab === key) entry.setAttribute('aria-current', 'page');
      tabs.append(entry);
    }
  }
  function showPage() {
    layout.dataset.workspace = space;
    for (const [key, page] of Object.entries(pages)) page.hidden = key !== space + '/' + tab;
    heading.replaceChildren(node('h1', null, spaces[space].title), node('div', 'note', spaces[space].sub), mobile);
    mobile.value = space;
    for (const entry of rail.querySelectorAll('[data-workspace]')) {
      entry.classList.toggle('active', entry.dataset.workspace === space);
      if (entry.dataset.workspace === space) entry.setAttribute('aria-current', 'page'); else entry.removeAttribute('aria-current');
    }
    renderTabs();
  }
  function selectSpace(key) { space = key; tab = spaces[key].tabs[0][0]; showPage(); updateLocation(); }
  const sourceNames = { system: '系统默认', version: '版本覆盖', requirement: '需求级覆盖' };
  function renderRuleSummary() {
    if (!catalog || !currentRules) return;
    const own = catalog.rules.find(rule => rule.scope === currentScope && rule.scope_key === currentKey)?.values ?? {};
    const missing = currentScope !== 'system' && !currentKey;
    editRules.disabled = missing;
    const objectName = currentScope === 'system' ? '系统默认' : currentScope === 'version' ? control('mg-version').selectedOptions[0]?.textContent : control('mg-requirement').selectedOptions[0]?.textContent;
    objectPanel.head.querySelector('h2').textContent = '当前配置：' + (objectName || '暂无对象');
    ruleSummary.replaceChildren();
    if (missing) { ruleSummary.append(emptyCard('暂无可配置对象。版本启用并读取需求后，可在这里配置。')); return; }
    if (currentScope !== 'system' && !Object.keys(own).length) {
      const inherit = panel(currentScope === 'version' ? '继承系统默认' : '继承上层配置', '当前对象尚未设置特殊配置。未修改的配置项始终继承上层；点击编辑可从当前生效值开始调整。');
      ruleSummary.append(inherit.box); return;
    }
    const progress = panel('进度完成条件', '先确认基础流程，再累计细节，最后核对全部交付内容。');
    for (const [key, title, note] of [['foundation', '基础流程完成条件', '所选职能的工单全部处理完成后，可开始验收测试。'], ['detail', '细节完整完成条件', '基础流程与以下职能的工单全部处理完成后，开发内网才算全部完成。']]) {
      const row = node('div', 'config-rule-stage');
      const main = node('div', 'config-rule-stage-main');
      const source = node('span', 'pill blue config-rule-source', sourceNames[currentRules[key].source]);
      const chips = node('div', 'requirement-tags');
      for (const value of currentRules[key].value) chips.append(node('span', 'pill', value));
      main.append(node('h3', null, title), node('p', 'note', note), chips);
      row.append(main, source); progress.body.append(row);
    }
    const fixed = node('div', 'config-rule-stage config-rule-fixed');
    const fixedMain = node('div', 'config-rule-stage-main');
    const fixedValues = node('div', 'requirement-tags');
    for (const value of ['核心专业子单', '测试总单及缺陷', '验收总单及子任务', '辅助子单及其他后代']) fixedValues.append(node('span', 'pill', value));
    fixedMain.append(node('h3', null, '测试阶段完成条件 · 固定规则'), fixedValues, node('p', 'note', '全部应处理的后代工单满足终态要求后，才可进入上线确认；不代表已经上线。'), node('p', 'note config-rule-footnote', '非交付终态单独标记，不计实际交付。所选职能没有工单时待负责人确认不适用；未知状态或数据缺失不视为完成。'));
    fixed.append(fixedMain); progress.body.append(fixed);
    const follow = panel('进度采集与开发关注', '开发关注阈值只提示复核，不表示超载或绩效。');
    const schedule = node('div', 'config-rule-setting');
    const scheduleHead = node('div', 'config-rule-setting-head');
    scheduleHead.append(node('h3', null, '进度采集时间'), node('span', 'pill blue config-rule-source', sourceNames[currentRules.schedules.source]));
    schedule.append(scheduleHead, node('p', null, currentRules.schedules.value.map(point => '周' + ['','一','二','三','四','五','六','日'][point.day] + ' ' + point.time).join('、')), node('p', 'note', '北京时间，仅在公司工作日执行。调休和特殊工作日也须命中所选星期、时刻；休息日跳过，不补发。'));
    const concurrency = node('div', 'config-rule-setting');
    const concurrencyHead = node('div', 'config-rule-setting-head');
    concurrencyHead.append(node('h3', null, '开发关注阈值'), node('span', 'pill blue config-rule-source', '全部活跃版本'));
    concurrency.append(concurrencyHead, node('p', null, '同一执行者的核心专业子单计划区间重叠达到 ' + currentRules.concurrency.value + ' 张时提示关注。'), node('p', 'note', '只提示复核，不表示超载或绩效。版本与需求不能单独覆盖。'));
    follow.body.append(schedule, concurrency);
    ruleSummary.append(progress.box, follow.box);
  }
  function renderStatusSummary(){
    if(!catalog)return;
    const project=catalog.projects.find(item=>item.id===projectSelect.value)??catalog.projects[0];
    const statuses=(project?.statuses??[]).filter(item=>workflowSelect.value==='__used__'?item.usedCount:!workflowSelect.value||item.workflowId===workflowSelect.value);
    let mapped=0,verified=0;
    const rows=statuses.map(status=>{
      const mapping=catalog.mappings.find(item=>item.source_project_id===project?.id&&item.status_id===status.id);
      if(mapping?.semantic)mapped++; if(mapping?.recovery==='verified')verified++;
      const row=node('tr'); row.className=mapping?.recovery==='verified'?'status-row-verified':mapping?.semantic?'status-row-pending':'status-row-unmapped';
      const source=node('td','status-source-cell',status.name); source.title='状态 ID：'+status.id;
      const workflow=node('td','status-workflow-cell',status.workflowName||'工作流名称未获取'); workflow.title='工作流 ID：'+status.workflowId;
      const semantic=node('td','status-semantic-cell',catalog.semantics[mapping?.semantic]||'未映射');
      const timing=node('td','status-timing-cell');
      const timingValues=mapping?.markers?.map(value=>({development_start:['开发开始','start'],development_end:['开发结束','end'],test_start:['测试开始','start'],test_end:['测试结束','end']})[value]).filter(Boolean)??[];
      if(timingValues.length)for(const [label,type] of timingValues)timing.append(node('span','tag status-timing-'+type,label));else timing.append(node('span','status-no-timing','无计时节点'));
      const recovery=node('td','status-recovery-cell'); recovery.append(node('span','tag '+(mapping?.recovery==='verified'?'green':'amber'),mapping?.recovery==='verified'?'已验证':mapping?.semantic?'待验证恢复':'待映射'));
      row.append(source,workflow,semantic,timing,recovery); return row;
    });
    const summary=node('div','status-summary'); summary.append(node('span','tag',statuses.length+' 个原始状态'),node('span','tag green',mapped+' 个已映射'),node('span','tag amber',(statuses.length-mapped)+' 个待映射'));
    const tableWrap=buildTable('状态语义映射',['原始状态','工作流','统一管理语义','计时节点','映射结果'],rows,'当前筛选没有状态。'); tableWrap.classList.add('status-table-wrap'); tableWrap.querySelector('table')?.classList.add('status-table'); statusSummary.replaceChildren(summary,tableWrap);
    const missing=statuses.filter(status=>{const mapping=catalog.mappings.find(item=>item.source_project_id===project?.id&&item.status_id===status.id);return !mapping?.semantic;});
    const pending=statuses.filter(status=>{const mapping=catalog.mappings.find(item=>item.source_project_id===project?.id&&item.status_id===status.id);return mapping?.semantic&&mapping?.recovery!=='verified';});
    const currentTag=node('span','tag '+(missing.length?'amber':verified===statuses.length&&statuses.length?'green':'amber'),missing.length?missing.length+' 个状态未映射':verified===statuses.length&&statuses.length?'验证通过':'映射已补齐，仍需验证');
    const currentMessage=node('p','status-message',missing.length?'未映射工单继续同步，受影响的完成判断、历时、风险和通知暂停。':verified===statuses.length&&statuses.length?'映射恢复已验证，相关能力可继续使用。':'保存映射后，须经同步、计算或校验确认恢复。');
    const currentHead=node('div','status-current-head');
    currentHead.append(node('h2',null,missing.length?'需要补齐状态映射':verified===statuses.length&&statuses.length?'验证通过':'映射已补齐，仍需验证'),currentTag);
    const facts=node('div','status-facts');
    for(const [label,value] of [['关联异常',missing.length+' 个状态待处理'],['影响范围','当前筛选 · '+statuses.length+' 个原始状态'],['受影响能力',missing.length||pending.length?'完成判断、历时、风险和通知暂停':'已恢复'],['下一步',missing.length?'补齐映射并保存':verified===statuses.length&&statuses.length?'查看异常与审计':'验证恢复结果']]){const fact=node('div');fact.append(node('span','status-fact-label',label),node('b',null,value));facts.append(fact);}
    recoverySummary.replaceChildren(currentHead,currentMessage,facts);
    const pendingContent=pendingCard.querySelector('.status-pending-content'); pendingContent.replaceChildren();
    if(missing.length){const list=node('ul','status-missing-list');for(const status of missing){const li=node('li'),detail=node('div');detail.append(node('b',null,status.name),node('span','status-workflow-note',status.workflowName||'工作流名称未获取'));li.append(detail,node('span','tag amber','待映射'));list.append(li);}pendingContent.append(list,node('p','status-note','未映射工单继续同步，受影响能力暂停。'));} else pendingContent.append(node('div','status-empty',pending.length?'无未映射状态，等待验证恢复。':'映射与验证已完成。'));
    recoverySummary.dataset.verified=String(verified); recoverySummary.dataset.total=String(statuses.length);
    const verifyButton=control('mg-verify'); verifyButton.classList.toggle('status-action-primary',!missing.length); verifyButton.disabled=!editable||Boolean(missing.length); verifyButton.title=missing.length?'全部状态映射后才能验证恢复':'';
  }
  function openCalendarDate(day = control('mg-calendar-day').value) {
    control('mg-calendar-day').value = day || '';
    control('mg-calendar-reason').value = '';
    const entry = catalog?.calendar?.[day];
    control('mg-calendar-working').value = entry ? String(entry.working) : 'inherit';
    const intervals = entry?.intervals ?? [{ start: '09:00', end: '12:00' }, { start: '13:30', end: '18:00' }];
    const container = control('mg-calendar-intervals');
    while (container.children.length < intervals.length) control('mg-calendar-add-interval').click();
    while (container.children.length > intervals.length) container.lastElementChild.remove();
    for (const [index, interval] of intervals.entries()) {
      container.children[index].querySelector('[aria-label="时段开始"]').value = interval.start;
      container.children[index].querySelector('[aria-label="时段结束"]').value = interval.end;
    }
    control('mg-calendar-working').dispatchEvent(new Event('change'));
    calendarEditor.showModal();
  }
  function renderCalendar() {
    if (!catalog) return;
    calendarBoard.replaceChildren();
    const controls = node('div', 'cal-calendar-head');
    const move = offset => {
      const date = new Date(calendarMonth + '-01T00:00:00Z'); date.setUTCMonth(date.getUTCMonth() + offset);
      calendarMonth = date.toISOString().slice(0, 7); renderCalendar();
    };
    const [year, month] = calendarMonth.split('-');
    const monthPrefix = calendarMonth + '-';
    calendarList.replaceChildren();
    const specialRows = Object.entries(catalog.calendar ?? {}).filter(([day, entry]) => day.startsWith(monthPrefix) && entry).sort(([a], [b]) => a.localeCompare(b)).map(([day, entry]) => [day, entry.working ? '补班（工作日）' : '节假日', entry.intervals?.length ? entry.intervals.map(interval => interval.start + '–' + interval.end).join('、') : '无']);
    calendarList.append(buildTable('本月特殊日期', ['日期', '生效类型', '时段'], specialRows.map(row => { const tr = node('tr'); row.forEach(value => tr.append(node('td', null, value))); return tr; }), '本月没有特殊日期。'));
    const title = node('h3'); title.append(document.createTextNode(year + ' 年 ' + Number(month) + ' 月 '), node('span', 'note', '点任意日期设置类型与说明'));
    const actions = node('div', 'cal-month-actions'); actions.append(button('‹ 上月', () => move(-1), 'button small'), button('下月 ›', () => move(1), 'button small'));
    controls.append(title, actions);
    const legend = node('div', 'cal-legend'); legend.setAttribute('aria-label', '日期类型图例');
    for (const [className, label] of [['workday', '工作日'], ['weekend', '周末'], ['holiday', '节假日'], ['shift', '补班']]) {
      const item = node('span'); item.append(node('i', 'cal-swatch ' + className), document.createTextNode(label)); legend.append(item);
    }
    const weekdays = node('div', 'config-calendar-week cal-weekdays');
    for (const day of ['日','一','二','三','四','五','六']) weekdays.append(node('span', null, day));
    const days = node('div', 'config-calendar-days cal-days');
    const start = new Date(calendarMonth + '-01T00:00:00Z');
    for (let i = 0; i < start.getUTCDay(); i++) days.append(node('span'));
    const end = new Date(start); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
    for (let date = 1; date <= end.getUTCDate(); date++) {
      const day = calendarMonth + '-' + String(date).padStart(2, '0');
      const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
      const weekend = weekday === 0 || weekday === 6;
      const entry = catalog.calendar[day], working = entry?.working ?? !weekend;
      const holiday = Boolean(entry && !working);
      const shift = Boolean(entry && working);
      const stateClass = holiday ? ' holiday' : shift ? ' special shift' : weekend ? ' rest weekend' : ' workday';
      const label = holiday ? '节假日' : shift ? '补班' : weekend ? '周末' : '工作日';
      const cell = button('', () => openCalendarDate(day), 'config-calendar-day cal-day' + stateClass);
      cell.setAttribute('aria-label', day + ' ' + label); cell.disabled = !editable;
      cell.append(node('strong', null, date), node('span', 'cal-label', label)); days.append(cell);
    }
    calendarBoard.append(controls, legend, weekdays, days);
  }
  // The running server may still use the previous API while serving updated static files.
  const lifecycleReady=(await api('/api/status').catch(()=>null))?.versionLifecycle===true;
  const lifecycle=lifecycleReady?(await import('./version-lifecycle-ui.js')).setupVersionLifecycle({api,node,button,buildTable,formatDate,host:versionsPanel.body,forms,editable,onChanged:async()=>{state.versions=null;state.management.clear();await management.refresh();populateVersionSelect(await loadVersions(true));},syncOne}):{
    async refresh(){try{const versions=await api('/api/versions');const rows=versions.filter(v=>!v.lifecycle||v.lifecycle==='enrolled').map(v=>{const row=node('tr'),actions=node('td');if(editable)actions.append(button('同步',()=>syncOne(v)));row.append(node('td',null,v.displayName),node('td',null,v.ownerName||'待确认'),node('td',null,formatDate(v.syncStartAt)),statusCell(v),actions);return row;});versionsPanel.body.replaceChildren(buildTable('版本管理',['TB 版本','负责人','同步起点','最近同步','操作'],rows,'暂无活跃版本'),node('p','note','版本管理更新尚未启用，当前可查看版本并同步。'));}catch(e){versionsPanel.body.replaceChildren(errorCard(e.message,showVersions));}},
    openEnrollment(){}
  };
  async function showVersions(){await lifecycle.refresh();}
  async function syncOne(version,providedReason){
    const reason=providedReason||window.prompt('请填写本次同步原因。取消则不执行。');if(!reason?.trim())return;
    feedback.textContent='正在获取 '+version.displayName+' 的当前工单快照…';
    try{const result=await api('/api/versions/'+version.id+'/sync',{method:'POST',body:{reason}});feedback.textContent=result.status==='succeeded'?'同步完成：'+result.importedCount+' 张任务。':'版本已保存，同步失败：'+result.errorCode+'。请在版本列表重试。';clearVersionCaches(version.id);state.versions=null;await showVersions();}
    catch(error){feedback.textContent='同步未完成：'+error.message+'。版本记录已保留，请刷新核对并重试。';}
  }
  // The existing page refresh also refreshes version lifecycle records.
  const enroll=button('选择版本',lifecycle.openEnrollment,'button primary');enroll.hidden=!editable||!lifecycleReady;versionsPanel.head.append(enroll);
  const personEditor = node('dialog', 'config-v2-dialog person-dialog'); personEditor.setAttribute('aria-label', '编辑人员配置'); forms.append(personEditor);
  function openPersonEditor(person, kind) {
    const form = node('form', 'config-person-editor');
    const body = node('div', 'person-dialog-body');
    const field = (title, input) => { input.setAttribute('aria-label', title); const label = node('label', 'field'); label.append(node('span', null, title), input); body.append(label); };
    let role, active, mapping, name, identity, confirmed, position;
    if (!person) {
      name = node('input', 'input'); name.required = true; name.maxLength = 100; field('显示姓名', name);
      identity = node('input', 'input'); identity.required = true; identity.maxLength = 200; identity.autocomplete = 'off'; field('已核实的钉钉 Union ID', identity);
      confirmed = node('input'); confirmed.type = 'checkbox'; confirmed.required = true; field('已核对当前企业及该人员的可信身份', confirmed);
    } else if (kind === 'position') {
      position = node('select', 'select');
      for (const value of ['', ...POSITION_NAMES]) { const option = node('option', null, value || '岗位待配置'); option.value = value; position.append(option); }
      if (person.position && !POSITION_NAMES.includes(person.position)) {
        const legacy = node('option', null, person.position + '（原配置，请重新选择）'); legacy.value = person.position; legacy.disabled = true; position.append(legacy);
      }
      position.value = person.position || ''; field('岗位归属', position);
    } else if (kind === 'role') {
      role = node('select', 'select');
      for (const [value, title] of Object.entries(ROLE_NAMES)) { const option = node('option', null, title); option.value = value; role.append(option); }
      role.value = person.role; field('系统权限', role);
    } else {
      active = node('input'); active.type = 'checkbox'; active.checked = person.active; field('启用人员', active);
      mapping = node('input'); mapping.type = 'checkbox'; mapping.checked = person.mappingEnabled; field('启用身份映射', mapping);
    }
    const reason = node('textarea', 'input');
    if (!person) { reason.required = true; reason.maxLength = 500; field('变更依据与原因', reason); }
    body.append(node('p', 'note person-dialog-note', kind === 'position' ? '从已确认的岗位选项中选择；选择岗位待配置可清空，不从工单推断，不改变系统权限。' : person ? '保存权限或身份变更会撤销该人员旧会话。最后一名有效所有者不能降级或停用。' : '登记后无后台权限，须由所有者明确授权。不按姓名自动匹配身份。'));
    const error = node('p', 'error-box'); error.hidden = true; error.setAttribute('role', 'alert');
    body.append(error); form.append(body);
    const actions = node('div', 'section-actions person-dialog-actions'); const save = button('确认保存', () => {}, 'button primary'); save.type = 'submit';
    actions.append(button('取消', () => personEditor.close(), 'button small'), save); form.append(actions);
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (!form.reportValidity()) return; save.disabled = true;
      try {
        if (!person) await api('/api/identities', { method: 'POST', body: { displayName: name.value, unionId: identity.value, reason: reason.value, confirmed: confirmed.checked } });
        else {
          const changes = kind === 'position' ? { position: position.value.trim() || null } : kind === 'role' ? { role: role.value } : { active: active.checked, mappingEnabled: mapping.checked };
          if (Object.entries(changes).every(([key, value]) => value === person[key])) throw new Error('没有修改配置。');
          await api(kind === 'position' ? '/api/personnel/' + person.id + '/position' : '/api/' + (kind === 'role' ? 'access/' : 'identities/') + person.id, { method: 'PATCH', body: { ...changes, ...(kind === 'position' ? { position: position.value.trim() } : {}) } });
        }
        personEditor.close(); feedback.textContent = kind === 'position' ? '岗位归属已保存。' : person ? '变更已保存，目标人员旧会话已撤销。' : '身份已登记，尚无后台权限。';
        if (kind !== 'position' && person?.id === state.actor.id) { location.reload(); return; }
        await showPeople();
      } catch (failure) { error.hidden = false; error.textContent = failure.message + '；请求中断时请先刷新核对结果，不要重复提交。'; }
      finally { save.disabled = false; }
    });
    personEditor.replaceChildren(node('h2', 'section-title person-dialog-head', person ? person.displayName + (kind === 'position' ? ' · 岗位归属' : kind === 'role' ? ' · 系统权限' : ' · 身份配置') : '登记已核实身份'), form);
    personEditor.showModal();
  }
  const registerPerson = button('登记已核实身份', () => openPersonEditor(null), 'button primary');
  registerPerson.hidden = !editable; peoplePanel.head.append(registerPerson);
  async function showPeople() {
    try {
      if (state.actor.role !== 'owner') { peopleBody.replaceChildren(node('p', null, '当前身份：' + state.actor.displayName + ' · ' + (ROLE_NAMES[state.actor.role] || '权限未知')), node('p', 'note', '完整系统权限清单仅对所有者开放。')); return; }
      const records = await api('/api/access');
      const rows = records.map(person => {
        const row = node('tr'); const actions = node('td', 'config-row-actions');
        actions.classList.add('person-actions');
        const personCell = node('td', 'person-name-cell'); personCell.append(node('b', null, person.displayName), node('div', 'person-cell-note', person.active && person.mappingEnabled && person.confirmed ? '身份映射已确认' : '身份映射待核对'));
        const access = ROLE_NAMES[person.role] || '未知'; const accessClass = person.role === 'owner' || person.role === 'admin' ? person.role : 'neutral';
        const accessCell = node('td'); accessCell.append(node('span', 'person-access ' + accessClass, access));
        const valid = person.active && person.mappingEnabled && person.confirmed; const mapCell = node('td'); mapCell.append(node('span', 'person-map ' + (valid ? 'valid' : 'attention'), valid ? '身份有效' : '停用或未确认'));
        actions.append(button('编辑岗位', () => openPersonEditor(person, 'position'), 'button small'), button('编辑权限', () => openPersonEditor(person, 'role'), 'button small'), button('编辑身份', () => openPersonEditor(person, 'identity'), 'button small'));
        row.append(personCell, node('td', null, person.position || '岗位待配置'), accessCell, mapCell, actions); return row;
      });
      const peopleTable = buildTable('人员与权限', ['人员', '岗位归属', '系统权限', '身份状态', '操作'], rows, '暂无人员。'); peopleTable.classList.add('people-table-wrap'); peopleTable.querySelector('table')?.classList.add('people-table');
      peopleBody.replaceChildren(peopleTable, node('p', 'note people-access-note', '业务角色编辑和需求范围接收人预览尚未接入。系统权限不自动推定业务角色。'));
    } catch (error) { peopleBody.replaceChildren(errorCard(error.message, showPeople)); }
  }
  management = await setupManagement(state.actor, (path, method = 'GET', value) => api(path, { method, body: value }), layout, {
    onChange(value) { catalog = value.data; currentRules = value.rules; currentScope = value.scope; currentKey = value.key; renderRuleSummary(); renderStatusSummary(); renderCalendar(); },
    onSaved() { for (const editor of editors) editor.close(); }
  });
  for (const select of [projectSelect, workflowSelect]) select.addEventListener('change', renderStatusSummary);
  refresh.addEventListener('click', () => { void showVersions(); void showPeople(); });
  for (const input of [control('mg-scope'), control('mg-version'), control('mg-requirement')]) input.addEventListener('change', renderRuleSummary);
  // Status summaries use saved catalog values, never the unsaved editor draft.
  const updateStatus = () => renderStatusSummary();
  mappingEditor.addEventListener('close', () => { management.discardMapping(); updateStatus(); });
  control('mg-review').addEventListener('close', () => { renderRuleSummary(); renderStatusSummary(); });
  await Promise.all([showVersions(), showPeople()]); renderStatusSummary(); showPage();
}


async function renderHistory(view, current) {
  setTitle('历史查询', '');
  return renderHistoryPage(view, current, {api,navigate,renderTimeline:renderWorkTimeline});
}

function showLogin(message) {
  state.taskDrawer?.remove();
  state.taskDrawer = null;
  state.versionTaskContext = null;
  state.actor = null;
  state.participationCache=null;
  state.personnel = new Map();
  state.anomalies = null;
  $('boot').hidden = true;
  $('app').hidden = true;
  $('login-view').hidden = false;
  $('login-message').textContent = message;
  const code = new URL(location.href).searchParams.get('login');
  if (!message && code === '403') $('login-message').textContent = '当前钉钉身份未获授权，或企业身份验证未通过。';
  else if (!message && code) $('login-message').textContent = '登录失败，请重新发起或联系管理员。';
}

async function boot() {
  try {
    const health = await api('/healthz');
    if (!health.loginEnabled) {
      showLogin('服务可用，登录尚未启用。请先核对首位所有者、访问名单和钉钉回调配置。');
      $('login-link').hidden = true;
      return;
    }
    try {
      state.actor = await api('/api/me');
    } catch (error) {
      if (error.status === 401) {
        showLogin('');
        return;
      }
      throw error;
    }
    const capabilities=await api('/api/status').catch(() => null);
    state.actualTimeReady = capabilities?.actualTimeBatch === true;
    state.currentFactsSync = capabilities?.currentFactsSync === true;
    if (!state.actor) return;
    $('boot').hidden = true;
    $('login-view').hidden = true;
    $('app').hidden = false;
    $('side-user').textContent = state.actor.displayName + ' · ' + (ROLE_NAMES[state.actor.role] ?? '权限未知');
    $('role-chip').textContent = ROLE_NAMES[state.actor.role] ?? '权限未知';
    const canSync = ['admin', 'owner'].includes(state.actor.role);
    $('source-sync-controls').hidden = !canSync;
    $('tb-sync').hidden = !canSync;
    $('feedback-sync').hidden = !canSync;
    if(capabilities?.syncProgress===true){const {setupTbSyncProgress}=await import('./tb-sync-ui.js');state.syncProgress=setupTbSyncProgress({api,node,button,host:$('message'),control:$('tb-sync'),versionSelect:$('version-select'),editable:canSync,showMessage,onDataChanged:async({automatic=false}={})=>{state.management.clear();state.tasks.clear();state.versions=null;state.personnel.clear();if(!automatic||(!state.taskDrawer&&['action','versions','versionDetail','requirements'].includes(parseHash(location.hash).name)))await route();}});void state.syncProgress.refresh();}
    if (canSync) {
      $('tb-sync').addEventListener('click', syncLatestTb);
      $('feedback-sync').addEventListener('click', syncLatestFeedback);
    }
    $('logout').addEventListener('click', async () => {
      try {
        await api('/auth/logout', { method: 'POST', body: {} });
      } catch (error) {
        if (error.status !== 401) showMessage('退出登录未完成：' + error.message, 'error');
        return;
      }
      location.href = '/';
    });
    $('version-select').addEventListener('change', event => {
      const current = parseHash(location.hash);
      if (current.name === 'action') navigate(actionHash(event.target.value, selectedFunctions(current.raw), current.tab));
      else if (current.name === 'requirements') navigate(requirementsHash(event.target.value));
      else if (current.name === 'people') navigate(peopleHash(current.personId, event.target.value, current.tab));
      else if (current.name === 'anomalies') { const query = new URLSearchParams(location.hash.split('?')[1] || ''); query.delete('offset'); if (event.target.value) query.set('version', event.target.value); else query.delete('version'); navigate('#/anomalies' + (query.size ? '?' + query : '')); }
      else if (event.target.value) navigate(versionHash(event.target.value));
      else navigate('#/versions');
    });
    window.addEventListener('hashchange', route);
    try {
      const versions = await loadVersions();
      populateVersionSelect(versions);
    } catch (error) {
      showMessage('版本列表读取失败：' + error.message, 'error');
    }
    await route();
  } catch (error) {
    $('boot').textContent = '服务暂不可用，请联系管理员检查数据库及配置。';
    $('boot').className = 'boot error-box';
  }
}

const feedbackUi=setupProgressFeedback({api,node,button,link,buildTable,formatDate:formatRiskDateTime,navigate,requirementsHash,
  openTask:async(item,trigger)=>{try{const version=(await loadVersions()).find(v=>v.id===item.versionId);if(!version)throw new Error('任务所属活跃版本不可用');const management=await managementFor(version.id);openTaskDrawer(version,{items:[]},management,{...parseHash(location.hash),taskId:item.sourceTaskId},{returnFocus:trigger});}catch(error){showMessage('任务详情读取失败：'+error.message,'error');}}
});
if (typeof document !== 'undefined') boot();
