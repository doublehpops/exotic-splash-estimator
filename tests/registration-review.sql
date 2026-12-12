-- Run after registration-review.sql in test environment only
begin;
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); manager uuid; u uuid; x jsonb;
begin
select id into strict manager from public.profiles where active and role='owner' limit 1;
insert into private.signup_reviewers values(manager);
foreach u in array array[a,b] loop
insert into auth.users(id,email,email_confirmed_at) values(u,u::text||'@example.invalid',now());
perform set_config('request.jwt.claim.sub',u::text,true);
perform public.registration_portal('apply','{"kind":"contractor","company":"Same","name":"Test","city":"Chicago","state":"IL","position":"Owner","phone":"3125550100","consent":"yes"}');
begin perform public.registration_portal('list'); raise exception 'unexpected admin'; exception when others then if sqlerrm<>'Approver access required' then raise; end if; end;
perform set_config('request.jwt.claim.sub',manager::text,true);
perform public.registration_portal('approved','{}',u);
perform set_config('request.jwt.claim.sub',u::text,true);
if public.contractor_drafts()<>'[]'::jsonb then raise exception 'company overlap'; end if;
x:=public.contractor_drafts('sample',100,6);
if (x->0->>'total')::numeric<>600 then raise exception 'total'; end if;
begin update public.profiles set active=true where id=u; raise exception 'unexpected activation'; exception when others then if sqlerrm not like 'Review the application%' then raise; end if; end;
end loop;
u:=gen_random_uuid();
insert into auth.users(id,email,email_confirmed_at) values(u,u::text||'@example.invalid',now());
perform set_config('request.jwt.claim.sub',u::text,true);
perform public.registration_portal('apply','{"kind":"staff","company":"ES","name":"Test","city":"Chicago","state":"IL","position":"Owner","phone":"3125550100","consent":"yes"}');
perform set_config('request.jwt.claim.sub',manager::text,true);
perform public.registration_portal('approved','{}',u);
if not exists(select from public.profiles where id=u and active and role='employee') then raise exception 'staff approval failed'; end if;
end $$; select 'checks passed' as outcome;
rollback;