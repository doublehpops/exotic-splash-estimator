(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.EsBusinessCore=api;})(typeof window==='undefined'?globalThis:window,function(){
'use strict';
const STAGES={unreviewed:'Needs review',lead:'New lead',qualified:'Qualified',visit:'Site visit',quoted:'Estimate sent',booked:'Contract accepted',scheduled:'Scheduled',in_progress:'Installation',handover:'Handover / collection',closed:'Closed',lost:'Lost / cancelled'};
const CHECKS=[
 ['Sales & assessment',[['lead_contact','Contact customer and record needs'],['qualify_scope','Qualify project, access and budget'],['site_visit','Inspect and measure site'],['scope_confirmed','Confirm substrate, finish and scope'],['estimate_reviewed','Review quantities, exclusions and pricing'],['estimate_sent','Send estimate and log follow-up']]],
 ['Booking & ready-to-start',[['acceptance','Record written customer acceptance'],['payment_terms','Confirm contract and payment terms'],['deposit_verified','Verify deposit or approved payment arrangement'],['materials_confirmed','Verify materials, equipment and availability'],['crew_confirmed','Confirm roles and crew: minimum 3, preferred 4'],['schedule_confirmed','Confirm schedule, customer access and cure windows'],['site_plan','Complete Job Data Center site protection and staging plan']]],
 ['Delivery & completion',[['site_work','Verify on-site work and quality checks'],['client_update','Update customer on progress'],['changes_review','Review scope changes and record approvals or none'],['final_inspection','Complete final inspection and punch list'],['handoff','Provide care, cure and warranty instructions'],['final_invoice','Issue final invoice'],['payment_review','Review payment and outstanding balance'],['review_request','Request customer feedback if appropriate'],['job_cost_review','Review planned versus actual job cost']]]
];
const SYSTEMS={
 lead_generation:['Lead generation','Track referral and campaign sources; review qualified inquiries.'],
 lead_response:['Lead response','Assign inquiries and follow-ups to a named person.'],
 estimating:['Estimating','Review measurements, material allowances and quotes.'],
 booking:['Booking & agreement','Verify signed scope, payment terms and approvals.'],
 scheduling:['Scheduling','Confirm crews, access, curing windows and dates.'],
 purchasing:['Materials & equipment','Check inventory, purchases and job staging.'],
 site_protection:['Site protection','Verify designated setup, masking and protected exits.'],
 crew_training:['Crew training','Review role assignments, training and supervision.'],
 production:['Installation performance','Review recorded person-hours and production bottlenecks.'],
 change_control:['Scope changes','Document customer-approved changes before proceeding.'],
 quality:['Quality & handoff','Review inspection, defects and care instructions.'],
 collections:['Billing & collections','Review open invoices and payment follow-ups.'],
 customer_reviews:['Customer experience','Review feedback, customer concerns and referral opportunities.'],
 weekly_review:['Weekly management review','Assign each improvement to one person with a due date.']
};
const SYSTEM_STATUS={unreviewed:'Needs review',attention:'Needs attention',improving:'Improvement underway',working:'Working well'};
const MONEY={contract:'Base contract',approved_changes:'Approved change revenue',estimated_cost:'Estimated direct cost',labor:'Actual labor cost',materials:'Actual materials',equipment:'Actual equipment / rental',subcontractors:'Actual subcontractors',other_direct:'Other direct cost',invoiced:'Invoiced to date',received:'Payments received'};
const isOpen=j=>j.estimate_status!=='archived'&&!['closed','lost'].includes(j.workflow?.stage);
const due=(date,today)=>!!date&&date<today;
const localDay=(value)=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
function stats(jobs,today){const a=jobs.filter(isOpen);return {open:a.length,overdue:a.filter(j=>due(j.workflow?.next_due,today)).length,missing:a.filter(j=>!j.workflow?.next_action||!j.workflow?.next_due||!j.workflow?.responsible).length,delivery:a.filter(j=>['booked','scheduled','in_progress','handover'].includes(j.workflow?.stage)).length};}
function finance(a={}){const sum=keys=>keys.every(k=>typeof a[k]==='number'&&Number.isFinite(a[k]))?Math.round(keys.reduce((n,k)=>n+a[k],0)*100)/100:null;
 const revenue=sum(['contract','approved_changes']),cost=sum(['labor','materials','equipment','subcontractors','other_direct']);
 const net=revenue!==null&&cost!==null?Math.round((revenue-cost)*100)/100:null;
 const estimate=sum(['estimated_cost']),invoiced=sum(['invoiced']),received=sum(['received']);
 return {revenue,cost,net,margin:net!==null&&revenue>0?net/revenue*100:null,variance:cost!==null&&estimate!==null?Math.round((cost-estimate)*100)/100:null,balance:invoiced!==null&&received!==null?Math.round((invoiced-received)*100)/100:null};}
return {STAGES,CHECKS,SYSTEMS,SYSTEM_STATUS,MONEY,isOpen,due,localDay,stats,finance,canFinance:r=>['admin','owner'].includes(r),allowed:r=>['admin','owner','manager'].includes(r)};
});
