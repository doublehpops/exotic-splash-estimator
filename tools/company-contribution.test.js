'use strict';
const assert=require('node:assert/strict');
const Q=require('../js/quote-core');
const E=require('../js/epoxy-engine');
const View=require('../js/es-estimate-view');
const job={...E.newJob(),priceOption:'regular',contributionMode:'materials',contributionAmount:1500,contributionConfirmed:true,tax:5,contributionReason:'veteran'};
const base={quoteReady:true,subtotal:5300,total:5565,minimum:0,selected:{key:'regular'},cost:3500,mat:1500,labor:1000,tax:0,sqft:500};
let x=Q.applyContribution(job,base);
assert.equal(x.contribution.original,5300);
assert.equal(x.contribution.credit,3800);
assert.equal(x.subtotal,1500);assert.equal(x.salesTax,75);assert.equal(x.total,1575);
assert.equal(x.profit,-2000);
assert.equal(Q.quoteAllocation(x).labor,0);assert.equal(Q.quoteAllocation(x).materials,1500);
assert.equal(Q.applyContribution({...job,contributionMode:'full'},base).total,0);
assert.equal(Q.applyContribution({...job,contributionMode:'partial',contributionAmount:1500},base).subtotal,3800);
assert.equal(Q.applyContribution({...job,contributionMode:'standard'},base),base);
for(const changes of [{contributionConfirmed:false},{contributionAmount:-1},{contributionAmount:5300},{contributionAmount:''},{discount:100},{priceOption:'opt1'},{contributionMode:'unknown'}]){
  assert.throws(()=>Q.applyContribution({...job,...changes},base));
}
const snapshot=Q.customerSnapshotSafe(E,job,x,E.defaults);
assert.equal(snapshot.contribution.credit,3800);
assert.equal(snapshot.contribution.reason,undefined);
assert.equal(snapshot.showOptions,false);
assert.equal(snapshot.lines[0].total,5300);
const html=View.render({estimate:snapshot,issued_at:'2026-12-19'});
assert.match(html,/\$3,800\.00/);assert.match(html,/\$1,575\.00/);
assert.match(html,/not a tax-deductible charitable donation receipt/);
assert.doesNotMatch(html,/veteran/);
const jobId='00000000-0000-4000-8000-000000000001';
const saved={...job,areas:[{...E.newArea(),sqft:500,style:'solid'}],tax:0};
const book=Q.splitSettings(E.defaults);
let records=[];
function deps(role){return {
  getProfile:async()=>({id:'actor',active:true,role}),
  getJob:async()=>({id:jobId,version:1,job_data:saved}),
  getJobMarkup:async()=>null,
  getPriceBook:async()=>({staff_settings:book.staff,owner_settings:book.owner,version:1}),
  recordQuote:async(args)=>{records.push(args);return 'quote-id'}
}}
(async()=>{
  const e=await Q.handleQuoteRequest({mode:'preview',job_data:saved},deps('employee'),E);
  assert.equal(e.status,200);assert.equal(e.body.staff.quoteReady,false);assert.equal(e.body.internal,undefined);
  const denied=await Q.handleQuoteRequest({mode:'record',job_id:jobId,contributionConfirm:true,sanityContinue:true},deps('employee'),E);
  assert.equal(denied.status,403);
  const unconfirmed=await Q.handleQuoteRequest({mode:'record',job_id:jobId,sanityContinue:true},deps('owner'),E);
  assert.equal(unconfirmed.status,422);assert.equal(records.length,0);
  const approved=await Q.handleQuoteRequest({mode:'record',job_id:jobId,contributionConfirm:true,sanityContinue:true},deps('owner'),E);
  assert.equal(approved.status,200,JSON.stringify(approved.body));
  assert.equal(approved.body.customer.totals.total,1500);
  assert.equal(records[0].p_discount,undefined);assert.equal(records[0].p_customer_snapshot.totals.discount,0);
  assert.equal(records[0].p_customer_snapshot.contribution.mode,'materials');
  assert.equal(records[0].p_staff_snapshot.contribution.reason,'veteran');
  assert.equal(typeof records[0].p_internal.cost,'number');
  console.log('Company contribution pricing, disclosures, roles and record gates passed');
})().catch(e=>{console.error(e);process.exit(1)});
