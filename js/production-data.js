/* Signed-in production workspace. Access is checked by the database on every RPC. */
(function(){
'use strict';
const C=window.EsProductionCore,$=id=>document.getElementById(id);
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const localDate=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',dateStyle:'medium',timeStyle:'short'});
const date=v=>v&&Number.isFinite(Date.parse(v))?localDate.format(new Date(v)):'—';
const hh=v=>Number(v||0).toLocaleString('en-US',{maximumFractionDigits:2,minimumFractionDigits:1});
const num=v=>v==null?'—':Number(v).toLocaleString('en-US',{maximumFractionDigits:1});
const task=v=>C.TASKS[v]||v||'Other';
const formStr=(f,k)=>String(new FormData(f).get(k)||'').trim();
const formNum=(f,k)=>{const v=new FormData(f).get(k);return v==null||String(v).trim()===''?null:Number(v)};
const state={role:null,user:null,dashboard:null,job:null,site:null,tab:'site',busy:false,dirty:false,accounts:[],range:'30',reportJob:'all',clockOffset:0,checkOpen:new Set([0,1,2]),loadToken:0};
let client=null;
const isAdmin=()=>state.role==='admin';
const controls=r=>r.recorder===state.user||['admin','owner'].includes(state.role);
const now=()=>Date.now()+state.clockOffset;
function notice(message,error=false){const n=$('pdNotice');n.hidden=!message;n.textContent=message||'';n.className='notice '+(error?'error':'good');}
function gate(text){$('pdApp').hidden=true;$('pdGate').hidden=false;$('pdGate').textContent=text+' ';const a=document.createElement('a');a.href='index.html';a.textContent='Return to estimator / sign in';$('pdGate').appendChild(a);$('pdContent').replaceChildren();state.role=null;state.dashboard=null;state.site=null;state.accounts=[];state.dirty=false;}
async function rpc(name,args={}){
 const result=await client.rpc('production_'+name,args);
 if(result.error){const e=new Error(result.error.message||'Request failed. Try again.');e.code=result.error.code;throw e;}
 return result.data;
}
function jobName(j){return [j.number||j.job_number,j.label||j.job_label].filter(Boolean).join(' · ')||'Unnamed job';}
function jobRecord(){return (state.dashboard?.jobs||[]).find(x=>x.id===state.job);}
function openTimers(){return state.dashboard?.open_timers||[];}
function openShifts(){return state.dashboard?.open_shifts||[];}
function ownShift(){return openShifts().find(x=>x.recorder===state.user);}
function ownTimer(){return openTimers().find(x=>x.recorder===state.user);}
function activeJob(){const j=jobRecord();return !!j&&j.status!=='archived';}
function allTimers(){return C.mergeOpen(state.dashboard?.timers,openTimers());}
function allShifts(){return C.mergeOpen(state.dashboard?.shifts,openShifts());}
function renderJobPicker(){
 const jobs=state.dashboard?.jobs||[];
 $('pdJob').innerHTML=jobs.length?jobs.map(j=>'<option value="'+esc(j.id)+'" '+(j.id===state.job?'selected':'')+'>'+esc(jobName(j)+(j.status==='archived'?' (archived)':''))+'</option>').join(''):'<option>No saved jobs yet</option>';
 $('pdJob').disabled=jobs.length===0;
 $('pdOpsLink').href='operations.html'+(state.job?'?job='+encodeURIComponent(state.job):'');
 const j=jobRecord();$('pdJobHint').textContent=j?(j.status==='archived'?'Archived · view previous records only':'Work records are saved to this job.'):'Create and save a job in the estimator before timing or checking in.';
}
async function loadSite(){
 if(!state.job){state.site=null;return;}
 const job=state.job,token=++state.loadToken;
 const site=await rpc('get_site',{p_job_id:job});
 if(token===state.loadToken&&job===state.job)state.site=site;
}
async function reload(){
 const role=await rpc('role');
 if(!C.rolesAllowed(role)){gate('This account is not authorized to use the Job Data Center.');return false;}
 const d=await rpc('dashboard');
 if(!C.rolesAllowed(d?.role)){gate('Your production access is no longer active.');return false;}
 state.dashboard=d;state.role=d.role;state.user=d.user_id;state.clockOffset=Date.parse(d.server_at)-Date.now()||0;
 if(!d.jobs.some(j=>j.id===state.job))state.job=d.jobs.find(j=>j.status!=='archived')?.id||d.jobs[0]?.id||null;
 $('pdRole').textContent=state.role[0].toUpperCase()+state.role.slice(1)+' access · Server-synced · Central time';
 $('pdAdminTab').hidden=!isAdmin();
 if(!isAdmin()&&state.tab==='admin')state.tab='site';
 if(state.tab==='site')await loadSite();
 if(state.tab==='admin')state.accounts=await rpc('admin_accounts');
 renderJobPicker();$('pdGate').hidden=true;$('pdApp').hidden=false;$('pdSignOut').hidden=false;
 render();
 return true;
}
function confirmDraft(){return !state.dirty||window.confirm('Discard unsaved site plan changes?');}
function lock(b){state.busy=b;$('pdApp').setAttribute('aria-busy',String(b));for(const id of ['pdRefresh','pdJob']){const el=$(id);if(el)el.disabled=b||(id==='pdJob'&&!(state.dashboard?.jobs||[]).length);}document.querySelectorAll('[data-tab]').forEach(x=>x.disabled=b);if(b)document.querySelectorAll('#pdContent button, #pdContent input, #pdContent select, #pdContent textarea').forEach(x=>{if(!x.disabled){x.disabled=true;x.dataset.pdLocked='1';}});else document.querySelectorAll('[data-pd-locked]').forEach(x=>{x.disabled=false;delete x.dataset.pdLocked;});}
async function action(fn,msg){
 if(state.busy)return;
 lock(true);notice('');
 try{await fn();if(msg)notice(msg);}catch(e){notice(e.message||'Request failed.',true);}finally{lock(false);tick();}
}
function field(label,name,value='',extra='',hint=''){
 return '<label class="field">'+esc(label)+'<input name="'+esc(name)+'" value="'+esc(value)+'" '+extra+'>'+(hint?'<small>'+esc(hint)+'</small>':'')+'</label>';
}
function areaField(label,name,value='',hint=''){
 return '<label class="field">'+esc(label)+'<textarea class="pd-plan-text" name="'+esc(name)+'" maxlength="1000" rows="2">'+esc(value)+'</textarea>'+(hint?'<small>'+esc(hint)+'</small>':'')+'</label>';
}
function empty(text){return '<div class="empty-state">'+esc(text)+'</div>';}
function status(text){return '<span class="pd-status '+esc(text)+'">'+esc(text)+'</span>';}
function metric(label,value,hint=''){return '<div class="metric"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong>'+(hint?'<small>'+esc(hint)+'</small>':'')+'</div>';}
function render(){
 $('pdJobBar').hidden=['admin','reports'].includes(state.tab);
 document.querySelectorAll('[data-tab]').forEach(el=>{if(el.dataset.tab===state.tab)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');});
 if(state.tab==='site')renderSite();
 if(state.tab==='timers')renderTimers();
 if(state.tab==='reports')renderReports();
 if(state.tab==='admin')renderAdmin();
 tick();
}
function renderShiftCard(s){
 const buttons=controls(s)?'<div class="fields">'+field('Departure / outstanding notes','departure','', 'maxlength="1000" placeholder="What remains, any issues?"')+'</div><button class="button secondary" data-shift-out="'+esc(s.id)+'">Check out</button>':'';
 return '<article class="pd-record" data-shift="'+esc(s.id)+'">'+status('checked in')+'<h3>'+esc(jobName(s))+'</h3><p>'+esc(s.recorder_label)+' · '+esc(s.crew_size)+' workers · Arrived '+esc(date(s.checked_in_at))+'</p><div class="pd-clock" data-shift-clock="'+esc(s.id)+'">'+C.fmtTime((now()-Date.parse(s.checked_in_at))/1000)+'</div>'+(s.arrival_note?'<p>'+esc(s.arrival_note)+'</p>':'')+buttons+'</article>';
}
function renderSite(){
 const liveShifts=openShifts().filter(s=>s.job_id===state.job||s.recorder===state.user||s.job_id==null);
 const hasOwn=!!ownShift();
 const checkForm=activeJob()&&!hasOwn?'<form id="pdCheckInForm" class="pd-form"><div class="fields">'+field('Workers on site (3 minimum, 4 preferred)','crew',4,'type="number" min="3" max="100" step="1" required')+field('Arrival location / entry note (optional)','note','','maxlength="1000" placeholder="e.g. Rear loading entrance"')+'</div><button type="submit" class="button">Check in at job site</button></form>':('<p class="pd-muted">'+(hasOwn?'You already have an active check-in. Check out before starting another job.':'Select an active, saved job to check in.')+'</p>');
 let html='<div class="pd-stack"><section class="card"><div class="pd-card-heading"><div><h2>On-site check-in</h2><p>Records the arrival/departure time using the server clock. No GPS tracking.</p></div></div>'+checkForm+(liveShifts.length?'<div class="divider"></div><div class="pd-list">'+liveShifts.map(renderShiftCard).join('')+'</div>':'')+'</section>';
 if(!jobRecord()){ $('pdContent').innerHTML=html+'</div>';return;}
 const p=state.site?.plan||{};
 html+='<section class="card"><h2>Crew roles &amp; worksite layout</h2><p>Assign named workers to responsibilities. One person may cover multiple responsibilities; assign all safety-critical duties to trained crew members.</p><div class="info-banner"><b>Recommended 4-person crew:</b> Foreman / QC · Prep / protection · Mixer / material runner · Applicator / finisher. <b>Minimum 3:</b> combine overlapping roles as the lead determines safe. Reassign duties between stages.</div><form id="pdPlanForm" class="pd-form"><div class="pd-role-grid">'+C.ROLES.map(([k,label,hint])=>field(label,k,p[k]||'','maxlength="1000" placeholder="Worker name(s)"',hint)).join('')+'</div><div class="divider"></div><h3>Site layout &amp; setup locations</h3><div class="fields">'+C.PLAN_FIELDS.map(([k,label,hint])=>areaField(label,k,p[k]||'',hint)).join('')+'</div><div class="pd-inline"><button type="submit" class="button">Save roles &amp; site plan</button><span class="pd-muted" id="pdPlanStatus">'+(state.site?.plan_saved_at?'Saved '+esc(date(state.site.plan_saved_at)):'Not yet saved')+'</span></div></form></section>';
 html+='<section class="card"><h2>Job-site checklist</h2><p>Use this as a job-specific planning and verification tool. Recheck items at each shift when conditions change. Mark checked only when verified or not applicable for the approved system.</p><div class="notice">Use the selected manufacturer’s current installation instructions and SDS, as well as your site safety/exposure-control plan. This checklist does not replace trained supervision or required safety procedures. <a href="https://www.osha.gov/silica-crystalline/construction" target="_blank" rel="noopener noreferrer">OSHA silica construction guidance</a>.</div><div id="pdChecklist"></div></section></div>';
 $('pdContent').innerHTML=html;
 renderChecklist();
}
function allChecks(){return C.CHECKLIST.flatMap(g=>g.items);}
function renderChecklist(){
 const container=$('pdChecklist');if(!container)return;
 const c=state.site?.checklist||{},n=allChecks().length,k=allChecks().filter(x=>c[x[0]]?.done).length;
 container.innerHTML='<div class="pd-progress" role="progressbar" aria-valuemin="0" aria-valuemax="'+n+'" aria-valuenow="'+k+'"><span style="width:'+Math.round(k/n*100)+'%"></span></div><p class="pd-muted">'+k+' of '+n+' items checked</p>'+C.CHECKLIST.map((g,i)=>{
  const count=g.items.filter(x=>c[x[0]]?.done).length;
  return '<details class="pd-checkgroup" data-check-group="'+i+'" '+(state.checkOpen.has(i)?'open':'')+'><summary>'+esc(g.title)+' <span class="pd-muted">'+count+'/'+g.items.length+'</span></summary><div class="detail-body pd-checklist">'+g.items.map(([key,role,desc])=>'<label class="pd-check"><input type="checkbox" data-check-item="'+esc(key)+'" '+(c[key]?.done?'checked':'')+'><span><b>'+esc(role)+'</b> · '+esc(desc)+(c[key]?.done?'<small>Verified by '+esc(c[key].by)+' · '+esc(date(c[key].at))+'</small>':'')+'</span></label>').join('')+'</div></details>';
 }).join('');
}
function timerCard(t){
 const can=controls(t);
 const buttons=can?'<div class="fields">'+field('Actual completed sq ft (optional)','sqft',t.square_feet??'','type="number" min="0" max="10000000" step="any"')+field('Work note / issues','note',t.note||'','maxlength="1000"')+'</div><div class="inline-actions"><button class="button secondary" data-timer-action="'+(t.status==='running'?'pause':'resume')+'" data-timer-id="'+esc(t.id)+'">'+(t.status==='running'?'Pause':'Resume')+'</button><button class="button" data-timer-action="finish" data-timer-id="'+esc(t.id)+'">Finish &amp; save</button></div>':'';
 return '<article class="pd-record" data-timer="'+esc(t.id)+'">'+status(t.status)+'<h3>'+esc(task(t.task))+'</h3><p>'+esc(jobName(t))+(t.area?' · '+esc(t.area):'')+'<br>'+esc(t.recorder_label)+' · '+esc(t.crew_size)+' worker(s) · Started '+esc(date(t.started_at))+'</p><div class="pd-clock" data-timer-clock="'+esc(t.id)+'">'+C.fmtTime(C.elapsed(t,now()))+'</div><p data-timer-labor="'+esc(t.id)+'">'+hh(C.elapsed(t,now())*t.crew_size/3600)+' person-hours</p>'+buttons+'</article>';
}
function renderTimers(){
 const live=openTimers().filter(t=>t.job_id===state.job||t.recorder===state.user||t.job_id==null);
 const own=ownTimer(), checkedIn=!!ownShift()&&ownShift().job_id===state.job;
 const crew=checkedIn?ownShift().crew_size:4;
 const start=activeJob()&&!own&&checkedIn?'<form id="pdTimerForm" class="pd-form"><div class="fields"><label class="field">Work stage<select required name="task">'+Object.entries(C.TASKS).map(([key,label])=>'<option value="'+key+'">'+esc(label)+'</option>').join('')+'</select></label>'+field('Room / section','area','','maxlength="120" placeholder="e.g. Bar room – zone A"')+field('Workers doing this stage','crew',crew,'type="number" required min="1" max="'+crew+'" step="1"','Use the actual number on this task; start another task after this timer finishes.')+field('Planned person-hours (optional)','planned','','type="number" min="0" max="10000" step="any"')+field('Planned / completed sq ft (optional)','sqft','','type="number" min="0" max="10000000" step="any"')+field('Notes (optional)','note','','maxlength="1000" placeholder="Material, conditions, delays"')+'</div><button type="submit" class="button">Start timer</button></form>':'<p class="pd-muted">'+(own?'You have an open timer. Finish it before starting another.':!activeJob()?'Choose an active saved job.':'Check in with at least 3 workers in the On-site checklist first.')+'</p>';
 const rows=allTimers().filter(t=>t.job_id===state.job&&t.status==='completed');
 const m=C.metrics(rows);
 $('pdContent').innerHTML='<div class="pd-stack"><div class="pd-metrics">'+metric('Completed stages',m.count)+metric('Recorded task hours',hh(m.hours),'Elapsed while running')+metric('Person-hours',hh(m.personHours),'Elapsed × workers')+metric('Open timers',live.length)+'</div><div class="pd-grid"><section class="card"><h2>Start a work timer</h2><p>Pause during breaks or interruptions. Finish and restart when the number of workers changes. Your timer continues even if you leave the app.</p>'+start+'</section><section class="card"><h2>Active timers</h2><p>Owners/admins can finish a forgotten timer; managers control their own.</p>'+(live.length?'<div class="pd-list">'+live.map(timerCard).join('')+'</div>':empty('No running or paused timers for this job.'))+'</section></div><section class="card"><h2>Completed work for current job</h2>'+timerTable(rows.slice(0,50))+'</section></div>';
}
function timerTable(rows){
 if(!rows.length)return empty('No completed work recorded yet.');
 return '<div class="pd-table"><table><thead><tr><th>Stage / job</th><th>Recorder / date</th><th>Crew</th><th>Task time</th><th>Person-hours</th><th>Sq ft</th><th>Notes</th></tr></thead><tbody>'+rows.map(t=>'<tr><td><b>'+esc(task(t.task))+'</b><small>'+esc(jobName(t))+(t.area?' · '+esc(t.area):'')+'</small></td><td>'+esc(t.recorder_label)+'<small>'+esc(date(t.started_at))+'</small></td><td>'+esc(t.crew_size)+'</td><td>'+C.fmtTime(C.elapsed(t,now()))+'</td><td>'+hh(C.personHours(t))+'</td><td>'+num(t.square_feet)+'</td><td>'+esc(t.note||'—')+'</td></tr>').join('')+'</tbody></table></div>';
}
function rangeMatch(v){return state.range==='all'||Date.parse(v)>=now()-Number(state.range)*86400000;}
function reportRows(){return allTimers().filter(t=>t.status==='completed'&&(state.reportJob==='all'||t.job_id===state.reportJob)&&rangeMatch(t.started_at));}
function shiftRows(){return allShifts().filter(s=>(state.reportJob==='all'||s.job_id===state.reportJob)&&rangeMatch(s.checked_in_at));}
function renderReports(){
 const rows=reportRows(),shifts=shiftRows(),m=C.metrics(rows);
 const jobOpts='<option value="all">All jobs</option>'+(state.dashboard?.jobs||[]).map(j=>'<option value="'+esc(j.id)+'" '+(state.reportJob===j.id?'selected':'')+'>'+esc(jobName(j))+'</option>').join('');
 const stageRows=Object.values(m.stages).sort((a,b)=>b.personHours-a.personHours);
 const stageTable=stageRows.length?'<div class="pd-table"><table><thead><tr><th>Work stage</th><th>Records</th><th>Task hours</th><th>Person-hours</th><th>Planned PH</th><th>Actual vs plan</th><th>Sq ft / person-hour</th></tr></thead><tbody>'+stageRows.map(a=>'<tr><td><b>'+esc(task(a.task))+'</b></td><td>'+a.count+'</td><td>'+hh(a.hours)+'</td><td>'+hh(a.personHours)+'</td><td>'+(a.plannedCount?hh(a.planned):'—')+'</td><td>'+(a.plannedCount?(a.actualPlanned-a.planned>0?'+':'')+hh(a.actualPlanned-a.planned):'—')+'</td><td>'+(a.measuredPersonHours>0?num(a.sqft/a.measuredPersonHours):'—')+'</td></tr>').join('')+'</tbody></table></div>':empty('Record work timers to build performance reports.');
 const shiftTable=shifts.length?'<div class="pd-table"><table><thead><tr><th>Job / supervisor</th><th>Crew</th><th>Check-in</th><th>Check-out</th><th>On-site time</th><th>Notes</th></tr></thead><tbody>'+shifts.map(s=>'<tr><td><b>'+esc(jobName(s))+'</b><small>'+esc(s.recorder_label)+'</small></td><td>'+s.crew_size+'</td><td>'+esc(date(s.checked_in_at))+'</td><td>'+esc(date(s.checked_out_at))+'</td><td>'+C.fmtTime(((s.checked_out_at?Date.parse(s.checked_out_at):now())-Date.parse(s.checked_in_at))/1000)+(s.checked_out_at?'':' · open')+'</td><td>'+esc([s.arrival_note,s.departure_note].filter(Boolean).join(' / ')||'—')+'</td></tr>').join('')+'</tbody></table></div>':empty('No site check-ins in this period.');
 $('pdContent').innerHTML='<div class="pd-stack"><section class="card"><div class="pd-card-heading"><div><h2>Production report</h2><p>Compare work-stage performance across jobs and crews (up to 500 recent timer and check-in records, plus all open records).</p></div><button class="button secondary" id="pdExport">Export work timers CSV</button></div><div class="fields"><label class="field">Job<select id="pdReportJob">'+jobOpts+'</select></label><label class="field">Period<select id="pdRange"><option value="7" '+(state.range==='7'?'selected':'')+'>Last 7 days</option><option value="30" '+(state.range==='30'?'selected':'')+'>Last 30 days</option><option value="all" '+(state.range==='all'?'selected':'')+'>All loaded records</option></select></label></div></section><div class="pd-metrics">'+metric('Completed stages',m.count)+metric('Recorded task hours',hh(m.hours),'Sum of stage duration')+metric('Actual person-hours',hh(m.personHours),'Duration × crew size')+metric('Variance against plan',m.plannedCount?(m.actualPlanned-m.planned>0?'+':'')+hh(m.actualPlanned-m.planned):'—','Only entries with planned hours')+'</div><section class="card"><h2>Performance by work stage</h2><p>Productivity uses measured sq ft and labor hours from the same stage records. Do not sum sq ft across different prep/coating stages as unique floor area. Overlapping crew timers must use distinct workers to avoid double-counting.</p>'+stageTable+'</section><section class="card"><h2>Site attendance history</h2><p>Supervisor-recorded crew attendance. This is not an individual payroll record.</p>'+shiftTable+'</section><section class="card"><h2>Detailed work log</h2>'+timerTable(rows)+'</section></div>';
}
function renderAdmin(){
 if(!isAdmin()){gate('Admin access is required.');return;}
 const accounts=state.accounts||[];
 $('pdContent').innerHTML='<div class="pd-stack"><section class="card"><div class="pd-card-heading"><div><h2>Login activity &amp; manager access</h2><p>Only your designated administrator account can view this panel or grant production manager access.</p></div></div><div class="info-banner pd-admin-note">Last successful sign-in is taken directly from authentication records. Passwords and tokens are never displayed. Existing owners retain estimator permissions. Manager access adds the Job Data Center without exposing owner-only pricing.</div><div class="pd-table"><table><thead><tr><th>Account</th><th>Access role</th><th>Status</th><th>Last successful sign-in (CT)</th><th>Manager access</th></tr></thead><tbody>'+accounts.map(a=>'<tr><td><b>'+esc(a.name||a.email||'Staff')+'</b>'+(a.name&&a.email?'<small>'+esc(a.email)+'</small>':'')+'</td><td>'+status(a.role)+'</td><td>'+esc(a.active?'Active':'Disabled')+'</td><td>'+esc(date(a.last_sign_in_at))+'</td><td>'+(a.base_role==='employee'?'<button class="button secondary" data-manager="'+esc(a.id)+'" data-enable="'+(!a.manager_granted)+'">'+(a.manager_granted?'Remove manager access':'Grant manager access')+'</button>':'<small>'+(a.role==='admin'?'Protected admin':'Owner access included')+'</small>')+'</td></tr>').join('')+'</tbody></table></div><p class="pd-muted">Manage original owner/employee status, invites, and approvals from the estimator’s Staff access screen. Disabled accounts cannot use this workspace.</p></section></div>';
}
function tick(){
 if($('pdApp').hidden)return;
 document.querySelectorAll('[data-timer-clock]').forEach(el=>{const t=openTimers().find(v=>v.id===el.dataset.timerClock);if(t)el.textContent=C.fmtTime(C.elapsed(t,now()));});
 document.querySelectorAll('[data-timer-labor]').forEach(el=>{const t=openTimers().find(v=>v.id===el.dataset.timerLabor);if(t)el.textContent=hh(C.elapsed(t,now())*t.crew_size/3600)+' person-hours';});
 document.querySelectorAll('[data-shift-clock]').forEach(el=>{const s=openShifts().find(v=>v.id===el.dataset.shiftClock);if(s)el.textContent=C.fmtTime((now()-Date.parse(s.checked_in_at))/1000);});
}
function csvCell(value){let v=String(value==null?'':value);if(/^[\s]*[=+\-@]/.test(v)||/^[\t\r\n]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"';}
function exportCSV(){
 const rows=[['Job number','Job','Area','Stage','Recorder','Crew','Started UTC','Finished UTC','Running seconds','Person-hours','Planned person-hours','Sq ft','Note'],...reportRows().map(t=>[t.job_number,t.job_label,t.area,task(t.task),t.recorder_label,t.crew_size,t.started_at,t.finished_at,t.elapsed_seconds,C.personHours(t).toFixed(4),t.planned_person_hours,t.square_feet,t.note])];
 const blob=new Blob([rows.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='exotic-splash-work-log-'+new Date().toISOString().slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
document.addEventListener('input',e=>{if(e.target.closest('#pdPlanForm')){state.dirty=true;const el=$('pdPlanStatus');if(el)el.textContent='Unsaved changes';}});
document.addEventListener('toggle',e=>{const el=e.target;if(el.matches?.('[data-check-group]')){const n=Number(el.dataset.checkGroup);if(el.open)state.checkOpen.add(n);else state.checkOpen.delete(n);}},true);
document.addEventListener('change',e=>{
 const el=e.target;
 if(el.id==='pdJob'){
  const next=el.value;if(!confirmDraft()){el.value=state.job;return;}
  state.job=next;state.dirty=false;state.site=null;
  action(async()=>{if(state.tab==='site')await loadSite();renderJobPicker();render();});return;
 }
 if(el.id==='pdReportJob'){state.reportJob=el.value;renderReports();return;}
 if(el.id==='pdRange'){state.range=el.value;renderReports();return;}
 if(el.dataset.checkItem){
  if(state.busy){el.checked=!el.checked;return;}
  const code=el.dataset.checkItem,done=el.checked;
  action(async()=>{try{const updated=await rpc('check_item',{p_job_id:state.job,p_item:code,p_done:done});
    // Keep the plan snapshot used by any unsaved draft; checklist writes never overwrite it.
    state.site={...updated,plan:state.site?.plan||{},plan_saved_at:state.site?.plan_saved_at||null};
    renderChecklist();
  }catch(err){el.checked=!done;throw err;}},'Checklist saved.');
 }
});
document.addEventListener('submit',e=>{
 const f=e.target;
 if(!['pdCheckInForm','pdTimerForm','pdPlanForm'].includes(f.id))return;
 e.preventDefault();
 if(state.busy||!f.reportValidity())return;
 // Capture form values before controls are locked; disabled inputs are not included in FormData.
 if(f.id==='pdCheckInForm'){
  const args={p_job_id:state.job,p_crew_size:formNum(f,'crew'),p_note:formStr(f,'note')};
  if(args.p_crew_size<3){notice('A minimum crew of 3 is required.',true);return;}
  if(!confirmDraft())return;
  action(async()=>{await rpc('check_in',args);state.dirty=false;await reload();},'Checked in. Server time recorded.');
 }
 if(f.id==='pdTimerForm'){
  const args={p_job_id:state.job,p_task:formStr(f,'task'),p_area:formStr(f,'area'),p_crew_size:formNum(f,'crew'),p_planned:formNum(f,'planned'),p_sqft:formNum(f,'sqft'),p_note:formStr(f,'note')};
  action(async()=>{await rpc('start',args);await reload();},'Work timer started.');
 }
 if(f.id==='pdPlanForm'){
  const p=Object.fromEntries([...C.ROLES,...C.PLAN_FIELDS].map(([key])=>[key,formStr(f,key)]));
  const expected=state.site?.plan_saved_at||null;
  action(async()=>{state.site=await rpc('save_plan',{p_job_id:state.job,p_plan:p,p_expected_at:expected});state.dirty=false;$('pdPlanStatus').textContent='Saved '+date(state.site.plan_saved_at);renderChecklist();},'Crew roles and site layout saved.');
 }
});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||state.busy)return;
 if(b.dataset.tab){
  const next=b.dataset.tab;if(next===state.tab||next==='admin'&&!isAdmin()||!confirmDraft())return;
  state.tab=next;state.dirty=false;action(async()=>{if(next==='site')await loadSite();if(next==='admin')state.accounts=await rpc('admin_accounts');render();});return;
 }
 if(b.id==='pdRefresh'){if(confirmDraft())action(async()=>{state.dirty=false;await reload();},'Data refreshed.');return;}
 if(b.id==='pdSignOut'){if(confirmDraft())action(async()=>{state.dirty=false;const r=await client.auth.signOut();if(r.error)throw r.error;window.location.assign('index.html');});return;}
 if(b.id==='pdExport'){exportCSV();return;}
 if(b.dataset.shiftOut){
  const card=b.closest('[data-shift]'),note=card.querySelector('[name="departure"]').value.trim();
  if(!confirmDraft())return;
  action(async()=>{await rpc('check_out',{p_shift_id:b.dataset.shiftOut,p_note:note});state.dirty=false;await reload();},'Checked out. Server time recorded.');return;
 }
 if(b.dataset.timerAction){
  const card=b.closest('[data-timer]'),sq=card.querySelector('[name="sqft"]').value,note=card.querySelector('[name="note"]').value.trim();
  if(b.dataset.timerAction==='finish'&&sq!==''&&(!Number.isFinite(Number(sq))||Number(sq)<0||Number(sq)>10000000)){notice('Enter a valid square footage.',true);return;}
  const a=b.dataset.timerAction;
  action(async()=>{await rpc('timer_action',{p_id:b.dataset.timerId,p_action:a,p_sqft:a==='finish'&&sq!==''?Number(sq):null,p_note:a==='finish'?note:null});await reload();},a==='finish'?'Timer completed and saved.':'Timer '+(a==='pause'?'paused.':'resumed.'));return;
 }
 if(b.dataset.manager&&isAdmin()){
  const enable=b.dataset.enable==='true';
  if(!window.confirm((enable?'Grant':'Remove')+' production manager access for this account?'))return;
  action(async()=>{await rpc('set_manager',{p_user_id:b.dataset.manager,p_enabled:enable});state.accounts=await rpc('admin_accounts');renderAdmin();},'Manager permission updated.');return;
 }
});
window.addEventListener('beforeunload',e=>{if(state.dirty){e.preventDefault();e.returnValue='';}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&client&&state.role&&!state.busy){rpc('role').then(r=>{if(!C.rolesAllowed(r)||r!==state.role){state.dirty=false;window.location.reload();}}).catch(()=>{});}});
async function init(){
 try{
  const cfg=window.EsConfig.validate(window.ES_PUBLIC_CONFIG);
  if(cfg.state!=='ok')throw new Error('Staff sign-in is not configured.');
  client=window.supabase.createClient(cfg.url,cfg.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  const session=await client.auth.getSession();
  if(session.error||!session.data.session){gate('Sign in to the estimator to use the Job Data Center.');return;}
  state.job=new URLSearchParams(window.location.search).get('job');
  client.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT')gate('You are signed out.');});
  await reload();
 }catch(e){gate(e.message||'Unable to load production data.');}
}
setInterval(tick,1000);
init();
})();
