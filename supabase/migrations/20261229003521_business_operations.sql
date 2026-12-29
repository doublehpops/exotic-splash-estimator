-- Original Exotic Splash operations workflow, independent of estimates and pricing.
create table private.business_job_workflows (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  stage text not null default 'unreviewed' check(stage in ('unreviewed','lead','qualified','visit','quoted','booked','scheduled','in_progress','handover','closed','lost')),
  lead_source text not null default '',
  responsible text not null default '',
  next_action text not null default '',
  next_due date,
  start_date date,
  target_finish date,
  block_reason text not null default '',
  notes text not null default '',
  checklist jsonb not null default '{}'::jsonb,
  workflow_saved_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid
);
create table private.business_system_reviews (
  system_key text primary key,
  status text not null default 'unreviewed' check(status in ('unreviewed','attention','improving','working')),
  responsible text not null default '',
  next_action text not null default '',
  due_date date,
  notes text not null default '',
  updated_at timestamptz,
  updated_by uuid
);
create table private.business_job_financials (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  amounts jsonb not null default '{}'::jsonb,
  notes text not null default '',
  updated_at timestamptz,
  updated_by uuid
);
alter table private.business_job_workflows enable row level security;
alter table private.business_system_reviews enable row level security;
alter table private.business_job_financials enable row level security;
revoke all on private.business_job_workflows,private.business_system_reviews,private.business_job_financials from public,anon,authenticated;
create function private.business_require_financials() returns text language plpgsql stable security definer set search_path='' as $$
declare r text:=private.production_require();
begin
 if r not in ('admin','owner') then raise exception 'Only active owners and the administrator can access job financials.' using errcode='42501'; end if;
 return r;
