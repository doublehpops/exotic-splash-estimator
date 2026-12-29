'use strict';
/* Regression coverage for extra-discount request/approve flow:
 * pending/rejected/stale/approved states, non-40001 RPC results, and duplicate clicks. */
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const vm=require('vm');
const E=require('../js/epoxy-engine');
const Q=require('../js/quote-core');
const DA=require('../js/discount-approval');
const DC=require('../js/discount-client');

let failed=0;
function check(name,fn){try{fn();console.log('ok',name);}catch(e){failed++;console.error('FAIL',name,e&&e.stack||e);}}
async function checkAsync(name,fn){try{await fn();console.log('ok',name);}catch(e){failed++;console.error('FAIL',name,e&&e.stack||e);}}

const root=path.join(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const JOB='30000000-0000-4000-8000-000000000001';
let seq=0;
function nextId(){seq+=1;return '30000000-0000-4000-8000-'+String(seq).padStart(12,'0')}

function floor(tier){
  const j=E.newJob();
  j.id=JOB;j.customer='Synthetic';j.tax=0;j.discount=0;j.miles=0;j.minutes=0;j.addOnIncluded=false;
  j.priceOption=tier||'regular';j.areas[0].sqft=1000;j.areas[0].style='solid';j.areas[0].coats=1;
  j.areas[0].moisture=false;j.areas[0].level=false;j.areas[0].grip=false;
  return j;
}
function deps(store,profile,jobs){
  return {
    discountStore:store,
    getProfile:async()=>profile,
    getJob:async(id)=>jobs[id]||null,
    getPriceBook:async()=>({version:6,staff_settings:{},owner_settings:{}}),
    getJobMarkup:async()=>null,
    recordQuote:async()=>'quote-synthetic'
  };
}

check('new discount migration does not raise SQLSTATE 40001',()=>{
  const sql=read('supabase/migrations/20261219062000_discount_approval_no_retry.sql');
  assert.ok(!/errcode\s*=\s*'40001'/.test(sql),'discount RPCs must not raise 40001');
  assert.ok(sql.includes("'code', 'pending'"));
  assert.ok(sql.includes("'code', 'rejected'"));
  assert.ok(sql.includes("'code', 'stale_approval'"));
  assert.ok(sql.includes("'code', 'replay'"));
  assert.ok(sql.includes("'code', 'cross_estimate'"));
  assert.ok(sql.includes("'code', 'conflict'"));
  assert.ok(sql.includes("'code', 'tamper'"));
  assert.ok(sql.includes('pg_advisory_xact_lock'));
  assert.ok(sql.includes("'reused', true"));
  assert.ok(!/\bdelete\s+from\b/i.test(sql));
  assert.ok(!/\bdrop\s+table\b/i.test(sql));
});

check('quote-job maps structured discount failures and non-40001 RPC errors',()=>{
  const src=read('supabase/functions/quote-job/index.ts');
  assert.ok(src.includes('mapRpcError'));
  assert.ok(src.includes('rpcDataFail'));
  assert.ok(src.includes('data.ok !== false')||src.includes('data.ok !== false'));
  assert.ok(src.includes('code === "P0001"')||src.includes("code==='P0001'")||src.includes('P0001'));
  const pending=DA.mapRpcError({code:'P0001',message:'A pending request does not reduce the customer price'});
  assert.strictEqual(pending.code,'pending');
  assert.strictEqual(pending.status,409);
  const rejected=DA.mapRpcError({message:'A rejected request does not reduce the customer price'});
  assert.strictEqual(rejected.code,'rejected');
  const stale=DA.mapRpcError({code:'P0001',message:'This approval is stale'});
  assert.strictEqual(stale.code,'stale_approval');
  const timeout=DA.mapRpcError({message:'Gateway Timeout'});
  assert.strictEqual(timeout.code,'bad_request');
  const oldRetry=DA.mapRpcError({code:'40001',message:'A pending request does not reduce the customer price'});
  assert.strictEqual(oldRetry.code,'pending');
});

check('shared discount and quote files stay byte-identical',()=>{
  for(const name of ['discount-approval.js','quote-core.js']){
    assert.strictEqual(read('js/'+name),read('supabase/functions/_shared/'+name),name);
  }
});

(async()=>{
  const employee={id:'emp-1',role:'employee',active:true};
  const owner={id:'own-1',role:'owner',active:true};

  await checkAsync('pending preview reports pending and does not change the total',async()=>{
    const store=DA.createStore({idFactory:nextId});
    const jobs={};jobs[JOB]={id:JOB,version:1,job_data:floor('regular')};
    const asked=await Q.handleQuoteRequest({mode:'discount-request',job_id:JOB,amount:100,reason:'TEST'},deps(store,employee,jobs),E);
    assert.strictEqual(asked.status,200);
    assert.strictEqual(asked.body.request.status,'pending');
    jobs[JOB].job_data.discountApprovalId=asked.body.request.id;
    const preview=await Q.handleQuoteRequest({mode:'preview',job_id:JOB,job_data:jobs[JOB].job_data},deps(store,owner,jobs),E);
    assert.strictEqual(preview.status,200);
    assert.strictEqual(preview.body.discountStatus,'pending');
    assert.strictEqual(preview.body.staff.discountStatus,'pending');
    assert.strictEqual(preview.body.staff.discountTier,'regular');
    assert.strictEqual(preview.body.staff.total,7000);
    const checked=store.check({id:asked.body.request.id,estimateId:JOB,revision:asked.body.revision,tier:'regular',beforeTotal:7000});
    assert.strictEqual(checked.ok,false);
    assert.strictEqual(checked.code,'pending');
    assert.strictEqual(checked.tier,'regular');
  });

  await checkAsync('identical pending request is reused instead of duplicated',async()=>{
    const store=DA.createStore({idFactory:nextId});
    const jobs={};jobs[JOB]={id:JOB,version:1,job_data:floor('opt1')};
    const first=await Q.handleQuoteRequest({mode:'discount-request',job_id:JOB,amount:100,reason:'TEST'},deps(store,employee,jobs),E);
    const second=await Q.handleQuoteRequest({mode:'discount-request',job_id:JOB,amount:100,reason:'TEST'},deps(store,employee,jobs),E);
    assert.strictEqual(first.body.request.id,second.body.request.id);
    assert.strictEqual(second.body.request.status,'pending');
    assert.strictEqual(second.body.tier,'opt1');
    const other=await Q.handleQuoteRequest({mode:'discount-request',job_id:JOB,amount:150,reason:'Different amount'},deps(store,employee,jobs),E);
    assert.notStrictEqual(other.body.request.id,first.body.request.id);
  });

  await checkAsync('rejected, stale, and approved states keep their real codes',async()=>{
    const store=DA.createStore({idFactory:nextId});
    const jobs={};jobs[JOB]={id:JOB,version:1,job_data:floor('regular')};
    const asked=await Q.handleQuoteRequest({mode:'discount-request',job_id:JOB,amount:100,reason:'TEST'},deps(store,employee,jobs),E);
    const id=asked.body.request.id;
    await Q.handleQuoteRequest({mode:'discount-decide',id,decision:'reject'},deps(store,owner,jobs),E);
    jobs[JOB].job_data.discountApprovalId=id;
    const rejected=await Q.handleQuoteRequest({mode:'preview',job_id:JOB,job_data:jobs[JOB].job_data},deps(store,owner,jobs),E);
    assert.strictEqual(rejected.body.discountStatus,'rejected');
    assert.strictEqual(rejected.body.staff.total,7000);
    const decideAgain=await Q.handleQuoteRequest({mode:'discount-decide',id,decision:'approve'},deps(store,owner,jobs),E);
    assert.strictEqual(decideAgain.status,409);
    assert.strictEqual(decideAgain.body.code,'conflict');

    const store2=DA.createStore({idFactory:nextId});
    jobs[JOB].job_data=floor('regular');
    const asked2=await Q.handleQuoteRequest({mode:'discount-request',job_id:JOB,amount:80,reason:'STALE'},deps(store2,employee,jobs),E);
    const id2=asked2.body.request.id;
    await Q.handleQuoteRequest({mode:'discount-decide',id:id2,decision:'approve'},deps(store2,owner,jobs),E);
    jobs[JOB].job_data.discountApprovalId=id2;
    const approved=await Q.handleQuoteRequest({mode:'preview',job_id:JOB,job_data:jobs[JOB].job_data},deps(store2,owner,jobs),E);
    assert.strictEqual(approved.body.discountStatus,'approved');
    assert.strictEqual(approved.body.staff.total,6920);
    jobs[JOB].job_data.areas[0].sqft=900;
    const stale=await Q.handleQuoteRequest({mode:'preview',job_id:JOB,job_data:jobs[JOB].job_data},deps(store2,owner,jobs),E);
    assert.strictEqual(stale.body.discountStatus,'stale_approval');
    assert.notStrictEqual(stale.body.discountStatus,'bad_request');
  });

  await checkAsync('switching tier after a pending request is visible as a mismatch',async()=>{
    const store=DA.createStore({idFactory:nextId});
    const jobs={};jobs[JOB]={id:JOB,version:1,job_data:floor('regular')};
    const asked=await Q.handleQuoteRequest({mode:'discount-request',job_id:JOB,amount:100,reason:'TEST'},deps(store,employee,jobs),E);
    jobs[JOB].job_data.discountApprovalId=asked.body.request.id;
    jobs[JOB].job_data.priceOption='opt1';
    const preview=await Q.handleQuoteRequest({mode:'preview',job_id:JOB,job_data:jobs[JOB].job_data},deps(store,owner,jobs),E);
    assert.strictEqual(preview.body.discountStatus,'pending');
    assert.strictEqual(preview.body.staff.discountTier,'regular');
    assert.strictEqual(preview.body.staff.selected.key,'opt1');
  });

  const calls=[];
  const store=DA.createStore({idFactory:nextId});
  const jobs={};jobs[JOB]={id:JOB,version:1,job_data:null};
  let actor='owner';
  const profiles={owner:{id:'own-1',role:'owner',active:true},employee:{id:'emp-1',role:'employee',active:true}};
  let release;
  let hold=null;
  async function transport(body){
    calls.push({mode:body.mode,id:body.id,amount:body.amount});
    if(hold)await hold;
    const res=await Q.handleQuoteRequest(body,{
      discountStore:store,
      getProfile:async()=>profiles[actor],
      getJob:async(id)=>jobs[id]||null,
      getPriceBook:async()=>({version:6,staff_settings:{},owner_settings:{}}),
      getJobMarkup:async()=>null,
      recordQuote:async()=>'quote-synthetic'
    },E);
    if(!res.body||res.body.ok!==true){
      const err=new Error(res.body&&res.body.error||'failed');
      err.code=res.body&&res.body.code;
      throw err;
    }
    return res.body;
  }
  const els={};
  function el(id){
    if(!els[id])els[id]={id,innerHTML:'',textContent:'',hidden:false,className:'',style:{},value:'',addEventListener(){},focus(){},contains(){return false},querySelector(){return null},querySelectorAll(){return []},appendChild(){},setAttribute(){},removeAttribute(){},classList:{add(){},remove(){},toggle(){},contains(){return false}}};
    return els[id];
  }
  const document={
    getElementById:el,
    addEventListener(){},
    createElement(){return el('node')},
    querySelector(){return null},
    querySelectorAll(){return []}
  };
  const window={
    EpoxyEngine:E,EsQuoteCore:Q,EsDiscountApproval:DA,EsDiscountClient:DC,
    localStorage:{getItem(){return null},setItem(){},removeItem(){}},
    location:{hash:'',href:'http://127.0.0.1/'},
    addEventListener(){},
    setTimeout,clearTimeout,alert(){},scrollTo(){}
  };
  window.window=window;window.document=document;
  const context=vm.createContext(window);
  vm.runInContext(read('js/guided-app.js'),context,{filename:'js/guided-app.js'});
  const G=window.GuidedApp;
  G.boot({mode:'auth',profile:{role:'owner',active:true,id:'own-1'},settings:E.defaults,jobs:[],discountCall:transport,requestPreview(){}});
  const j=G.activeJob();
  j._serverId=JOB;
  j.customer='Synthetic';j.tax=0;j.discount=0;j.miles=0;j.minutes=0;j.addOnIncluded=false;
  j.priceOption='opt1';
  j.areas[0].sqft=1000;j.areas[0].style='solid';j.areas[0].coats=1;j.areas[0].moisture=false;j.areas[0].level=false;
  j.discountRequestAmount=100;j.discountRequestReason='TEST';
  jobs[JOB].job_data=G.quoteInput(j);

  await checkAsync('duplicate request clicks send one server request and keep pending',async()=>{
    hold=new Promise(resolve=>{release=resolve});
    const first=G.requestExtraDiscount();
    const second=G.requestExtraDiscount();
    release();
    hold=null;
    await Promise.all([first,second]);
    assert.strictEqual(calls.filter(c=>c.mode==='discount-request').length,1);
    assert.strictEqual(j.discountServerStatus,'pending');
    assert.strictEqual(j.discountServerTier,'opt1');
    await G.requestExtraDiscount();
    assert.strictEqual(calls.filter(c=>c.mode==='discount-request').length,1,'identical pending request must not be sent again');
  });

  await checkAsync('pending pricing page shows Approve/Reject and flags a tier mismatch',async()=>{
    G.goStep('pricing');
    const html=el('main').innerHTML;
    assert.ok(html.includes('Status:</b> pending'),html);
    assert.ok(!html.includes('bad_request'),html);
    assert.ok(html.includes('id="approveExtraDiscount"'),html);
    assert.ok(html.includes('id="rejectExtraDiscount"'),html);
    assert.ok(html.includes('request tier opt1'),html);
    j.priceOption='regular';
    G.setServerQuote(j.id,G.quoteKey(j),{discountStatus:'pending',discountTier:'opt1',discountAmount:100});
    G.render();
    const mismatched=el('main').innerHTML;
    assert.ok(mismatched.includes('Tier mismatch'),mismatched);
    assert.ok(mismatched.includes('selected tier regular'),mismatched);
    G.setServerQuote(j.id,G.quoteKey(j),{discountStatus:'bad_request',discountTier:'opt1'});
    j.discountServerStatus='pending';
    G.render();
    const recovered=el('main').innerHTML;
    assert.ok(recovered.includes('Status:</b> pending'),recovered);
    assert.ok(recovered.includes('id="approveExtraDiscount"'),recovered);
  });

  await checkAsync('owner approve still works on the first click after pending',async()=>{
    j.priceOption='opt1';
    await G.decideExtraDiscount('approve');
    assert.strictEqual(j.discountServerStatus,'approved');
    const decideCalls=calls.filter(c=>c.mode==='discount-decide');
    assert.strictEqual(decideCalls.length,1);
  });

  if(failed){console.error(failed+' failed');process.exit(1)}
  console.log('discount approval flow checks passed');
})().catch(err=>{console.error(err);process.exit(1)});
