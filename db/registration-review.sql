-- Existing Exotic Splash v7 installation. Set app.primary_admin_email locally in the installation transaction. The verified account UUID is stored.
create table private.signup_reviewers(id uuid primary key references public.profiles on delete restrict, principal boolean default null unique check(principal is true or principal is null));
do $$ declare account uuid;
begin
select u.id into strict account from auth.users u join public.profiles p on p.id=u.id where lower(u.email)=lower(current_setting('app.primary_admin_email')) and u.email_confirmed_at is not null and p.active and p.role='owner';
insert into private.signup_reviewers values(account,true);
end $$;
create table private.admin_history(actor uuid, action text, target uuid, at timestamptz default now());
revoke all on private.admin_history from public,anon,authenticated;
create table private.contractor_companies(id uuid primary key default gen_random_uuid(), company text not null, rate numeric check(rate>0 and rate<=100000));
insert into private.contractor_companies(company) values('Exotic Splash Epoxy');
create table private.join_requests(
 applicant uuid primary key references public.profiles on delete cascade,
 kind text not null check(kind in ('staff','contractor')), details jsonb not null,
 submitted timestamptz default now(), decision text default 'pending' check(decision in ('pending','approved','declined')),
 reviewer uuid, reviewed timestamptz, company_id uuid references private.contractor_companies);
revoke all on private.signup_reviewers,private.contractor_companies,private.join_requests from public,anon,authenticated;

create table private.members(
 uid uuid primary key references public.profiles on delete restrict,
 org uuid not null references private.contractor_companies,
 level text not null check(level in ('owner','manager','employee')), enabled boolean not null default true);
create table private.company_estimates(
 id uuid primary key default gen_random_uuid(), org uuid not null references private.contractor_companies,
 intake uuid not null references public.profiles, customer text not null, contact text not null,
 sqft numeric not null, rate numeric not null, discount numeric not null default 0,
 decision text not null default 'standard', decided_by uuid, created_at timestamptz default now());
revoke all on private.members,private.company_estimates from public,anon,authenticated;
create function private.check_join_access() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.active and exists(select from private.join_requests where applicant=new.id ) then
 raise exception 'Review the application first. Contractors cannot join the internal workspace.'; end if;
 return new;
end $$;
create trigger protect_internal before update on public.profiles for each row execute function private.check_join_access();

create function public.registration_portal(op text, form jsonb default '{}', target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); req private.join_requests; admin boolean; field text; cid uuid; enabled boolean;
begin
 if not exists(select from auth.users where id=me and email_confirmed_at is not null) then raise exception 'Verify your email first.'; end if;
 select exists(select from private.signup_reviewers r where r.id=me) into admin;
 if op='status' then
 select * into req from private.join_requests where applicant=me;
 return jsonb_build_object('reviewer',admin,'primaryAdmin',exists(select from private.signup_reviewers where id=me and principal),'org',(select org from private.members where uid=me and members.enabled),'decision',req.decision,'kind',req.kind,'company',req.details->>'company','active',(select active from public.profiles where id=me));
 elsif op='apply' then
 select active into strict enabled from public.profiles where id=me for update;
 if enabled or jsonb_typeof(form) is distinct from 'object' or octet_length(form::text)>4000 then raise exception 'Invalid application'; end if;
 foreach field in array array['name','phone','company','city','state','position','kind'] loop
 if jsonb_typeof(form->field) is distinct from 'string' or length(trim(form->>field)) not between 1 and 120 then raise exception 'Check %',field; end if; end loop;
 if form->>'phone' !~ '^[+() 0-9.-]{7,25}$' or form->>'consent' is distinct from 'yes' then raise exception 'Check phone and consent'; end if;
 insert into private.join_requests(applicant,kind,details) values(me,form->>'kind',form);
 update public.profiles set full_name=trim(form->>'name') where id=me;
 return 'true';
 end if;
 if not admin then raise exception 'Approver access required'; end if;
 if op in ('admins','grant_admin','remove_admin','transfer') then
 perform 1 from private.signup_reviewers where id=me and principal for update;
 if not found then raise exception 'Primary admin only'; end if;
 if op='admins' then return (select jsonb_agg(jsonb_build_object('email',email,'id',r.id,'primary',principal)) from private.signup_reviewers r join auth.users u on u.id=r.id); end if;
 if op='grant_admin' then
 select u.id into strict target from auth.users u join public.profiles p on p.id=u.id where lower(u.email)=lower(trim(form->>'email')) and u.email_confirmed_at is not null and (p.active or exists(select from private.members where uid=u.id and members.enabled));
 insert into private.signup_reviewers(id) values(target);
 else
 perform 1 from private.signup_reviewers where id=target and principal is null for update;
 if not found then raise exception 'Select another admin'; end if;
 if op='remove_admin' then delete from private.signup_reviewers where id=target;
 else update private.signup_reviewers set principal=null where id=me;
 update private.signup_reviewers set principal=true where id=target; end if;
 end if;
 insert into private.admin_history(actor,action,target) values(me,op,target);
 return 'true';
 end if;
 if op='list' then return coalesce((select jsonb_agg(jsonb_build_object('id',j.applicant,'email',u.email,'details',j.details,'submitted',j.submitted,'decision',j.decision) order by j.submitted desc) from private.join_requests j join auth.users u on u.id=j.applicant),'[]'); end if;
 if op is null or op not in ('approved','declined') then raise exception 'Invalid decision'; end if;
 select active into strict enabled from public.profiles where id=target for update;
 select * into strict req from private.join_requests where applicant=target and decision='pending' for update;
 if enabled or target=me then raise exception 'Invalid target'; end if;
 if op='approved' and req.kind='contractor' then
 insert into private.contractor_companies(company) values(req.details->>'company') returning id into cid;
 end if;
 update private.join_requests set decision=op,reviewed=now(),reviewer=me,company_id=cid where applicant=target;
 if cid is not null then insert into private.members values(target,cid,'owner',true); end if;
 return 'true';