end; $$;
create function private.business_validate_text(p_data jsonb,p_keys text[]) returns void language plpgsql immutable set search_path='' as $$
declare k text; v jsonb;
begin
 if p_data is null or jsonb_typeof(p_data)<>'object' or length(p_data::text)>18000 then raise exception 'Invalid record.' using errcode='22023'; end if;
 for k,v in select * from jsonb_each(p_data) loop
  if not (k=any(p_keys)) or jsonb_typeof(v) not in ('string','null') or length(coalesce(v#>>'{}',''))>2000 then raise exception 'Invalid field: %',k using errcode='22023'; end if;
 end loop;
end; $$;
create function private.business_dashboard() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r text:=private.production_require();
begin
 return jsonb_build_object('role',r,'server_at',clock_timestamp(),
  'jobs',coalesce((select jsonb_agg(jsonb_build_object('id',j.id,'number',j.job_number,'label',j.customer_label,'estimate_status',j.status,
  'workflow',coalesce(to_jsonb(w),'{}'::jsonb),
  'labor',jsonb_build_object('finished_count',coalesce(t.n,0),'actual_person_hours',t.ph,'planned_count',coalesce(t.pn,0),'planned_person_hours',t.plan,'actual_for_planned',t.plan_actual))
  order by j.updated_at desc)
  from public.jobs j left join private.business_job_workflows w on w.job_id=j.id
  left join (select job_id,count(*) n,sum(elapsed_seconds::numeric*crew_size/3600) ph,count(planned_person_hours) pn,sum(planned_person_hours) plan,
    sum(elapsed_seconds::numeric*crew_size/3600) filter(where planned_person_hours is not null) plan_actual
    from private.production_timers where status='completed' and job_id is not null group by job_id) t on t.job_id=j.id),'[]'::jsonb),
  'systems',coalesce((select jsonb_agg(to_jsonb(s) order by s.system_key) from private.business_system_reviews s),'[]'::jsonb));
end; $$;
create function private.business_save_workflow(p_job_id uuid,p_record jsonb,p_expected_at timestamptz) returns jsonb language plpgsql security definer set search_path='' as $$
declare w private.business_job_workflows%rowtype; st text:=coalesce(p_record->>'stage','unreviewed'); sd date; fd date;
begin
 perform private.production_require();
 perform private.business_validate_text(p_record,array['stage','lead_source','responsible','next_action','next_due','start_date','target_finish','block_reason','notes']);
 if st not in ('unreviewed','lead','qualified','visit','quoted','booked','scheduled','in_progress','handover','closed','lost') then raise exception 'Invalid workflow stage.' using errcode='22023'; end if;
 sd:=nullif(p_record->>'start_date','')::date;fd:=nullif(p_record->>'target_finish','')::date;
 if sd is not null and fd is not null and fd<sd then raise exception 'Target finish cannot be before the start date.' using errcode='22023'; end if;
 if not exists(select 1 from public.jobs where id=p_job_id) then raise exception 'Job not found.' using errcode='P0002'; end if;
 insert into private.business_job_workflows(job_id) values(p_job_id) on conflict do nothing;
 select * into w from private.business_job_workflows where job_id=p_job_id for update;
 if w.workflow_saved_at is distinct from p_expected_at then raise exception 'Workflow changed elsewhere. Refresh and try again.' using errcode='40001'; end if;
 update private.business_job_workflows set stage=st,lead_source=coalesce(p_record->>'lead_source',''),responsible=coalesce(p_record->>'responsible',''),next_action=coalesce(p_record->>'next_action',''),next_due=nullif(p_record->>'next_due','')::date,start_date=sd,target_finish=fd,block_reason=coalesce(p_record->>'block_reason',''),notes=coalesce(p_record->>'notes',''),
 workflow_saved_at=clock_timestamp(),updated_at=clock_timestamp(),updated_by=auth.uid() where job_id=p_job_id returning * into w;
 return to_jsonb(w);
end; $$;
create function private.business_check_item(p_job_id uuid,p_item text,p_done boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare w private.business_job_workflows%rowtype; person text;
begin
 perform private.production_require();
 if p_done is null or p_item is null or p_item not in ('lead_contact','qualify_scope','site_visit','scope_confirmed','estimate_reviewed','estimate_sent','acceptance','payment_terms','deposit_verified','materials_confirmed','crew_confirmed','schedule_confirmed','site_plan','site_work','client_update','changes_review','final_inspection','handoff','final_invoice','payment_review','review_request','job_cost_review') then raise exception 'Unknown milestone.' using errcode='22023'; end if;
 select coalesce(nullif(full_name,''),email,'Staff') into person from public.profiles where id=auth.uid();
 if not exists(select 1 from public.jobs where id=p_job_id) then raise exception 'Job not found.' using errcode='P0002'; end if;
 insert into private.business_job_workflows(job_id) values(p_job_id) on conflict do nothing;
 update private.business_job_workflows set checklist=case when p_done then jsonb_set(checklist,array[p_item],jsonb_build_object('done',true,'by',person,'at',clock_timestamp()),true) else checklist-p_item end,updated_at=clock_timestamp(),updated_by=auth.uid() where job_id=p_job_id returning * into w;
 return to_jsonb(w);
end; $$;
create function private.business_save_system(p_key text,p_record jsonb,p_expected_at timestamptz) returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.business_system_reviews%rowtype; st text:=coalesce(p_record->>'status','unreviewed');
begin
 perform private.production_require();
 perform private.business_validate_text(p_record,array['status','responsible','next_action','due_date','notes']);
 if p_key is null or p_key not in ('lead_generation','lead_response','estimating','booking','scheduling','purchasing','site_protection','crew_training','production','change_control','quality','collections','customer_reviews','weekly_review') then raise exception 'Unknown business system.' using errcode='22023'; end if;
 if st not in ('unreviewed','attention','improving','working') then raise exception 'Invalid review status.' using errcode='22023'; end if;
 insert into private.business_system_reviews(system_key) values(p_key) on conflict do nothing;
 select * into s from private.business_system_reviews where system_key=p_key for update;
 if s.updated_at is distinct from p_expected_at then raise exception 'System review changed elsewhere. Refresh and try again.' using errcode='40001'; end if;
 update private.business_system_reviews set status=st,responsible=coalesce(p_record->>'responsible',''),next_action=coalesce(p_record->>'next_action',''),due_date=nullif(p_record->>'due_date','')::date,notes=coalesce(p_record->>'notes',''),updated_at=clock_timestamp(),updated_by=auth.uid() where system_key=p_key returning * into s;
 return to_jsonb(s);
end; $$;
create function private.business_get_finance(p_job_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform private.business_require_financials();
 if not exists(select 1 from public.jobs where id=p_job_id) then raise exception 'Job not found.' using errcode='P0002'; end if;
 return coalesce((select to_jsonb(f) from private.business_job_financials f where job_id=p_job_id),jsonb_build_object('job_id',p_job_id,'amounts','{}'::jsonb,'notes',''));
end; $$;
create function private.business_save_finance(p_job_id uuid,p_amounts jsonb,p_notes text,p_expected_at timestamptz) returns jsonb language plpgsql security definer set search_path='' as $$
declare f private.business_job_financials%rowtype; k text; v jsonb; n numeric;
begin
 perform private.business_require_financials();
 if p_amounts is null or jsonb_typeof(p_amounts)<>'object' or length(p_amounts::text)>4000 or length(coalesce(p_notes,''))>2000 then raise exception 'Invalid financial record.' using errcode='22023'; end if;
 for k,v in select * from jsonb_each(p_amounts) loop
  if k not in ('contract','approved_changes','estimated_cost','labor','materials','equipment','subcontractors','other_direct','invoiced','received') or jsonb_typeof(v) not in ('number','null') then raise exception 'Invalid financial field.' using errcode='22023'; end if;
  if jsonb_typeof(v)='number' then n:=(v#>>'{}')::numeric;
   if n<0 or n>100000000 or n<>round(n,2) then raise exception 'Use amounts from 0 to 100,000,000 with up to two decimals.' using errcode='22023'; end if;
  end if;
 end loop;
 if not exists(select 1 from public.jobs where id=p_job_id) then raise exception 'Job not found.' using errcode='P0002'; end if;
 insert into private.business_job_financials(job_id) values(p_job_id) on conflict do nothing;
 select * into f from private.business_job_financials where job_id=p_job_id for update;
 if f.updated_at is distinct from p_expected_at then raise exception 'Financial record changed elsewhere. Refresh and try again.' using errcode='40001'; end if;
 update private.business_job_financials set amounts=p_amounts,notes=coalesce(p_notes,''),updated_at=clock_timestamp(),updated_by=auth.uid() where job_id=p_job_id returning * into f;
 return to_jsonb(f);
end; $$;
-- Private helpers guard every request. Public functions are security invoker wrappers.
create function public.business_dashboard() returns jsonb language sql stable set search_path='' as $$ select private.business_dashboard() $$;
create function public.business_save_workflow(p_job_id uuid,p_record jsonb,p_expected_at timestamptz) returns jsonb language sql set search_path='' as $$ select private.business_save_workflow(p_job_id,p_record,p_expected_at) $$;
create function public.business_check_item(p_job_id uuid,p_item text,p_done boolean) returns jsonb language sql set search_path='' as $$ select private.business_check_item(p_job_id,p_item,p_done) $$;
create function public.business_save_system(p_key text,p_record jsonb,p_expected_at timestamptz) returns jsonb language sql set search_path='' as $$ select private.business_save_system(p_key,p_record,p_expected_at) $$;
create function public.business_get_finance(p_job_id uuid) returns jsonb language sql stable set search_path='' as $$ select private.business_get_finance(p_job_id) $$;
create function public.business_save_finance(p_job_id uuid,p_amounts jsonb,p_notes text,p_expected_at timestamptz) returns jsonb language sql set search_path='' as $$ select private.business_save_finance(p_job_id,p_amounts,p_notes,p_expected_at) $$;
do $$
declare f record;
begin
 for f in select n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) args from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('private','public') and left(p.proname,9)='business_' loop
  execute format('revoke all on function %I.%I(%s) from public,anon,authenticated',f.nspname,f.proname,f.args);
  if f.proname not in ('business_require_financials','business_validate_text') then execute format('grant execute on function %I.%I(%s) to authenticated',f.nspname,f.proname,f.args); end if;
 end loop;
end; $$;
