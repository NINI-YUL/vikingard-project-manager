import test from 'node:test';
import assert from 'node:assert/strict';
import {nextCollectionAt,effectiveRules} from '../app/management-engine.mjs';
import {formatNextCollection} from '../app/public/progress-feedback-ui.js';
const now='2026-12-11T04:00:00Z';
const schedules=[{day:4,time:'10:00'},{day:2,time:'15:00'},{day:2,time:'10:00'}];
test('next collection uses the earliest future configured time in Beijing, including exact boundaries',()=>{
  assert.equal(nextCollectionAt(now,schedules),'2026-12-15T02:00:00.000Z');
  assert.equal(nextCollectionAt('2026-12-15T01:59:59.999Z',schedules),'2026-12-15T02:00:00.000Z');
  assert.equal(nextCollectionAt('2026-12-15T02:00:00Z',schedules),'2026-12-15T07:00:00.000Z');
  assert.equal(nextCollectionAt('2026-12-15T07:00:00Z',schedules),'2026-12-17T02:00:00.000Z');
});
test('holidays skip rather than shift or catch up; special workdays must match configured weekdays',()=>{
  assert.equal(nextCollectionAt(now,schedules,{'2026-12-15':false}),'2026-12-17T02:00:00.000Z');
  assert.equal(nextCollectionAt(now,[{day:2,time:'10:00'}],{'2026-12-15':false,'2026-12-22':false}),'2026-12-29T02:00:00.000Z');
  assert.equal(nextCollectionAt(now,[{day:6,time:'10:00'}]),null);
  assert.equal(nextCollectionAt(now,[{day:6,time:'10:00'}],{'2026-12-12':true}),'2026-12-12T02:00:00.000Z');
  assert.equal(nextCollectionAt(now,[{day:2,time:'10:00'}],{'2026-12-12':true}),'2026-12-15T02:00:00.000Z');
});
test('rule inheritance, year change, unknowns and formatting preserve confirmed semantics',()=>{
  const system={scope:'system',values:{schedules:[{day:2,time:'10:00'}]}},version={scope:'version',values:{schedules:[{day:4,time:'16:00'}]}},requirement={scope:'requirement',values:{schedules:[{day:5,time:'09:00'}]}};
  for(const [layers,expected] of [[[system],'2026-12-15T02:00:00.000Z'],[[system,version],'2026-12-17T08:00:00.000Z'],[[system,version,requirement],'2026-12-18T01:00:00.000Z']])assert.equal(nextCollectionAt(now,effectiveRules(layers).schedules.value),expected);
  assert.equal(nextCollectionAt('2026-12-31T08:00:00Z',[{day:1,time:'10:00'}]),'2027-01-04T02:00:00.000Z');
  for(const value of [null,[],[{day:2,time:'25:00'}],[{day:8,time:'10:00'}]])assert.equal(nextCollectionAt(now,value),null);
  assert.equal(nextCollectionAt(null,schedules),null);assert.equal(nextCollectionAt('bad',schedules),null);
  assert.equal(formatNextCollection('2026-12-15T02:00:00Z'),'2026-12-15 10:00（二）');
  assert.equal(formatNextCollection('2027-01-04T02:00:00Z'),'2027-01-04 10:00（一）');
  assert.equal(formatNextCollection(null),'暂无法确定');assert.equal(formatNextCollection('bad'),'暂无法确定');
});
