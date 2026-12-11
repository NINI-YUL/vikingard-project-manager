import test from 'node:test';
import assert from 'node:assert/strict';
import {feedbackRisk,summarizeRisk} from '../app/risk-engine.mjs';
import {feedbackRow} from '../app/progress-feedback.mjs';
import {actionRiskSummary} from '../app/public/shell.js';
const item={kind:'professional',sourcePresence:'current',semantic:'not_started',plannedStartAt:'2026-12-15',plannedDueAt:'2026-12-18'};
const now=new Date('2026-12-11T12:00:00+08:00');
const valid={state:'valid',submitted_at:'2026-12-10T18:00:00+08:00',progress_percent:0,situation:'进度正常',note:''};

test('future not-started work is pending, including empty persisted current feedback',()=>{
  for(const feedback of [null,{state:'unknown',submitted_at:null,has_submission:false}]){
    const risk=feedbackRisk(item,feedback,{},now);
    assert.equal(risk.level,'pending');
    assert.match(risk.reason,/尚未到计划开始时间/);
  }
});

test('start eligibility switches at Beijing calendar date boundary',()=>{
  assert.equal(feedbackRisk(item,null,{},new Date('2026-12-14T15:59:59.999Z')).level,'pending');
  assert.equal(feedbackRisk(item,null,{},new Date('2026-12-14T16:00:00Z')).level,'unknown');
  assert.equal(feedbackRisk({...item,plannedStartAt:'2026-12-11T01:00:00Z'},null,{},now).level,'unknown');
});

test('early execution, invalid dates, unverified data and submissions remain visible',()=>{
  for(const semantic of ['developing','testing','paused',null])assert.equal(feedbackRisk({...item,semantic},null,{},now).level,'unknown');
  for(const change of [{plannedStartAt:null},{plannedDueAt:null},{plannedDueAt:'2026-12-14'},{plannedStartAt:'bad'},{sourcePresence:'missing_unknown'},{feedbackEligible:false},{feedbackDeferralAllowed:false}]){
    assert.equal(feedbackRisk({...item,...change},null,{},now).level,'unknown');
  }
  assert.equal(feedbackRisk(item,null,Object.fromEntries(['15','16','17','18'].map(d=>['2026-12-'+d,false])),now).level,'unknown');
  for(const feedback of [{state:'review'},{state:'unknown',has_submission:true},{...valid,submitted_at:'2099-01-01'}])assert.equal(feedbackRisk(item,feedback,{},now).level,'unknown');
  assert.equal(feedbackRisk(item,{...valid,situation:'存在风险'}, {}, now).level,'high');
  assert.equal(feedbackRisk(item,{...valid,progress_percent:20}, {}, now).level,'normal');
});

test('pending is separate from normal and unknown in aggregates, collection filters and detail rows',()=>{
  const risk=feedbackRisk(item,null,{},now),fact={...item,id:'work',sourceTaskId:'source',parentSourceTaskId:'root',risk,version:{id:'version'}};
  assert.deepEqual(summarizeRisk([fact]),{level:'pending',high:0,watch:0,normal:0,unknown:0,pending:1,total:1});
  assert.equal(actionRiskSummary([fact]).unknown,0);
  assert.equal(actionRiskSummary([fact]).groups[0].level,'pending');
  const row=feedbackRow({fact,version:{id:'version'}});
  assert.equal(row.collectionStatus,'待开始');
  assert.equal(row.feedbackHandlingStatus,'尚未到采集时间');
  assert.equal(row.riskLevel,'待开始');
  assert.equal(row.primaryUnknownCategory,null);
  assert.equal([row].filter(i=>i.collectionStatus==='需要采集').length,0);
  const config=feedbackRow({fact,version:{id:'version'},issues:[{code:'mapping'}]});
  assert.equal(config.collectionStatus,'暂无法采集');
  assert.equal(config.riskLevel,'未知');
  assert.equal(config.primaryUnknownCategory,'config_or_data');
});
