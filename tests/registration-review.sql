-- Synthetic fixtures. Test environment only, immediately after installation.
begin;
do $$
declare boss uuid; o uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); u uuid; org uuid; x jsonb; act text;
begin
select id into strict boss from private.signup_reviewers where principal;
foreach u in array array[o,m,e,f] loop
insert into auth.users(id,email,email_confirmed_at) values(u,u::text||'@example.invalid',now());
perform set_config('request.jwt.claim.sub',u::text,true);
perform public.registration_portal('apply','{"kind":"staff","company":"ES","name":"Test","city":"Chicago","state":"IL","position":"Owner","phone":"3125550100","consent":"yes"}'::jsonb||jsonb_build_object('kind',case when u=o then 'contractor' else 'staff' end));
perform set_config('request.jwt.claim.sub',boss::text,true);
perform public.registration_portal('approved','{}',u);
perform set_config('request.jwt.claim.sub',o::text,true);
if u=o then
org:=(public.registration_portal('status')->>'org')::uuid;
perform public.company_workspace('rate',org,'{"rate":6}');
else perform public.company_workspace('add',org,jsonb_build_object('email',u::text||'@example.invalid')); end if;
end loop;
perform public.company_workspace('staff',org,jsonb_build_object('id',m,'role','manager'));
foreach u in array array[e,f] loop
perform set_config('request.jwt.claim.sub',u::text,true);
perform public.company_workspace('estimate',org,jsonb_build_object('customer','A','contact','312','sqft',100,'discount',10,'rate',1,'intake',o));
x:=public.company_workspace('view',org);
if jsonb_array_length(x->'jobs')<>1 or x#>>'{jobs,0,intake}'<>u::text or (x#>>'{jobs,0,total}')::numeric<>600 or x->'staff'<>'null'::jsonb then raise exception 'scope'; end if;
foreach act in array array['approved','rate','staff','add'] loop
begin perform public.company_workspace(act,org,'{}'); raise exception 'unexpected permission'; exception when others then if sqlerrm<>'Access denied' then raise; end if; end;
end loop;
end loop;
perform set_config('request.jwt.claim.sub',m::text,true);
begin perform public.company_workspace('rate',org,'{"rate":1}'); raise exception 'manager rate'; exception when others then if sqlerrm<>'Access denied' then raise; end if; end;
x:=public.company_workspace('view',org);
if jsonb_array_length(x->'jobs')<>2 then raise exception 'manager scope'; end if;
for x in select value from jsonb_array_elements(x->'jobs') loop perform public.company_workspace('approved',org,x); end loop;
if (public.company_workspace('view',org)#>>'{jobs,0,total}')::numeric<>540 then raise exception 'discount'; end if;
perform set_config('request.jwt.claim.sub',boss::text,true);
perform public.registration_portal('grant_admin',jsonb_build_object('email',o::text||'@example.invalid'));
perform set_config('request.jwt.claim.sub',o::text,true);
begin perform public.registration_portal('remove_admin','{}',boss); raise exception 'secondary admin'; exception when others then if sqlerrm<>'Primary admin only' then raise; end if; end;
perform set_config('request.jwt.claim.sub',boss::text,true);
perform public.registration_portal('transfer','{}',o);
perform set_config('request.jwt.claim.sub',o::text,true);
perform public.registration_portal('remove_admin','{}',boss);
perform set_config('request.jwt.claim.sub',m::text,true);
insert into private.contractor_companies(company) values('ES') returning id into org;
begin perform public.company_workspace('view',org); raise exception 'cross-company'; exception when others then if sqlerrm<>'Access denied' then raise; end if; end;
end $$; select 'four role checks passed' as outcome;
rollback;