end $$;
revoke all on function public.registration_portal(text,jsonb,uuid) from public,anon;
grant execute on function public.registration_portal(text,jsonb,uuid) to authenticated;

create function public.company_workspace(op text, org_id uuid default null, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); lvl text; c private.contractor_companies; person uuid; dest text; amt numeric; area numeric; pct numeric;
begin
 if not exists(select from auth.users where id=me and email_confirmed_at is not null) then raise exception 'Verify email'; end if;
 if exists(select from private.signup_reviewers where id=me) then
 lvl:='admin';
 if op='companies' then return coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',company)) from private.contractor_companies),'[]'); end if;
 end if;
 select * into strict c from private.contractor_companies where id=org_id for update;
 if lvl is null then select level into lvl from private.members where uid=me and org=org_id and enabled; end if;
 if lvl is null then raise exception 'Access denied'; end if;
 if op='view' then
 return jsonb_build_object('role',lvl,'company',c.company,'rate',c.rate,
 'staff',case when lvl<>'employee' then coalesce((select jsonb_agg(jsonb_build_object('id',m.uid,'email',u.email,'role',m.level,'enabled',m.enabled)) from private.members m join auth.users u on u.id=m.uid where m.org=c.id),'[]') end,
 'jobs',coalesce((select jsonb_agg(to_jsonb(j)||jsonb_build_object('total',round(j.sqft*j.rate*(case when j.decision='approved' then 1-j.discount/100 else 1 end),2)) order by created_at desc) from private.company_estimates j where j.org=c.id and (lvl<>'employee' or j.intake=me)),'[]'));
 elsif op='rate' and lvl in ('admin','owner') then
 amt:=round((payload->>'rate')::numeric,2);
 if amt is null or amt not between .01 and 100000 then raise exception 'Invalid rate'; end if;
 update private.contractor_companies set rate=amt where id=c.id;
 elsif op='add' and lvl<>'employee' then
 select u.id into person from auth.users u join private.join_requests r on r.applicant=u.id
 where lower(u.email)=lower(trim(payload->>'email')) and u.email_confirmed_at is not null and r.kind='staff' and r.decision='approved' and r.company_id is null
 and lower(trim(r.details->>'company'))=lower(trim(c.company)) for update of r;
 if person is null then raise exception 'Need an approved staff account with matching company and email'; end if;
 insert into private.members values(person,c.id,'employee',true);
 update private.join_requests set company_id=c.id where applicant=person;
 elsif op='staff' and lvl<>'employee' then
 dest:=payload->>'role';
 if dest is null or dest not in ('manager','employee','disabled') or (lvl='manager' and dest='manager') then raise exception 'Access denied'; end if;
 update private.members set level=case when dest='disabled' then level else dest end, enabled=dest<>'disabled'
 where org=c.id and uid=(payload->>'id')::uuid and uid<>me and level<>'owner' and (lvl<>'manager' or level='employee');
 if not found then raise exception 'Access denied'; end if;
 elsif op='estimate' then
 area:=round((payload->>'sqft')::numeric,2); pct:=coalesce(round((payload->>'discount')::numeric,2),0);
 if c.rate is null then raise exception 'Company owner must set pricing first'; end if;
 if area is null or area not between .01 and 10000000 or pct not between 0 and 100 or
 length(trim(coalesce(payload->>'customer',''))) not between 1 and 120 or length(trim(coalesce(payload->>'contact',''))) not between 1 and 120 then raise exception 'Invalid client, area or discount'; end if;
 insert into private.company_estimates(org,intake,customer,contact,sqft,rate,discount,decision)
 values(c.id,me,trim(payload->>'customer'),trim(payload->>'contact'),area,c.rate,pct,case when pct>0 then 'pending' else 'standard' end);
 elsif op in ('approved','declined') and lvl<>'employee' then
 update private.company_estimates set decision=op,decided_by=me where org=c.id and id=(payload->>'id')::uuid and decision='pending';
 if not found then raise exception 'No pending discount'; end if;
 else raise exception 'Access denied'; end if;
 return 'true';
end $$;
revoke all on function public.company_workspace(text,uuid,jsonb) from public,anon;
grant execute on function public.company_workspace(text,uuid,jsonb) to authenticated;