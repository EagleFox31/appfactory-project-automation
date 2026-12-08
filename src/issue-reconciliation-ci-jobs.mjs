// Optional, additive policy for workflows that contain independent suites.
const validName=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=200;
export function validateRequiredCiJobs(required){
  if(required===undefined)return true;
  return Array.isArray(required)&&required.length>0&&required.length<=20&&
    required.every(x=>x&&validName(x.name)&&Array.isArray(x.steps)&&x.steps.length>0&&x.steps.length<=50&&
      x.steps.every(validName)&&new Set(x.steps).size===x.steps.length)&&new Set(required.map(x=>x.name)).size===required.length;
}
export async function verifyRequiredCiJobs({client,repository,run,required}){
  if(required===undefined)return true;
  if(!validateRequiredCiJobs(required)||!Number.isSafeInteger(run?.run_attempt)||run.run_attempt<1||
     typeof client.getWorkflowAttemptJobs!=='function')return false;
  const payload=await client.getWorkflowAttemptJobs(repository,run.id,run.run_attempt);
  const rows=payload?.jobs;
  if(!Array.isArray(rows)||!Number.isSafeInteger(payload.total_count)||payload.total_count!==rows.length||
     rows.length>=100||rows.some(j=>!Number.isSafeInteger(j?.id)||j.id<1||j.run_id!==run.id||
     j.run_attempt!==run.run_attempt)||new Set(rows.map(j=>j.id)).size!==rows.length)return false;
  return required.every(spec=>{
    const found=rows.filter(j=>j.name===spec.name);
    if(found.length!==1)return false;
    const j=found[0];
    if(j.status!=='completed'||j.conclusion!=='success'||!Array.isArray(j.steps))return false;
    return spec.steps.every(name=>{
      const steps=j.steps.filter(s=>s?.name===name);
      return steps.length===1&&steps[0].status==='completed'&&steps[0].conclusion==='success';
    });
  });
}
