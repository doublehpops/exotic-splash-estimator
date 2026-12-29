create or replace function private.production_start(p_job_id uuid,p_task text,p_area text,p_crew_size int,p_planned numeric,p_sqft numeric,p_note text) returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.jobs%rowtype; t private.production_timers%rowtype; person text; ts timestamptz; s private.production_shifts%rowtype;
begin
  perform private.production_require();
  if p_task is null or p_task not in ('site_setup','masking','grinding','edge_grinding','vacuuming','repair','moisture','primer','basecoat','mixing','metallic','flake','topcoat','buffing','cleanup','inspection','other') or p_crew_size is null or p_crew_size not between 1 and 100 or length(coalesce(p_area,''))>120 or length(coalesce(p_note,''))>1000 or (p_planned is not null and (p_planned<0 or p_planned>10000)) or (p_sqft is not null and (p_sqft<0 or p_sqft>10000000)) then raise exception 'Invalid timer details.' using errcode='22023'; end if;
  select * into j from public.jobs where id=p_job_id and status<>'archived';
  if not found then raise exception 'Choose an active job.' using errcode='22023'; end if;
  select * into s from private.production_shifts where recorder=auth.uid() and job_id=p_job_id and checked_out_at is null for update;
  if not found then raise exception 'Check in at this job site before starting a timer.' using errcode='22023'; end if;
  if p_crew_size>s.crew_size then raise exception 'Task workers cannot exceed checked-in crew size.' using errcode='22023'; end if;
  ts:=clock_timestamp();
  select coalesce(nullif(full_name,''),email,'Staff') into person from public.profiles where id=auth.uid();
  insert into private.production_timers(job_id,job_number,job_label,recorder,recorder_label,task,area,crew_size,planned_person_hours,square_feet,note,started_at,running_since,status,updated_by)
    values(j.id,j.job_number,j.customer_label,auth.uid(),person,p_task,coalesce(p_area,''),p_crew_size,p_planned,p_sqft,coalesce(p_note,''),ts,ts,'running',auth.uid()) returning * into t;
  return to_jsonb(t);
exception when unique_violation then raise exception 'You already have an open timer. Finish it before starting another.' using errcode='23505';
end; $$;
