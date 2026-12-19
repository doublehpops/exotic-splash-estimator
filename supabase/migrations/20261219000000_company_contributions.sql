CREATE OR REPLACE FUNCTION private.customer_safe_snapshot(s jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when s is null or jsonb_typeof(s) <> 'object' then null else jsonb_strip_nulls(jsonb_build_object(
    'schema', 1,
    'contribution', case when s #>> '{contribution,mode}' in ('materials','partial','full') then jsonb_build_object(
      'mode', s #>> '{contribution,mode}', 'original', s #> '{contribution,original}',
      'credit', s #> '{contribution,credit}', 'subtotal', s #> '{contribution,subtotal}',
      'label', left(s #>> '{contribution,label}', 160)) else null end,
    'business', jsonb_build_object(
        'name', s #>> '{business,name}', 'address', s #>> '{business,address}',
        'phone', s #>> '{business,phone}', 'email', s #>> '{business,email}'),
    'document', jsonb_build_object(
        'type', case when s #>> '{document,type}' = 'invoice' then 'invoice' else 'estimate' end,
        'number', s #>> '{document,number}', 'date', s #>> '{document,date}'),
    'customer', jsonb_build_object(
        'name', s #>> '{customer,name}', 'company', s #>> '{customer,company}',
        'address', s #>> '{customer,address}'),
    'project', jsonb_build_object(
        'catalog', s #> '{project,catalog}', 'type', s #>> '{project,type}',
        'package', s #>> '{project,package}', 'itemCount', s #> '{project,itemCount}',
        'sqft', s #> '{project,sqft}'),
    'lines', private.customer_safe_lines(s -> 'lines'),
    'catalogStarting', private.customer_safe_lines(s -> 'catalogStarting'),
    'catalogAdjustments', private.customer_safe_lines(s -> 'catalogAdjustments'),
    'scope', (select coalesce(jsonb_agg(jsonb_build_object(
                 'name', a ->> 'name', 'sqft', a -> 'sqft', 'description', a ->> 'description',
                 'grip', a -> 'grip', 'topcoat', a -> 'topcoat', 'moisture', a -> 'moisture',
                 'color', a ->> 'color', 'flakeBlend', a ->> 'flakeBlend')), '[]'::jsonb)
                from jsonb_array_elements(case when jsonb_typeof(s -> 'scope') = 'array' then s -> 'scope' else '[]'::jsonb end) a),
    'prepNotes', (select coalesce(jsonb_agg(to_jsonb(left(p #>> '{}', 600))), '[]'::jsonb)
                    from jsonb_array_elements(case when jsonb_typeof(s -> 'prepNotes') = 'array' then s -> 'prepNotes' else '[]'::jsonb end) p),
    'totals', jsonb_build_object(
        'base', s #> '{totals,base}', 'adjustment', s #> '{totals,adjustment}',
        'minimum', s #> '{totals,minimum}', 'discount', s #> '{totals,discount}',
        'subtotal', s #> '{totals,subtotal}', 'taxPct', s #> '{totals,taxPct}',
        'salesTax', s #> '{totals,salesTax}', 'total', s #> '{totals,total}',
        'perSqft', s #> '{totals,perSqft}'),
    'selected', jsonb_build_object(
        'key', s #>> '{selected,key}', 'label', s #>> '{selected,label}', 'short', s #>> '{selected,short}',
        'rate', s #> '{selected,rate}', 'payments', private.customer_safe_payments(s #> '{selected,payments}')),
    'options', (select coalesce(jsonb_agg(jsonb_build_object(
                  'key', o ->> 'key', 'label', o ->> 'label', 'rate', o -> 'rate', 'total', o -> 'total',
                  'savings', o -> 'savings', 'savingsPct', o -> 'savingsPct',
                  'payments', private.customer_safe_payments(o -> 'payments'))), '[]'::jsonb)
                  from jsonb_array_elements(case when jsonb_typeof(s -> 'options') = 'array' then s -> 'options' else '[]'::jsonb end) o),
    'showOptions', s -> 'showOptions',
    'addOn', jsonb_build_object('included', s #> '{addOn,included}', 'label', s #>> '{addOn,label}', 'rate', s #> '{addOn,rate}'),
    'allocation', jsonb_build_object(
        'materials', s #> '{allocation,materials}', 'labor', s #> '{allocation,labor}',
        'other', s #> '{allocation,other}', 'subtotal', s #> '{allocation,subtotal}',
        'salesTax', s #> '{allocation,salesTax}', 'total', s #> '{allocation,total}'),
    'quoteReady', coalesce((s ->> 'quoteReady')::boolean, false),
    'quoteStatus', s ->> 'quoteStatus',
    'pendingReasons', (select coalesce(jsonb_agg(to_jsonb(left(r #>> '{}', 300))), '[]'::jsonb)
                         from jsonb_array_elements(case when jsonb_typeof(s -> 'pendingReasons') = 'array' then s -> 'pendingReasons' else '[]'::jsonb end) r),
    'priceNotes', left(s ->> 'priceNotes', 4000),
    'terms', left(s ->> 'terms', 8000),
    'jobNotes', left(s ->> 'jobNotes', 8000)
  )) end
$function$
;

-- Owner-only report of issued estimates, not realized donations or tax deductions.
create or replace function public.owner_contribution_report(p_year integer)
returns table(job_id uuid, quote_id uuid, issued_at timestamptz, document_number text, category text,
  contribution_type text, standard_value numeric, contribution_credit numeric, customer_total numeric,
  estimated_internal_cost numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_owner() then raise exception 'Owner only' using errcode='42501'; end if;
  return query
  with issued as (
    select distinct on (q.job_id) q.*, es.created_at as issued
    from public.job_quotes q join public.estimate_shares es on es.quote_id=q.id
    where es.revoked_at is null and extract(year from es.created_at at time zone 'America/Chicago')=p_year
    order by q.job_id,es.created_at desc,es.id desc
  )
  select q.job_id,q.id,q.issued,q.customer_snapshot #>> '{document,number}',
    q.staff_snapshot #>> '{contribution,reason}',q.customer_snapshot #>> '{contribution,mode}',
    (q.customer_snapshot #>> '{contribution,original}')::numeric,
    (q.customer_snapshot #>> '{contribution,credit}')::numeric,q.total,
    (i.internal ->> 'cost')::numeric
  from issued q left join public.job_quote_internal i on i.quote_id=q.id
  where q.customer_snapshot ? 'contribution'
  order by q.issued desc;
end; $$;
revoke all on function public.owner_contribution_report(integer) from public, anon, authenticated;
grant execute on function public.owner_contribution_report(integer) to authenticated;

-- Internal actual expense records are independent of waived selling prices.
create table public.company_contribution_expenses (
  quote_id uuid primary key references public.job_quotes(id) on delete cascade,
  actual_expenses numeric(12,2) not null check (actual_expenses >= 0),
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.company_contribution_expenses enable row level security;
revoke all on public.company_contribution_expenses from public, anon, authenticated;
grant select on public.company_contribution_expenses to authenticated;
create policy company_contribution_expenses_owner on public.company_contribution_expenses for select to authenticated using (private.is_owner());

create or replace function public.owner_set_contribution_expenses(p_quote_id uuid,p_actual_expenses numeric)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.is_owner() then raise exception 'Owner only' using errcode='42501'; end if;
  if p_actual_expenses is null or p_actual_expenses < 0 or p_actual_expenses > 9999999999.99
     or p_actual_expenses = 'NaN'::numeric then raise exception 'Invalid actual expenses' using errcode='22023'; end if;
  if not exists (select 1 from public.job_quotes q where q.id=p_quote_id and q.customer_snapshot ? 'contribution')
    then raise exception 'Contribution quote not found' using errcode='P0002'; end if;
  insert into public.company_contribution_expenses(quote_id,actual_expenses,updated_by)
  values(p_quote_id,round(p_actual_expenses,2),auth.uid())
  on conflict (quote_id) do update set actual_expenses=excluded.actual_expenses,updated_by=excluded.updated_by,updated_at=now();
end; $$;
revoke all on function public.owner_set_contribution_expenses(uuid,numeric) from public,anon,authenticated;
grant execute on function public.owner_set_contribution_expenses(uuid,numeric) to authenticated;
