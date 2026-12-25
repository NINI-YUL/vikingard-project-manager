import test from 'node:test';
import assert from 'node:assert/strict';
import {correctTiming} from '../app/actual-time-engine.mjs';
import {timing} from '../app/management-engine.mjs';
import {invalidSpan} from '../app/work-supplements.mjs';

const at=s=>'2026-12-'+s+':00+08:00';
const now=new Date(at('22T12:00'));
const span=(a,b)=>({stage:'development',round_key:'start',starts_at:at(a),ends_at:at(b)});
const events=[{id:'start',at:at('19T08:00'),statusId:'open'},{id:'end',at:at('20T17:00'),statusId:'done'}];
const map={open:{semantic:'developing',markers:['development_start']},done:{semantic:'delivered',markers:['development_end']}};
function calculate(supplements,calendar={}){
  const source=timing(events,map,{now,calendar,syncStartAt:at('01T00:00')});
  return correctTiming(source,[],{now,calendar,supplements}).timing.development;
}
test('weekend, overnight union, calendar change and frozen calendar',()=>{
  const one=span('19T09:00','19T10:00');
  assert.equal(calculate([one]).workingDays,0.2);
  const rows=[one,span('19T09:30','19T10:30'),span('19T23:30','20T00:30')];
  const frozen=structuredClone({rows,calendar:{}});
  assert.equal(calculate(rows).hours,2.5);
  assert.equal(calculate(rows,{'2026-12-19':true}).hours,8.5);
  rows[0].revoked_at=now;
  assert.equal(calculate(rows).hours,2);
  assert.equal(calculate(frozen.rows,frozen.calendar).hours,2.5);
});
test('pause, lost evidence, wrong stage and wrong round never add hours',()=>{
  const row=span('19T19:00','19T20:00');
  const round=calculate([]).rounds[0];
  assert.match(invalidSpan({...round,excludedIntervals:[{start:at('19T19:30'),end:at('19T20:00')}]},row,now),/暂停/);
  assert.ok(invalidSpan({...round,hours:null},row,now));
  assert.equal(calculate([{...row,stage:'test'},{...row,round_key:'other'}]).hours,0);
});
