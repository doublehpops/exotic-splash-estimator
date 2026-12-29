/* Work stage definitions and pure production calculations. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.EsProductionCore=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const TASKS={site_setup:'Site setup / staging',masking:'Masking & protection',grinding:'Main floor grinding',edge_grinding:'Edge / corner grinding',vacuuming:'Dust removal & vacuuming',repair:'Crack / patch repair',moisture:'Moisture testing / mitigation',primer:'Primer',basecoat:'Base coat',mixing:'Material mixing',metallic:'Metallic / decorative coat',flake:'Flake broadcast',topcoat:'Topcoat',buffing:'Buffing / polishing',cleanup:'Cleanup & breakdown',inspection:'Quality inspection',other:'Other work'};
const ROLES=[
 ['lead','Site lead / foreman','Site walkthrough, crew briefing, safety, customer coordination and sign-off.'],
 ['prep','Surface prep lead','Evaluate slab; coordinate grinding, edges, repair and dust removal.'],
 ['protection','Masking & protection','Tape lines, covers, route protection, splash barriers and inspection.'],
 ['mixer','Mixing / materials lead','Approved mix station, batch tracking, material staging and product instructions.'],
 ['applicator','Applicator / finisher','Coat application, coverage, edges, finish consistency and cure controls.'],
 ['support','Runner / support','Tool and material movement, clean walkways, spill response and cleanup.'],
 ['quality','Quality / final inspection','Confirm prep acceptance, coat quality, cure, defects and customer handoff.']
];
const PLAN_FIELDS=[
 ['staging','Equipment & material staging','Dry, stable, approved location; keep exits and routes clear.'],
 ['mixing','Mixing station','Protected, ventilated, designated area; away from traffic and occupied spaces.'],
 ['access','Entry, exit & designated walkways','Identify loading route, clean route, work-zone boundaries and emergency egress.'],
 ['protection_zones','Masking, covers & splash zones','Walls, baseboards, door jambs, trim, fixtures, cabinets, adjoining floors and splash-prone surfaces.'],
 ['utilities','Power, lighting, water & ventilation','Confirm approved connections, lighting, ventilation and any required dust controls.'],
 ['hazards','Hazards / restricted zones','Identify customer traffic, trip hazards, dust exposure, chemical handling and restrictions.'],
 ['work_sequence','Room / section sequence & dry path','Plan start and finish areas so the crew can exit without crossing fresh coating.'],
 ['notes','Special site instructions','Customer requirements, access hours, floor system or unusual conditions.']
];
const CHECKLIST=[
 {title:'Arrival & job briefing',items:[
 ['arrival','Site lead','Check in with customer/site contact; confirm access and work hours.'],
 ['scope','Site lead','Walk every work area; verify measured boundaries, floor system, and exclusions.'],
 ['photos','Site lead','Capture before photos, existing damage and sensitive areas before moving or covering anything.'],
 ['roles','Site lead','Confirm crew assignments, work sequence, communication and emergency plan.']]},
 {title:'Staging, safety & layout',items:[
 ['staging','Support','Agree where tools, materials and waste will be staged; protect the surface under equipment.'],
 ['mixing','Mixer','Designate mixing station away from through-traffic; use suitable spill containment and ventilation.'],
 ['access','Site lead','Mark approved material route, clean walkways and safe exits; keep egress and emergency equipment unobstructed.'],
 ['utilities','Site lead','Verify approved power, lighting, ventilation, water and equipment condition for this job.'],
 ['ppe','Site lead','Brief everyone on hazards, appropriate PPE and required equipment controls.'],
 ['sds','Mixer','Review current product SDS and technical data sheets for mixing, application, ventilation, PPE and disposal.'],
 ['silica','Prep lead','Confirm the applicable silica exposure control plan, dust controls and trained personnel before grinding.'],
 ['barriers','Protection','Set work-zone barriers/signs and restrict access to dust, chemicals and fresh coating.']]},
 {title:'Tape, cover & protect',items:[
 ['mask_edges','Protection','Inspect and clean the tape-contact surfaces; select compatible tape and test on a discreet spot when needed. Set straight boundaries at trim, baseboards, jambs and floor transitions.'],
 ['cover_surfaces','Protection','Cover adjacent walls, doors, cabinets, fixtures, furniture and floors where needed; use compatible protection, secure seams and edges.'],
 ['walkways','Support','Lay suitable slip-resistant walkway protection along the designated route; secure edges, remove tripping hazards and keep exits open.'],
 ['splash','Protection','Protect mixing and transfer paths, lower walls, jambs and surrounding fixtures from spills and splashes; place spill supplies at the station.'],
 ['tape_inspect','Site lead','Walk the perimeter: check gaps, loose tape, exposed surfaces, routes and barriers before any prep or coating.']]},
 {title:'Surface prep & approval',items:[
 ['substrate','Prep lead','Inspect substrate, contamination, existing coatings and damage; confirm system-specific prep requirements.'],
 ['moisture','Prep lead','Verify moisture testing and mitigation requirements for the selected coating system.'],
 ['grind','Prep lead','Complete mechanical prep and edges to the specified surface profile using required dust controls.'],
 ['repair','Prep lead','Address cracks, holes, joints and repairs according to the agreed system and scope.'],
 ['clean','Prep lead','Remove dust and debris with appropriate controls; confirm the surface is clean and ready.'],
 ['prep_release','Quality','Inspect prep, repairs and environmental conditions; obtain lead approval before mixing or applying products.']]},
 {title:'Application & protection',items:[
 ['batch','Mixer','Confirm materials, batch/lot information, pot life and mix instructions for the approved product.'],
 ['coat','Applicator','Complete required primer/base/decorative coats per the system; verify coverage and boundaries.'],
 ['flakes','Applicator','Complete required flake or decorative step, or confirm it does not apply to this system.'],
 ['topcoat','Applicator','Complete specified topcoat and verify coverage, consistency and slip-resistance requirement where applicable.'],
 ['cure','Site lead','Maintain barriers, temperature/ventilation requirements and cure restrictions per product instructions.']]},
 {title:'Inspection, cleanup & handoff',items:[
 ['inspect','Quality','Inspect finished surface and edges; document defects, photos and corrective work.'],
 ['remove_mask','Protection','Remove protection at the product-approved time without damaging existing or new surfaces.'],
 ['waste','Support','Clean tools and staging area; contain and dispose of waste and chemicals according to SDS and applicable requirements.'],
 ['handoff','Site lead','Confirm customer handoff, care/cure instructions, punch list and any return visit.'],
 ['checkout','Site lead','Finish timers, confirm equipment/material count, record outstanding items and check out.']]}
];
const rolesAllowed=r=>['admin','owner','manager'].includes(r);
function elapsed(t,now=Date.now()){
 const base=Math.max(0,Number(t.elapsed_seconds)||0), since=Date.parse(t.running_since||'');
 return base+(t.status==='running'&&Number.isFinite(since)?Math.max(0,Math.floor((now-since)/1000)):0);
}
function fmtTime(seconds){const n=Math.max(0,Math.floor(Number(seconds)||0));return [Math.floor(n/3600),Math.floor(n%3600/60),n%60].map(x=>String(x).padStart(2,'0')).join(':')}
function personHours(t){return elapsed(t)*Number(t.crew_size||0)/3600}
function metrics(rows){
 const out={count:0,hours:0,personHours:0,planned:0,actualPlanned:0,plannedCount:0,stages:{}};
 for(const t of rows||[]){
  if(t.status!=='completed')continue;
  const h=elapsed(t)/3600,ph=h*Number(t.crew_size||0),hasPlan=t.planned_person_hours!=null&&Number.isFinite(Number(t.planned_person_hours)),sf=t.square_feet==null?null:Number(t.square_feet);
  out.count++;out.hours+=h;out.personHours+=ph;if(hasPlan){out.planned+=Number(t.planned_person_hours);out.actualPlanned+=ph;out.plannedCount++;}
  const a=out.stages[t.task]||(out.stages[t.task]={task:t.task,count:0,hours:0,personHours:0,sqft:0,measuredPersonHours:0,measured:0,planned:0,actualPlanned:0,plannedCount:0});
  a.count++;a.hours+=h;a.personHours+=ph;if(hasPlan){a.planned+=Number(t.planned_person_hours);a.actualPlanned+=ph;a.plannedCount++;}
  if(sf!=null&&Number.isFinite(sf)&&sf>=0&&ph>0){a.sqft+=sf;a.measuredPersonHours+=ph;a.measured++;}
 }
 return out;
}
function mergeOpen(recent,open){const a=new Map((recent||[]).map(t=>[t.id,t]));for(const t of open||[])a.set(t.id,t);return Array.from(a.values());}
return {TASKS,ROLES,PLAN_FIELDS,CHECKLIST,rolesAllowed,elapsed,fmtTime,personHours,metrics,mergeOpen};
});
