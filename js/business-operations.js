(function(){
'use strict';
const C=window.EsBusinessCore,$=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dt=v=>v&&Number.isFinite(Date.parse(v))?new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',dateStyle:'medium',timeStyle:'short'}).format(new Date(v)):'Not saved';
const usd=v=>v==null?'—':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v);
const hours=v=>v==null?'—':Number(v).toLocaleString('en-US',{maximumFractionDigits:2})+' h';
const state={d:null,role:null,tab:'pipeline',job:null,key:'weekly_review',filter:'open',systemFilter:'all',fin:null,dirty:false,busy:false};
let client;
const jobs=()=>state.d?.jobs||[];
const selected=()=>jobs().find(j=>j.id===state.job);
const system=()=>state.d?.systems?.find(s=>s.system_key===state.key)||{};
const day=()=>C.localDay(state.d?.server_at||Date.now());
const name=j=>[j.number,j.label].filter(Boolean).join(' · ')||'Unnamed job';
const status=(txt)=>'<span class="pd-status">'+esc(txt)+'</span>';
const empty=txt=>'<div class="empty-state">'+esc(txt)+'</div>';
const metric=(label,value,hint='')=>'<div class="metric"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong>'+(hint?'<small>'+esc(hint)+'</small>':'')+'</div>';
function notice(t,error=false){const n=$('opNotice');n.hidden=!t;n.textContent=t||'';n.className='notice '+(error?'error':'good');}
function gate(t){state.d=null;state.fin=null;state.role=null;state.dirty=false;$('opApp').hidden=true;$('opContent').replaceChildren();$('opSignOut').hidden=true;$('opGate').hidden=false;$('opGate').textContent=t+' ';const a=document.createElement('a');a.href='index.html';a.textContent='Return to estimator / sign in';$('opGate').appendChild(a);}
async function rpc(n,args={}){const r=await client.rpc('business_'+n,args);if(r.error)throw new Error(r.error.message||'Request failed.');return r.data;}
function confirmDraft(){return !state.dirty||window.confirm('Discard unsaved changes?');}
function setLock(b){state.busy=b;$('opApp').setAttribute('aria-busy',String(b));if(b){document.querySelectorAll('#opApp button,#opApp input,#opApp select,#opApp textarea,#opSignOut').forEach(e=>{if(!e.disabled){e.disabled=true;e.dataset.opLocked='1';}});}else document.querySelectorAll('[data-op-locked]').forEach(e=>{e.disabled=false;delete e.dataset.opLocked;});}
async function action(fn,msg){if(state.busy)return;setLock(true);notice('');try{await fn();if(msg)notice(msg);}catch(e){notice(e.message||'Request failed.',true);}finally{setLock(false);}}
async function loadFinance(){state.fin=null;if(C.canFinance(state.role)&&state.job)state.fin=await rpc('get_finance',{p_job_id:state.job});}
async function reload(){const {data:role,error}=await client.rpc('production_role');if(error)throw error;if(!C.allowed(role)){gate('Business Operations is restricted to active managers, owners and the administrator.');return;}const d=await rpc('dashboard');if(!C.allowed(d?.role)){gate('Your operations access is no longer active.');return;}state.role=d.role;state.d=d;if(!selected())state.job=jobs().find(C.isOpen)?.id||jobs()[0]?.id||null;if(!C.canFinance(state.role)&&state.tab==='finance')state.tab='pipeline';if(state.tab==='finance')await loadFinance();state.dirty=false;$('opRole').textContent=state.role[0].toUpperCase()+state.role.slice(1)+' access · Central time';$('opFinanceTab').hidden=!C.canFinance(state.role);$('opGate').hidden=true;$('opApp').hidden=false;$('opSignOut').hidden=false;render();}
const options=(obj,v)=>Object.entries(obj).map(([k,l])=>'<option value="'+esc(k)+'"'+(k===v?' selected':'')+'>'+esc(l)+'</option>').join('');
const input=(label,k,value,attrs='')=>'<label class="field">'+esc(label)+'<input name="'+esc(k)+'" value="'+esc(value)+'" '+attrs+'></label>';
const area=(label,k,value)=>'<label class="field">'+esc(label)+'<textarea name="'+esc(k)+'" rows="3" maxlength="2000">'+esc(value)+'</textarea></label>';
const select=(label,k,obj,v)=>'<label class="field">'+esc(label)+'<select name="'+esc(k)+'">'+options(obj,v)+'</select></label>';
const stamp=v=>'<span class="pd-muted">'+esc(v?'Saved '+dt(v):'Not yet saved')+'</span>';
const submit=(label,saved)=>'<div class="pd-inline"><button class="button" type="submit">'+esc(label)+'</button>'+stamp(saved)+'</div>';
const record=f=>Object.fromEntries([...new FormData(f)].map(([k,v])=>[k,String(v).trim()]));
function render(){
 if(!state.d)return;
 document.querySelectorAll('[data-tab]').forEach(b=>b.dataset.tab===state.tab?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'));
 $('opDataLink').href='data.html'+(state.job?'?job='+encodeURIComponent(state.job):'');
 if(state.tab==='pipeline')pipeline();else if(state.tab==='systems')systems();else finance();
}
function renderJobs(){
 const rows=jobs().filter(j=>state.filter==='all'||(state.filter==='open'?C.isOpen(j):state.filter==='overdue'?C.isOpen(j)&&C.due(j.workflow?.next_due,day()):j.estimate_status!=='archived'&&(j.workflow?.stage||'unreviewed')===state.filter));
 return rows.length?rows.map(j=>{const w=j.workflow||{};return '<button type="button" class="op-job" data-job="'+esc(j.id)+'" aria-pressed="'+(j.id===state.job)+'"><strong>'+esc(name(j))+'</strong><div class="pd-inline">'+status(C.STAGES[w.stage||'unreviewed'])+(j.estimate_status==='archived'?status('Archived'):'')+'</div><small>'+esc(w.responsible||'Unassigned')+' · '+esc(w.next_action||'No next step recorded')+'</small>'+(w.next_due?'<small class="'+(C.isOpen(j)&&C.due(w.next_due,day())?'op-overdue':'')+'">Due '+esc(w.next_due)+'</small>':'')+(w.block_reason?'<small class="op-overdue">Blocked: '+esc(w.block_reason)+'</small>':'')+'</button>';}).join(''):empty('No jobs match this filter.');
}
function labor(j){const l=j.labor||{},n=l.finished_count||0,p=l.planned_count||0;return '<section class="card"><h2>Installation performance</h2><p>Totals from completed Job Data Center timers. These are combined crew person-hours, not payroll hours.</p><div class="pd-metrics">'+metric('Recorded person-hours',hours(l.actual_person_hours),n+' completed timers')+metric('Planned hours',hours(l.planned_person_hours),p+' timers with a plan')+metric('Actual for planned',hours(l.actual_for_planned))+metric('Over / under plan',p?hours(Number(l.actual_for_planned)-Number(l.planned_person_hours)):'—')+'</div><a class="button secondary" href="data.html?job='+encodeURIComponent(j.id)+'">Open job check-in, roles &amp; timers</a></section>';}
function checklist(j){
 const c=j.workflow?.checklist||{},count=C.CHECKS.flatMap(g=>g[1]).length,done=Object.values(c).filter(x=>x.done).length;
 return '<section class="card"><h2>Customer-to-completion checklist</h2><p>Check each milestone after verifying it. If not applicable, explain why in workflow notes.</p><div class="pd-progress"><span style="width:'+Math.round(done/count*100)+'%"></span></div><p class="pd-muted">'+done+' of '+count+' verified</p>'+C.CHECKS.map(([group,items])=>'<div class="op-checkgroup"><h3>'+esc(group)+'</h3><div class="pd-checklist">'+items.map(([k,label])=>'<label class="pd-check"><input type="checkbox" data-check="'+esc(k)+'" '+(c[k]?.done?'checked':'')+'><span>'+esc(label)+(c[k]?.done?'<small>'+esc(c[k].by||'Staff')+' · '+esc(dt(c[k].at))+'</small>':'')+'</span></label>').join('')+'</div></div>').join('')+'</section>';
}
function pipeline(){
 const s=C.stats(jobs(),day()),j=selected(),w=j?.workflow||{};
 $('opContent').innerHTML='<div class="pd-metrics">'+metric('Open jobs',s.open)+metric('Overdue next actions',s.overdue)+metric('Missing action / owner / date',s.missing)+metric('Booked & delivering',s.delivery)+'</div><div class="op-layout"><section class="card"><h2>Job pipeline</h2><p>Existing saved estimates become jobs to manage here. Set the stage yourself; this does not change estimate status.</p><label class="field">Show jobs<select id="opFilter">'+options({open:'All open jobs',overdue:'Overdue follow-ups',all:'All jobs, including archived',...C.STAGES},state.filter)+'</select></label><div class="op-list" id="opJobList">'+renderJobs()+'</div></section><div class="pd-stack">'+(j?'<section class="card"><div class="op-form-title"><h2>'+esc(name(j))+'</h2><div class="op-summary">'+status('Estimate: '+j.estimate_status)+status(C.STAGES[w.stage||'unreviewed'])+(C.isOpen(j)&&C.due(w.target_finish,day())?'<span class="op-overdue">Target finish overdue</span>':'')+'</div></div><form id="opWorkflow" class="pd-form op-form"><div class="fields">'+select('Business stage','stage',C.STAGES,w.stage||'unreviewed')+input('Lead source','lead_source',w.lead_source,'maxlength="2000" placeholder="Referral, Google, repeat customer…"')+input('Responsible person','responsible',w.responsible,'maxlength="2000"')+input('Next action','next_action',w.next_action,'maxlength="2000"')+input('Next action due','next_due',w.next_due,'type="date"')+input('Scheduled start','start_date',w.start_date,'type="date"')+input('Target finish','target_finish',w.target_finish,'type="date"')+input('What is blocking the job?','block_reason',w.block_reason,'maxlength="2000"')+'</div>'+area('Workflow notes','notes',w.notes)+submit('Save workflow',w.workflow_saved_at)+'</form></section>'+labor(j)+checklist(j):'<section class="card">'+empty('Save a job in the estimator first.')+'<a class="button secondary" href="index.html">Open estimator</a></section>')+'</div></div>';
}
function systemRows(){
 const rows=Object.entries(C.SYSTEMS).map(([k,v])=>({k,v,r:state.d.systems.find(s=>s.system_key===k)||{}})).filter(({r})=>state.systemFilter==='all'||(state.systemFilter==='overdue'?C.due(r.due_date,day()):state.systemFilter===(r.status||'unreviewed')));
 return rows.length?rows.map(({k,v,r})=>'<button class="op-job" data-system="'+esc(k)+'" aria-pressed="'+(k===state.key)+'"><strong>'+esc(v[0])+'</strong>'+status(C.SYSTEM_STATUS[r.status||'unreviewed'])+'<small>'+esc(r.responsible||'Unassigned')+' · '+esc(r.next_action||'No action recorded')+'</small>'+(r.due_date?'<small class="'+(C.due(r.due_date,day())?'op-overdue':'')+'">Due '+esc(r.due_date)+'</small>':'')+'</button>').join(''):empty('No systems match this filter.');
}
function systems(){
 const s=system(),a=Object.keys(C.SYSTEMS).map(k=>state.d.systems.find(x=>x.system_key===k)||{}),title=C.SYSTEMS[state.key];
 $('opContent').innerHTML='<div class="pd-metrics">'+metric('Systems to review',a.filter(x=>!x.status||x.status==='unreviewed').length)+metric('Needs attention',a.filter(x=>x.status==='attention').length)+metric('Improving',a.filter(x=>x.status==='improving').length)+metric('Overdue actions',a.filter(x=>C.due(x.due_date,day())).length)+'</div><div class="op-layout"><section class="card"><h2>Weekly systems review</h2><p>Review how well each operation is working; give every improvement a person and due date.</p><label class="field">Show systems<select id="opSystemFilter">'+options({all:'All 14 systems',overdue:'Overdue',...C.SYSTEM_STATUS},state.systemFilter)+'</select></label><div class="op-list" id="opSystemList">'+systemRows()+'</div></section><section class="card"><h2>'+esc(title[0])+'</h2><p>'+esc(title[1])+'</p><form id="opSystem" class="pd-form op-form"><div class="fields">'+select('Review status','status',C.SYSTEM_STATUS,s.status||'unreviewed')+input('Responsible person','responsible',s.responsible,'maxlength="2000"')+input('Next improvement','next_action',s.next_action,'maxlength="2000"')+input('Due date','due_date',s.due_date,'type="date"')+'</div>'+area('Review notes','notes',s.notes)+submit('Save system review',s.updated_at)+'</form></section></div>';
}
function moneyFields(keys,a){return keys.map(k=>input(C.MONEY[k],k,a[k]??'','type="number" min="0" max="100000000" step="0.01" placeholder="Not recorded"')).join('');}
function finance(){
 if(!C.canFinance(state.role)){state.tab='pipeline';render();return;}
 const j=selected(),f=state.fin||{},a=f.amounts||{},x=C.finance(a);
 $('opContent').innerHTML='<section class="card pd-jobbar"><label class="field">Job for financial review<select id="opFinanceJob">'+jobs().map(j=>'<option value="'+esc(j.id)+'"'+(state.job===j.id?' selected':'')+'>'+esc(name(j))+'</option>').join('')+'</select></label></section>'+(j?'<div class="pd-stack"><section class="card"><h2>Recorded job financials</h2><p>Owner and admin only. Manually record amounts on a consistent pre-tax basis; enter zero for amounts known to be none. Blank means unknown. This is a direct-cost review, not accounting or payroll.</p><div class="pd-metrics op-finance-metrics">'+metric('Contract + approved changes',usd(x.revenue))+metric('Recorded direct cost',usd(x.cost))+metric('Direct gross profit',usd(x.net),'Excludes overhead & taxes')+metric('Direct margin',x.margin===null?'—':x.margin.toFixed(1)+'%')+metric('Cost over / under estimate',usd(x.variance))+metric('Invoice balance',usd(x.balance),'Negative means payments exceed invoiced amount')+'</div><form id="opFinancials" class="pd-form op-form"><h3>Contract and budget</h3><div class="fields">'+moneyFields(['contract','approved_changes','estimated_cost'],a)+'</div><h3>Actual direct costs</h3><div class="fields">'+moneyFields(['labor','materials','equipment','subcontractors','other_direct'],a)+'</div><h3>Billing and payments</h3><div class="fields">'+moneyFields(['invoiced','received'],a)+'</div>'+area('Private financial notes','notes',f.notes)+submit('Save financial review',f.updated_at)+'</form></section>'+labor(j)+'</div>':'<section class="card">'+empty('No saved jobs to review.')+'</section>');
}
document.addEventListener('input',e=>{if(e.target.closest('form'))state.dirty=true;});
document.addEventListener('submit',e=>{
 const f=e.target;if(!['opWorkflow','opSystem','opFinancials'].includes(f.id))return;e.preventDefault();if(state.busy)return;
 const r=record(f),j=selected();
 if(f.id==='opWorkflow'&&j)action(async()=>{j.workflow=await rpc('save_workflow',{p_job_id:j.id,p_record:r,p_expected_at:j.workflow?.workflow_saved_at||null});state.dirty=false;render();},'Workflow saved.');
 if(f.id==='opSystem')action(async()=>{const saved=await rpc('save_system',{p_key:state.key,p_record:r,p_expected_at:system().updated_at||null});state.d.systems=state.d.systems.filter(x=>x.system_key!==state.key).concat(saved);state.dirty=false;render();},'System review saved.');
 if(f.id==='opFinancials'&&j&&C.canFinance(state.role)){const a=Object.fromEntries(Object.keys(C.MONEY).map(k=>[k,r[k]===''?null:Number(r[k])]));action(async()=>{state.fin=await rpc('save_finance',{p_job_id:j.id,p_amounts:a,p_notes:r.notes,p_expected_at:state.fin?.updated_at||null});state.dirty=false;render();},'Financial review saved.');}
});
document.addEventListener('change',e=>{
 const t=e.target;if(state.busy)return;
 if(t.id==='opFilter'){state.filter=t.value;$('opJobList').innerHTML=renderJobs();return;}
 if(t.id==='opSystemFilter'){state.systemFilter=t.value;$('opSystemList').innerHTML=systemRows();return;}
 if(t.id==='opFinanceJob'){const prev=state.job;if(!confirmDraft()){t.value=prev;return;}const next=t.value;action(async()=>{try{const f=await rpc('get_finance',{p_job_id:next});state.job=next;state.fin=f;state.dirty=false;render();}catch(e){t.value=prev;throw e;}});return;}
 if(t.dataset.check){const j=selected(),done=t.checked;if(!j)return;if(state.dirty){t.checked=!done;notice('Save your workflow changes before verifying milestones.',true);return;}action(async()=>{try{j.workflow=await rpc('check_item',{p_job_id:j.id,p_item:t.dataset.check,p_done:done});render();}catch(e){t.checked=!done;throw e;}},'Milestone updated.');}
});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||state.busy)return;
 if(b.id==='opRefresh'){if(confirmDraft())action(reload,'Data refreshed.');return;}
 if(b.id==='opSignOut'){if(confirmDraft())action(async()=>{state.dirty=false;const r=await client.auth.signOut();if(r.error)throw r.error;location.assign('index.html');});return;}
 if(b.dataset.tab&&b.dataset.tab!==state.tab){if(!confirmDraft()||b.dataset.tab==='finance'&&!C.canFinance(state.role))return;const next=b.dataset.tab;action(async()=>{if(next==='finance')await loadFinance();state.tab=next;state.dirty=false;render();});return;}
 if(b.dataset.job&&b.dataset.job!==state.job&&confirmDraft()){state.job=b.dataset.job;state.dirty=false;render();return;}
 if(b.dataset.system&&b.dataset.system!==state.key&&confirmDraft()){state.key=b.dataset.system;state.dirty=false;render();}
});
window.addEventListener('beforeunload',e=>{if(state.dirty){e.preventDefault();e.returnValue='';}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&client&&state.role&&!state.busy)client.rpc('production_role').then(({data,error})=>{if(!error&&data!==state.role){state.dirty=false;location.reload();}}).catch(()=>{});});
async function init(){try{const cfg=window.EsConfig.validate(window.ES_PUBLIC_CONFIG);if(cfg.state!=='ok')throw new Error('Staff sign-in is not configured.');client=window.supabase.createClient(cfg.url,cfg.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});const s=await client.auth.getSession();if(s.error||!s.data.session){gate('Sign in to the estimator to use Business Operations.');return;}state.job=new URLSearchParams(location.search).get('job');client.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT')gate('You are signed out.');});await reload();}catch(e){gate(e.message||'Unable to load Business Operations.');}}
init();
})();
