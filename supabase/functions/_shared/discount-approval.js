/* Extra-discount approvals. Role comes from the server profile, never from the request body.
 * Pending and rejected requests do not change the customer total. */
(function(root,factory){
  const api=factory();
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  root.EsDiscountApproval=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function n(v){const x=Number(v);return Number.isFinite(x)?x:0}
function r2(v){return Math.round(n(v)*100)/100}
function hash(text){
  let h=2166136261;
  const s=String(text);
  for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}
  return (h>>>0).toString(16);
}
function revisionOf(job,beforeTotal){
  const areas=(job.areas||[]).map(a=>({
    id:a.id||'',sqft:n(a.sqft),style:a.style||'',coats:n(a.coats),flake:a.flake||'',
    rate:a.rate==null?'':a.rate,moisture:!!a.moisture,level:!!a.level,grip:!!a.grip
  }));
  const items=(job.catalogItems||[]).map(it=>({
    id:it.id||'',qty:n(it.qty),seatType:it.seatType||'',sizeBand:it.sizeBand||'',
    style:it.style||'',condition:it.condition||'',customStarting:it.customStarting==null?'':it.customStarting
  }));
  const payload={
    areas,items,condition:job.condition||'',patchKits:n(job.patchKits),tax:n(job.tax),
    addOn:!!job.addOnIncluded,addOnTier:job.addOnTier||'',miles:n(job.miles),minutes:n(job.minutes),
    tier:job.priceOption||'regular',method:job.method||'rates',beforeCents:Math.round(n(beforeTotal)*100)
  };
  /* Extra projects are part of the approved total. A single-project job keeps the previous revision text. */
  if(Array.isArray(job.sections)&&job.sections.length){
    payload.sections=job.sections.map(s=>({
      type:(s&&s.projectType)||'',address:(s&&s.address)||'',
      package:(s&&s.garagePackage)||'',style:(s&&s.garageStyle)||'',condition:(s&&s.garageCondition)||'',
      areas:((s&&s.areas)||[]).map(a=>({id:a.id||'',sqft:n(a.sqft),style:a.style||''})),
      items:((s&&s.catalogItems)||[]).map(it=>({id:it.id||'',qty:n(it.qty),customStarting:it.customStarting==null?'':it.customStarting}))
    }));
  }
  return hash(JSON.stringify(payload));
}
function fail(status,code,error){return {ok:false,status,code,error}}
function failRow(status,code,error,row){
  const out=fail(status,code,error);
  if(row){
    out.id=row.id;out.tier=row.tier;out.amount=row.amount;
    out.beforeTotal=row.beforeTotal;out.afterTotal=row.afterTotal;
    out.request=publicView(row);
  }
  return out;
}
function mapRpcError(error){
  const msg=(error&&error.message)||'Request failed';
  const code=(error&&error.code)||'';
  if(code==='42501')return {ok:false,status:403,code:'forbidden',error:msg};
  if(code==='22023')return {ok:false,status:400,code:'invalid_reduction',error:msg};
  if(code==='P0002')return {ok:false,status:404,code:'not_found',error:msg};
  /* 40001 is kept only so an older deployment still maps if PostgREST returns it
     once. New discount RPCs must not raise 40001: PostgREST retries that SQLSTATE. */
  if(code==='40001'||code==='P0001'||code==='PT409'){
    let name='conflict';
    if(/different estimate/i.test(msg))name='cross_estimate';
    else if(/already applied/i.test(msg))name='replay';
    else if(/changed after approval|approval is stale/i.test(msg))name='stale_approval';
    else if(/amount cannot/i.test(msg))name='tamper';
    else if(/pending/i.test(msg))name='pending';
    else if(/rejected/i.test(msg))name='rejected';
    return {ok:false,status:409,code:name,error:msg};
  }
  if(/pending request does not reduce/i.test(msg))return {ok:false,status:409,code:'pending',error:msg};
  if(/rejected request does not reduce/i.test(msg))return {ok:false,status:409,code:'rejected',error:msg};
  if(/already applied/i.test(msg))return {ok:false,status:409,code:'replay',error:msg};
  if(/approval is stale|changed after approval/i.test(msg))return {ok:false,status:409,code:'stale_approval',error:msg};
  if(/different estimate/i.test(msg))return {ok:false,status:409,code:'cross_estimate',error:msg};
  if(/no longer pending/i.test(msg))return {ok:false,status:409,code:'conflict',error:msg};
  if(/amount cannot/i.test(msg))return {ok:false,status:409,code:'tamper',error:msg};
  return {ok:false,status:400,code:'bad_request',error:msg};
}
function publicView(row){
  if(!row)return null;
  return {
    id:row.id,estimateId:row.estimateId,revision:row.revision,tier:row.tier,
    beforeTotal:row.beforeTotal,afterTotal:row.afterTotal,amount:row.amount,
    percent:row.percent,reason:row.reason,requesterId:row.requesterId,requestedAt:row.requestedAt,
    status:row.status,decidedAt:row.decidedAt,appliedAt:row.appliedAt,lowMarginException:!!row.lowMarginException
  };
}
function createStore(opts){
  const rows=[];
  let seq=1;
  const nextId=opts&&opts.idFactory?opts.idFactory:function(){seq+=1;return 'local-'+seq};
  function find(id){return rows.find(r=>r.id===id)||null}
  function request(actor,input){
    input=input||{};
    if(!actor||(actor.role!=='employee'&&actor.role!=='owner')||!actor.id)return fail(403,'forbidden','Active staff profile is required');
    if(input.role||input.actorRole)return fail(400,'bad_request','Role is taken from the signed-in profile, not the request');
    const estimateId=String(input.estimateId||'');
    const revision=String(input.revision||'');
    const tier=String(input.tier||'');
    const beforeTotal=r2(input.beforeTotal);
    const reason=String(input.reason||'').trim();
    if(!estimateId||!revision||!tier)return fail(400,'bad_request','Estimate, revision, and selected tier are required');
    if(!(beforeTotal>0))return fail(400,'bad_request','A positive selling total is required before an extra discount');
    if(!reason)return fail(400,'bad_request','A reason is required');
    const hasAmount=input.amount!=null&&input.amount!=='';
    const hasPercent=input.percent!=null&&input.percent!=='';
    if(hasAmount===hasPercent)return fail(400,'bad_request','Send either an amount or a percent, not both and not neither');
    let amount,percent=null;
    if(hasPercent){
      percent=n(input.percent);
      if(!(percent>0)||percent>=100)return fail(400,'invalid_reduction','Percent must be greater than 0 and less than 100');
      amount=r2(beforeTotal*percent/100);
    }else{
      amount=r2(input.amount);
    }
    if(!(amount>0)||amount>=beforeTotal)return fail(400,'invalid_reduction','Reduction must be positive and leave a selling total above zero');
    const existing=rows.find(r=>r.status==='pending'&&r.estimateId===estimateId&&r.revision===revision&&r.tier===tier&&r.amount===amount&&r.requesterId===actor.id);
    if(existing)return {ok:true,status:200,reused:true,request:publicView(existing)};
    const row={
      id:nextId(),estimateId,revision,tier,beforeTotal,amount,percent,reason,
      afterTotal:r2(beforeTotal-amount),requesterId:actor.id,requestedAt:input.now||new Date().toISOString(),
      status:'pending',ownerId:null,decidedAt:null,appliedAt:null,ownerNote:null,lowMarginException:false
    };
    rows.push(row);
    return {ok:true,status:201,reused:false,request:publicView(row)};
  }
  function decide(actor,input){
    input=input||{};
    if(!actor||actor.role!=='owner'||!actor.id)return fail(403,'forbidden','Only the owner can approve or reject an extra discount');
    if(input.role||input.actorRole)return fail(400,'bad_request','Role is taken from the signed-in profile, not the request');
    const row=find(input.id);
    if(!row)return fail(404,'not_found','Approval request was not found');
    if(row.status!=='pending')return fail(409,'conflict','This request is no longer pending');
    if(input.amount!=null&&r2(input.amount)!==row.amount)return fail(409,'tamper','The approved amount cannot be changed');
    if(input.percent!=null&&input.percent!==''&&r2(input.percent)!==r2(row.percent))return fail(409,'tamper','The approved percent cannot be changed');
    if(input.estimateId&&String(input.estimateId)!==row.estimateId)return fail(409,'cross_estimate','This approval belongs to a different estimate');
    const decision=input.decision;
    if(decision!=='approve'&&decision!=='reject')return fail(400,'bad_request','Decision must be approve or reject');
    row.status=decision==='approve'?'approved':'rejected';
    row.ownerId=actor.id;
    row.decidedAt=input.now||new Date().toISOString();
    row.ownerNote=input.ownerNote?String(input.ownerNote).slice(0,500):null;
    row.lowMarginException=decision==='approve'&&input.lowMarginException===true;
    return {ok:true,status:200,request:publicView(row)};
  }
  function matches(row,input,markStale){
    if(String(input.estimateId||'')!==row.estimateId)return failRow(409,'cross_estimate','This approval belongs to a different estimate',row);
    if(String(input.tier||'')!==row.tier)return failRow(409,'stale_approval','The selected price tier changed after approval',row);
    if(String(input.revision||'')!==row.revision){
      if(markStale&&row.status==='approved')row.status='stale';
      return failRow(409,'stale_approval','The estimate changed after approval',row);
    }
    if(Math.abs(r2(input.beforeTotal)-row.beforeTotal)>0.009){
      if(markStale&&row.status==='approved')row.status='stale';
      return failRow(409,'stale_approval','The selling total changed after approval',row);
    }
    return null;
  }
  function check(input){
    input=input||{};
    const row=find(input.id);
    if(!row)return fail(404,'not_found','Approval request was not found');
    if(row.status==='pending')return failRow(409,'pending','A pending request does not reduce the customer price',row);
    if(row.status==='rejected')return failRow(409,'rejected','A rejected request does not reduce the customer price',row);
    if(row.status==='stale')return failRow(409,'stale_approval','This approval is stale',row);
    if(row.status==='consumed')return failRow(409,'replay','This approval was already applied',row);
    if(row.status!=='approved')return failRow(409,'conflict','This approval cannot be applied',row);
    const mismatch=matches(row,input,!!input.markStale);
    if(mismatch)return mismatch;
    return {ok:true,status:200,amount:row.amount,beforeTotal:row.beforeTotal,afterTotal:row.afterTotal,id:row.id,request:publicView(row)};
  }
  function consume(actor,input){
    if(!actor||(actor.role!=='employee'&&actor.role!=='owner')||!actor.id)return fail(403,'forbidden','Active staff profile is required');
    const gate=check(Object.assign({},input,{markStale:true}));
    if(!gate.ok)return gate;
    const row=find(input.id);
    if(row.status!=='approved')return fail(409,'replay','This approval was already applied');
    row.status='consumed';
    row.appliedAt=input.now||new Date().toISOString();
    return {ok:true,status:200,amount:row.amount,request:publicView(row)};
  }
  return {request,decide,check,consume,get:id=>publicView(find(id)),ownerGet:id=>{const row=find(id);return row?Object.assign(publicView(row),{ownerNote:row.ownerNote}):null}};
}
return {createStore,revisionOf,publicView,mapRpcError};
});
