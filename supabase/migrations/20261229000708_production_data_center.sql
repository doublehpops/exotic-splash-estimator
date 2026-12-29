-- Additive, server-authorized production data center. No pricing or estimate changes.
create table private.production_access (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  access_role text not null check (access_role in ('admin','manager')),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create table private.production_access_audit (
  id bigint generated always as identity primary key,
  user_id uuid not null, enabled boolean not null, actor uuid not null, changed_at timestamptz not null default now()
);
create table private.production_sites (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  plan jsonb not null default '{}'::jsonb,
  plan_saved_at timestamptz,
  checklist jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create table private.production_shifts (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.jobs(id) on delete set null,
  job_number text not null, job_label text not null,
  recorder uuid references public.profiles(id) on delete set null,
  recorder_label text not null,
  crew_size int not null check(crew_size between 1 and 100),
  arrival_note text not null default '',
  departure_note text not null default '',
  checked_in_at timestamptz not null default clock_timestamp(),
  checked_out_at timestamptz,
  ended_by uuid,
  check (checked_out_at is null or checked_out_at >= checked_in_at)
);
create unique index production_one_open_shift on private.production_shifts(recorder) where checked_out_at is null;
create index production_shift_job on private.production_shifts(job_id);
create index production_shift_recent on private.production_shifts(checked_in_at desc);
create table private.production_timers (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.jobs(id) on delete set null,
  job_number text not null, job_label text not null,
  recorder uuid references public.profiles(id) on delete set null,
  recorder_label text not null,
  task text not null,
  area text not null default '',
  crew_size int not null check (crew_size between 1 and 100),
  planned_person_hours numeric check (planned_person_hours >= 0 and planned_person_hours <= 10000),
  square_feet numeric check (square_feet >= 0 and square_feet <= 10000000),
  note text not null default '',
  started_at timestamptz not null default clock_timestamp(),
  running_since timestamptz,
  finished_at timestamptz,
  elapsed_seconds bigint not null default 0 check (elapsed_seconds >= 0),
  status text not null check (status in ('running','paused','completed')),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid,
  check ((status='running' and running_since is not null and finished_at is null) or
         (status='paused' and running_since is null and finished_at is null) or
         (status='completed' and running_since is null and finished_at is not null))
);
create unique index production_one_open_timer on private.production_timers(recorder) where status <> 'completed';
create index production_timer_job on private.production_timers(job_id);
create index production_timer_recent on private.production_timers(started_at desc);
alter table private.production_access enable row level security;
alter table private.production_access_audit enable row level security;
alter table private.production_sites enable row level security;
alter table private.production_shifts enable row level security;
alter table private.production_timers enable row level security;
revoke all on private.production_access,private.production_access_audit,private.production_sites,private.production_shifts,private.production_timers from public,anon,authenticated;
-- Read access from the server profile, never from editable JWT metadata.
create function private.production_role() returns text language sql stable security definer set search_path='' as $$
  select case when p.role='owner' and a.access_role='admin' then 'admin'
              when p.role='owner' then 'owner'
              when p.role='employee' and a.access_role='manager' then 'manager'
              else 'employee' end
    from public.profiles p left join private.production_access a on a.user_id=p.id
   where p.id=auth.uid() and p.active
$$;
create function private.production_require() returns text language plpgsql stable security definer set search_path='' as $$
declare r text:=private.production_role();
begin
  if auth.uid() is null or coalesce(r,'') not in ('admin','owner','manager') then
    raise exception 'Production data is restricted to active administrators, owners and managers.' using errcode='42501';
  end if;
  return r;
end; $$;
create function private.production_admin_required() returns void language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or private.production_role() is distinct from 'admin' then
    raise exception 'Admin access required.' using errcode='42501';
  end if;
end; $$;
-- Existing owners cannot disable or demote the designated administrator through old staff RPCs.
create function private.production_protect_admin() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is not null and exists(select 1 from private.production_access where user_id=old.id and access_role='admin') then
    if tg_op='DELETE' then raise exception 'Admin profile cannot be deleted by staff.' using errcode='42501'; end if;
    if new.role is distinct from old.role or new.active is distinct from old.active or new.id is distinct from old.id then
      raise exception 'Admin profile access cannot be changed by staff.' using errcode='42501';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end; $$;
create trigger production_protect_admin before update or delete on public.profiles for each row execute function private.production_protect_admin();
create function private.production_dashboard() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.production_require();
  return jsonb_build_object(
    'role',private.production_role(),'user_id',auth.uid(),'server_at',clock_timestamp(),
    'jobs',coalesce((select jsonb_agg(jsonb_build_object('id',j.id,'number',j.job_number,'label',j.customer_label,'status',j.status) order by j.updated_at desc) from public.jobs j),'[]'::jsonb),
    'timers',coalesce((select jsonb_agg(to_jsonb(t) order by t.started_at desc) from (select * from private.production_timers order by started_at desc limit 500) t),'[]'::jsonb),
    'open_timers',coalesce((select jsonb_agg(to_jsonb(t) order by t.started_at desc) from private.production_timers t where status<>'completed'),'[]'::jsonb),
    'shifts',coalesce((select jsonb_agg(to_jsonb(s) order by s.checked_in_at desc) from (select * from private.production_shifts order by checked_in_at desc limit 500) s),'[]'::jsonb),
    'open_shifts',coalesce((select jsonb_agg(to_jsonb(s) order by s.checked_in_at desc) from private.production_shifts s where checked_out_at is null),'[]'::jsonb));
end; $$;
create function private.production_get_site(p_job_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.production_require();
  if not exists(select 1 from public.jobs where id=p_job_id) then raise exception 'Job not found.' using errcode='P0002'; end if;
  return coalesce((select to_jsonb(s) from private.production_sites s where job_id=p_job_id),jsonb_build_object('job_id',p_job_id,'plan','{}'::jsonb,'checklist','{}'::jsonb));
end; $$;
create function private.production_save_plan(p_job_id uuid,p_plan jsonb,p_expected_at timestamptz) returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.production_sites%rowtype; k text; v jsonb;
begin
  perform private.production_require();
  if p_plan is null or jsonb_typeof(p_plan)<>'object' or length(p_plan::text)>18000 then raise exception 'Invalid site plan.' using errcode='22023'; end if;
  for k,v in select * from jsonb_each(p_plan) loop
    if k not in ('lead','prep','protection','mixer','applicator','support','quality','staging','mixing','access','protection_zones','utilities','hazards','work_sequence','notes') or jsonb_typeof(v)<>'string' or length(v #>> '{}')>1000 then raise exception 'Invalid site plan field.' using errcode='22023'; end if;
  end loop;
  insert into private.production_sites(job_id) values(p_job_id) on conflict do nothing;
  select * into s from private.production_sites where job_id=p_job_id for update;
  if s.plan_saved_at is distinct from p_expected_at then raise exception 'Site changed elsewhere. Refresh before saving.' using errcode='40001'; end if;
  update private.production_sites set plan=p_plan,plan_saved_at=clock_timestamp(),updated_at=clock_timestamp(),updated_by=auth.uid() where job_id=p_job_id returning * into s;
  return to_jsonb(s);
end; $$;
create function private.production_check_item(p_job_id uuid,p_item text,p_done boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.production_sites%rowtype; person text;
begin
  perform private.production_require();
  if p_done is null or p_item is null or p_item not in ('arrival','scope','photos','roles','staging','mixing','access','utilities','ppe','sds','silica','barriers','mask_edges','cover_surfaces','walkways','splash','tape_inspect','substrate','moisture','grind','repair','clean','prep_release','batch','coat','flakes','topcoat','cure','inspect','remove_mask','waste','handoff','checkout') then raise exception 'Unknown checklist item.' using errcode='22023'; end if;
  select coalesce(nullif(full_name,''),email,'Staff') into person from public.profiles where id=auth.uid();
  insert into private.production_sites(job_id) values(p_job_id) on conflict do nothing;
  update private.production_sites
    set checklist=case when p_done then jsonb_set(checklist,array[p_item],jsonb_build_object('done',true,'by',person,'at',clock_timestamp()),true) else checklist-p_item end,
        updated_at=clock_timestamp(),updated_by=auth.uid()
    where job_id=p_job_id returning * into s;
  return to_jsonb(s);
end; $$;
create function private.production_check_in(p_job_id uuid,p_crew_size int,p_note text) returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.jobs%rowtype; s private.production_shifts%rowtype; person text;
begin
  perform private.production_require();
  if p_crew_size is null or p_crew_size not between 1 and 100 or length(coalesce(p_note,''))>1000 then raise exception 'Invalid crew size or note.' using errcode='22023'; end if;
  select * into j from public.jobs where id=p_job_id and status<>'archived';
  if not found then raise exception 'Choose an active job.' using errcode='22023'; end if;
  select coalesce(nullif(full_name,''),email,'Staff') into person from public.profiles where id=auth.uid();
  insert into private.production_shifts(job_id,job_number,job_label,recorder,recorder_label,crew_size,arrival_note)
    values(j.id,j.job_number,j.customer_label,auth.uid(),person,p_crew_size,coalesce(p_note,'')) returning * into s;
  return to_jsonb(s);
exception when unique_violation then raise exception 'You already have an open check-in. Check out first.' using errcode='23505';
end; $$;
create function private.production_check_out(p_shift_id uuid,p_note text) returns jsonb language plpgsql security definer set search_path='' as $$
declare r text:=private.production_require(); s private.production_shifts%rowtype;
begin
  if length(coalesce(p_note,''))>1000 then raise exception 'Note too long.' using errcode='22023'; end if;
  select * into s from private.production_shifts where id=p_shift_id for update;
  if not found or (s.recorder is distinct from auth.uid() and r not in ('admin','owner')) then raise exception 'Not allowed to check out this entry.' using errcode='42501'; end if;
  if s.checked_out_at is not null then raise exception 'Already checked out.' using errcode='22023'; end if;
  if exists(select 1 from private.production_timers t where t.recorder=s.recorder and t.job_id=s.job_id and t.status<>'completed') then raise exception 'Finish any open work timer for this job before checking out.' using errcode='22023'; end if;
  update private.production_shifts set checked_out_at=clock_timestamp(),departure_note=coalesce(p_note,''),ended_by=auth.uid() where id=p_shift_id returning * into s;
  return to_jsonb(s);
end; $$;
create function private.production_start(p_job_id uuid,p_task text,p_area text,p_crew_size int,p_planned numeric,p_sqft numeric,p_note text) returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.jobs%rowtype; t private.production_timers%rowtype; person text; ts timestamptz:=clock_timestamp();
begin
  perform private.production_require();
  if p_task is null or p_task not in ('site_setup','masking','grinding','edge_grinding','vacuuming','repair','moisture','primer','basecoat','mixing','metallic','flake','topcoat','buffing','cleanup','inspection','other') or p_crew_size is null or p_crew_size not between 1 and 100 or length(coalesce(p_area,''))>120 or length(coalesce(p_note,''))>1000 or (p_planned is not null and (p_planned<0 or p_planned>10000)) or (p_sqft is not null and (p_sqft<0 or p_sqft>10000000)) then raise exception 'Invalid timer details.' using errcode='22023'; end if;
  select * into j from public.jobs where id=p_job_id and status<>'archived';
  if not found then raise exception 'Choose an active job.' using errcode='22023'; end if;
  select coalesce(nullif(full_name,''),email,'Staff') into person from public.profiles where id=auth.uid();
  insert into private.production_timers(job_id,job_number,job_label,recorder,recorder_label,task,area,crew_size,planned_person_hours,square_feet,note,started_at,running_since,status,updated_by)
    values(j.id,j.job_number,j.customer_label,auth.uid(),person,p_task,coalesce(p_area,''),p_crew_size,p_planned,p_sqft,coalesce(p_note,''),ts,ts,'running',auth.uid()) returning * into t;
  return to_jsonb(t);
exception when unique_violation then raise exception 'You already have an open timer. Finish it before starting another.' using errcode='23505';
end; $$;
create function private.production_timer_action(p_id uuid,p_action text,p_sqft numeric default null,p_note text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare r text:=private.production_require(); t private.production_timers%rowtype; ts timestamptz; secs bigint;
begin
  select * into t from private.production_timers where id=p_id for update;
  if not found or (t.recorder is distinct from auth.uid() and r not in ('admin','owner')) then raise exception 'Not allowed to control this timer.' using errcode='42501'; end if;
  if p_action is null or p_action not in ('pause','resume','finish') or (p_action='pause' and t.status<>'running') or (p_action='resume' and t.status<>'paused') or t.status='completed' then raise exception 'Timer changed. Refresh and try again.' using errcode='22023'; end if;
  if p_sqft is not null and (p_sqft<0 or p_sqft>10000000) or length(coalesce(p_note,''))>1000 then raise exception 'Invalid finish details.' using errcode='22023'; end if;
  ts:=clock_timestamp();
  secs:=t.elapsed_seconds+case when t.status='running' then greatest(0,floor(extract(epoch from ts-t.running_since)))::bigint else 0 end;
  update private.production_timers set elapsed_seconds=secs,
    status=case p_action when 'pause' then 'paused' when 'resume' then 'running' else 'completed' end,
    running_since=case when p_action='resume' then ts else null end,
    finished_at=case when p_action='finish' then ts else null end,
    square_feet=case when p_action='finish' then coalesce(p_sqft,square_feet) else square_feet end,
    note=case when p_action='finish' then coalesce(p_note,note) else note end,
    updated_at=ts,updated_by=auth.uid()
  where id=p_id returning * into t;
  return to_jsonb(t);
end; $$;
create function private.production_admin_accounts() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.production_admin_required();
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'email',p.email,'name',p.full_name,'active',p.active,'base_role',p.role,
    'role',case when p.role='owner' and a.access_role='admin' then 'admin' when p.role='owner' then 'owner' when a.access_role='manager' then 'manager' else 'employee' end,
    'last_sign_in_at',u.last_sign_in_at,'manager_granted',coalesce(a.access_role='manager',false),'created_at',p.created_at)
    order by p.email) from public.profiles p left join auth.users u on u.id=p.id left join private.production_access a on a.user_id=p.id),'[]'::jsonb);
end; $$;
create function private.production_set_manager(p_user_id uuid,p_enabled boolean) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.production_admin_required();
  if p_enabled is null or not exists(select 1 from public.profiles where id=p_user_id and role='employee') then raise exception 'Manager access can only be changed for employee accounts.' using errcode='22023'; end if;
  if p_enabled then
    insert into private.production_access(user_id,access_role,updated_by) values(p_user_id,'manager',auth.uid())
    on conflict(user_id) do update set access_role='manager',updated_at=now(),updated_by=auth.uid() where private.production_access.access_role<>'admin';
  else
    delete from private.production_access where user_id=p_user_id and access_role='manager';
  end if;
  insert into private.production_access_audit(user_id,enabled,actor) values(p_user_id,p_enabled,auth.uid());
end; $$;
-- The exposed RPCs are security invokers; all privileged helpers live in the non-exposed private schema.
create function public.production_role() returns text language sql stable set search_path='' as $$ select private.production_role() $$;
create function public.production_dashboard() returns jsonb language sql stable set search_path='' as $$ select private.production_dashboard() $$;
create function public.production_get_site(p_job_id uuid) returns jsonb language sql stable set search_path='' as $$ select private.production_get_site(p_job_id) $$;
create function public.production_save_plan(p_job_id uuid,p_plan jsonb,p_expected_at timestamptz) returns jsonb language sql set search_path='' as $$ select private.production_save_plan(p_job_id,p_plan,p_expected_at) $$;
create function public.production_check_item(p_job_id uuid,p_item text,p_done boolean) returns jsonb language sql set search_path='' as $$ select private.production_check_item(p_job_id,p_item,p_done) $$;
create function public.production_check_in(p_job_id uuid,p_crew_size int,p_note text) returns jsonb language sql set search_path='' as $$ select private.production_check_in(p_job_id,p_crew_size,p_note) $$;
create function public.production_check_out(p_shift_id uuid,p_note text) returns jsonb language sql set search_path='' as $$ select private.production_check_out(p_shift_id,p_note) $$;
create function public.production_start(p_job_id uuid,p_task text,p_area text,p_crew_size int,p_planned numeric,p_sqft numeric,p_note text) returns jsonb language sql set search_path='' as $$ select private.production_start(p_job_id,p_task,p_area,p_crew_size,p_planned,p_sqft,p_note) $$;
create function public.production_timer_action(p_id uuid,p_action text,p_sqft numeric default null,p_note text default null) returns jsonb language sql set search_path='' as $$ select private.production_timer_action(p_id,p_action,p_sqft,p_note) $$;
create function public.production_admin_accounts() returns jsonb language sql stable set search_path='' as $$ select private.production_admin_accounts() $$;
create function public.production_set_manager(p_user_id uuid,p_enabled boolean) returns void language sql set search_path='' as $$ select private.production_set_manager(p_user_id,p_enabled) $$;
-- Explicit function grants, including the PUBLIC default EXECUTE privilege.
do $$
declare f record;
begin
  for f in select n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) as args from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('private','public') and left(p.proname,11)='production_' loop
    execute format('revoke all on function %I.%I(%s) from public,anon,authenticated',f.nspname,f.proname,f.args);
    if f.proname not in ('production_require','production_admin_required','production_protect_admin') then execute format('grant execute on function %I.%I(%s) to authenticated',f.nspname,f.proname,f.args); end if;
  end loop;
end; $$;
grant usage on schema private to authenticated;
