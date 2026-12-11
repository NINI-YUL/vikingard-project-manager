import test from 'node:test';
import assert from 'node:assert/strict';
import {feedbackRow,submissionView,readProgressFeedback} from '../app/progress-feedback.mjs';
import {feedbackTaskIssues} from '../app/feedback-state.mjs';
const version={id:'version',display_name:'版本',unique_id_prefix:'TB'};
const fact={id:'work',kind:'professional',sourceTaskId:'source',title:'工单',key:'1',executorName:'执行者',functionName:'客户端',semantic:'developing',plannedStartAt:'2026-11-01',plannedDueAt:'2026-12-01',planWorkingDays:20,risk:{level:'unknown',reason:'尚无有效反馈'}};
const build=extra=>feedbackRow({fact,version,root:{id:'root',title:'需求'},...extra});
test('one primary category with config before review before feedback, all secondary reasons retained',()=>{
 assert.equal(build({}).primaryUnknownCategory,'need_feedback');
 const latest={id:'new',adopted:false,reasons:['提交人不是执行者']};
 assert.equal(build({latest}).primaryUnknownCategory,'review_submission');
 const mixed=build({latest,issues:[{code:'mapping',message:'映射'}]});
 assert.equal(mixed.primaryUnknownCategory,'config_or_data');assert.equal(mixed.collectionStatus,'暂无法采集');assert.equal(mixed.actualExecutorName,'执行者');assert.ok(mixed.additionalUnknownReasons.some(r=>r.includes('提交人')));assert.ok(mixed.additionalUnknownReasons.some(r=>r.includes('暂无')));
});
test('valid determination is preserved apart from the latest rejected submission; risk never reclassified',()=>{
 const valid={id:'valid',adopted:true,progressPercent:60};
 const latest={id:'bad',adopted:false,reasons:['提交人不一致']};
 const result=build({fact:{...fact,risk:{level:'normal'}},valid,latest});
 assert.equal(result.latestValidFeedback,valid);assert.equal(result.latestSubmission,latest);assert.equal(result.riskLevel,'正常');assert.equal(result.primaryUnknownCategory,null);assert.equal(result.feedbackHandlingStatus,'有新提交待核对');
 const missingPlan=build({fact:{...fact,plannedStartAt:null,planWorkingDays:null},valid});assert.equal(missingPlan.primaryUnknownCategory,'config_or_data');assert.equal(missingPlan.latestValidFeedback.progressPercent,60);
 assert.equal(build({}).latestValidFeedback,null);
 const missingBoth=build({fact:{...fact,plannedStartAt:null}});assert.equal(missingBoth.primaryUnknownCategory,'config_or_data');assert.ok(missingBoth.additionalUnknownReasons.some(r=>r.includes('暂无')));
});
test('terminal and non-core children remain visible but never become collection targets',()=>{
 assert.equal(build({fact:{...fact,semantic:'delivered',risk:{level:'normal'}}}).collectionStatus,'无需采集');
 const auxiliary=build({fact:{...fact,kind:'auxiliary',risk:null}});assert.equal(auxiliary.collectionStatus,'无需采集');assert.equal(auxiliary.riskApplicable,false);assert.equal(auxiliary.primaryUnknownCategory,null);
 assert.equal(build({}).collectionStatus,'需要采集');
});
test('submission projection keeps original content and unknowns without identifiers or guessed people',()=>{
 const row={revision_id:'r',fields:{'反馈记录':'F-1','当前进度百分比':'bad','当前情况':{name:'进度正常'},'所需协助':'联调','提交人':{unionId:'PRIVATE'}},raw_source:{unionId:'PRIVATE'},created_time:null,created_by_union_id:'PRIVATE',verdict:'reject',reasons:['格式错误']};
 const result=submissionView(row);assert.equal(result.progressPercent,null);assert.equal(result.submittedAt,null);assert.equal(result.submitterName,'待确认');assert.equal(result.adopted,false);assert.equal(result.feedbackRecord,'F-1');assert.doesNotMatch(JSON.stringify(result),/PRIVATE|unionId|raw_source/);
 const previouslyAccepted=submissionView({...row,history_id:'h',progress_percent:null,accepted_progress_percent:70});assert.equal(previouslyAccepted.progressPercent,70);assert.equal(previouslyAccepted.wasAdopted,true);assert.equal(previouslyAccepted.adopted,false);
});
test('permission boundary rejects before querying and validates object IDs',async()=>{
 await assert.rejects(readProgressFeedback({},null,{versionId:'bad'}),{status:401});
 await assert.rejects(readProgressFeedback({},{role:'viewer'},{versionId:'bad'}),{status:400});
});
