import {calendarHours,durationDays} from './management-engine.mjs';

export function invalidSpan(round,row,now) {
  if(!round?.start || round.hours==null || round.conflicts?.length || !round.key)
    return '该轮次缺少有效计时依据，请先核对实际时间';
  const start=+new Date(row.starts_at),end=+new Date(row.ends_at);
  if(!(end>start) || end>+now) return '结束时间须晚于开始时间且不能晚于当前时间';
  if(start<+new Date(round.start)|| (round.end && end>+new Date(round.end)))
    return '补录时间超出本轮有效范围';
  if(round.excludedIntervals?.some(i=>start<+new Date(i.end)&&end>+new Date(i.start)))
    return '补录与暂停或非计时状态重叠，请分段填写';
  return null;
}

// Re-evaluate confirmed ranges against the calendar chosen by the live or archived view.
export function supplementHours(round,rows,calendar,now) {
  let last=-Infinity,ms=0;
  const spans=rows.filter(r=>!r.revoked_at && r.round_key===round.key && !invalidSpan(round,r,now))
    .sort((a,b)=>new Date(a.starts_at)-new Date(b.starts_at));
  for(const span of spans){
    const start=Math.max(last,+new Date(span.starts_at)),end=+new Date(span.ends_at);
    if(end<=start)continue;
    ms+=end-start-Math.round(calendarHours(new Date(start),new Date(end),calendar)*3600000);
    last=end;
  }
  return ms/3600000;
}

export function includeSupplements(rounds,stage,{supplements=[],calendar={},now=new Date()}){
  const rows=supplements.filter(s=>s.stage===stage);
  if(!rows.length)return;
  for(const round of rounds){
    const hours=supplementHours(round,rows,calendar,now);
    if(!hours)continue;
    round.supplementHours=hours;
    round.hours+=hours;
    round.workingDays=durationDays(round.hours);
  }
}
