-- Existing Exotic Splash v7 installation. Approvers must be explicitly enrolled.
create table private.signup_reviewers(id uuid primary key references public.profiles on delete cascade);
create table private.contractor_companies(id uuid primary key default gen_random_uuid(), company text not null);
create table private.join_requests(
 applicant uuid primary key references public.profiles on delete cascade,
 kind text not null check(kind in ('staff','contractor')), details jsonb not null,
 submitted timestamptz default now(), decision text default 'pending' check(decision in ('pending','approved','declined')),
 reviewer uuid, reviewed timestamptz, company_id uuid unique references private.contractor_companies);
revoke all on private.signup_reviewers,private.contractor_companies,private.join_requests from public,anon,authenticated;

create function private.check_join_access() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.active and exists(select from private.join_requests where applicant=new.id and (kind='contractor' or decision<>'approved')) then
 raise exception 'Review the application first. Contractors cannot join the internal workspace.'; end if;
 return new;
end $$;
create trigger protect_internal before update on public.profiles for each row execute function private.check_join_access();

create function public.registration_portal(op text, form jsonb default '{}', target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); req private.join_requests; admin boolean; field text; cid uuid; enabled boolean;
begin
 if not exists(select from auth.users where id=me and email_confirmed_at is not null) then raise exception 'Verify your email first.'; end if;
 select exists(select from private.signup_reviewers r join public.profiles p on p.id=r.id where r.id=me and p.role='owner' and p.active) into admin;
 if op='status' then
 select * into req from private.join_requests where applicant=me;
 return jsonb_build_object('reviewer',admin,'decision',req.decision,'kind',req.kind,'company',req.details->>'company','active',(select active from public.profiles where id=me));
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
 if op='list' then return coalesce((select jsonb_agg(jsonb_build_object('id',j.applicant,'email',u.email,'details',j.details,'submitted',j.submitted,'decision',j.decision) order by j.submitted desc) from private.join_requests j join auth.users u on u.id=j.applicant),'[]'); end if;
 if op is null or op not in ('approved','declined') then raise exception 'Invalid decision'; end if;
 select active into strict enabled from public.profiles where id=target for update;
 select * into strict req from private.join_requests where applicant=target and decision='pending' for update;
 if enabled or target=me then raise exception 'Invalid target'; end if;
 if op='approved' and req.kind='contractor' then
 insert into private.contractor_companies(company) values(req.details->>'company') returning id into cid;
 end if;
 update private.join_requests set decision=op,reviewed=now(),reviewer=me,company_id=cid where applicant=target;
 if op='approved' and req.kind='staff' then perform public.owner_set_staff_access(target,'employee',true,'Verified staff registration'); end if;
 return 'true';
end $$;
revoke all on function public.registration_portal(text,jsonb,uuid) from public,anon;
grant execute on function public.registration_portal(text,jsonb,uuid) to authenticated;

create table private.company_estimates(
 id uuid primary key default gen_random_uuid(), company_id uuid not null references private.contractor_companies,
 project text not null, sqft numeric not null, rate numeric not null, created_at timestamptz default now());
revoke all on private.company_estimates from public,anon,authenticated;
create function public.contractor_drafts(label text default null, area numeric default null, unit_price numeric default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cid uuid;
begin
 select company_id into cid from private.join_requests where applicant=auth.uid() and decision='approved' and kind='contractor';
 if cid is null then raise exception 'Approved company required'; end if;
 if label is not null then
 if length(trim(label)) not between 1 and 120 or area is null or unit_price is null or area not between 0.01 and 10000000 or unit_price not between 0.01 and 100000 then raise exception 'Check project, area and price'; end if;
 insert into private.company_estimates(company_id,project,sqft,rate) values(cid,trim(label),area,unit_price);
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('project',project,'sqft',sqft,'rate',rate,'total',round(sqft*rate,2)) order by created_at desc) from private.company_estimates where company_id=cid),'[]');
end $$;
revoke all on function public.contractor_drafts(text,numeric,numeric) from public,anon;
grant execute on function public.contractor_drafts(text,numeric,numeric) to authenticated;