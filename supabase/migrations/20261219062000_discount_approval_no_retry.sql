-- Extra-discount RPCs must not raise SQLSTATE 40001 for ordinary approval states.
-- PostgREST treats 40001 (serialization_failure) as retryable and can loop until
-- the gateway times out. quote-job then maps that timeout to bad_request, which
-- hides Owner Approve/Reject on Step 5 even though a pending row exists.
-- These functions now return structured {ok:false, code, error} for pending,
-- rejected, stale, consumed, cross-estimate, conflict, and tamper outcomes.
-- request_extra_discount reuses an identical pending row for the same requester.

create or replace function private.request_extra_discount(
  p_estimate_id uuid,
  p_revision text,
  p_tier text,
  p_before_total numeric,
  p_amount numeric,
  p_percent numeric,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_amount numeric(12,2);
  v_before numeric(12,2);
  v_after numeric(12,2);
  v_existing public.discount_approvals%rowtype;
begin
  if not private.is_active_staff() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not private.user_can_access_job(auth.uid(), p_estimate_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_estimate_id is null or coalesce(p_revision,'') = '' or coalesce(p_tier,'') = '' then
    raise exception 'Estimate, revision, and tier are required' using errcode = '22023';
  end if;
  if coalesce(p_reason,'') = '' then
    raise exception 'A reason is required' using errcode = '22023';
  end if;
  v_before := round(p_before_total, 2);
  if v_before is null or v_before <= 0 then
    raise exception 'A positive selling total is required' using errcode = '22023';
  end if;
  if (p_amount is null) = (p_percent is null) then
    raise exception 'Send either an amount or a percent' using errcode = '22023';
  end if;
  if p_percent is not null then
    if p_percent <= 0 or p_percent >= 100 then
      raise exception 'Percent must be greater than 0 and less than 100' using errcode = '22023';
    end if;
    v_amount := round(v_before * p_percent / 100, 2);
  else
    v_amount := round(p_amount, 2);
  end if;
  if v_amount is null or v_amount <= 0 or v_amount >= v_before then
    raise exception 'Reduction must leave a selling total above zero' using errcode = '22023';
  end if;
  v_after := round(v_before - v_amount, 2);

  -- Serialize identical clicks from the same requester on this estimate.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_estimate_id::text || ':' || auth.uid()::text, 0)
  );

  select * into v_existing
    from public.discount_approvals
   where estimate_id = p_estimate_id
     and requester_id = auth.uid()
     and revision = p_revision
     and tier = p_tier
     and amount = v_amount
     and status = 'pending'
   order by requested_at asc, id asc
   limit 1
   for update;
  if found then
    return jsonb_build_object(
      'ok', true, 'reused', true,
      'id', v_existing.id, 'status', 'pending', 'amount', v_existing.amount,
      'beforeTotal', v_existing.before_total, 'afterTotal', v_existing.after_total,
      'tier', v_existing.tier, 'estimateId', v_existing.estimate_id
    );
  end if;

  insert into public.discount_approvals (
    estimate_id, revision, tier, before_total, after_total, amount, percent, reason, requester_id, status
  ) values (
    p_estimate_id, p_revision, p_tier, v_before, v_after, v_amount, p_percent, left(p_reason, 500), auth.uid(), 'pending'
  ) returning id into v_id;
  return jsonb_build_object(
    'ok', true, 'reused', false,
    'id', v_id, 'status', 'pending', 'amount', v_amount, 'beforeTotal', v_before, 'afterTotal', v_after, 'tier', p_tier, 'estimateId', p_estimate_id
  );
end;
$$;

create or replace function private.decide_extra_discount(
  p_id uuid,
  p_decision text,
  p_amount numeric,
  p_low_margin_exception boolean,
  p_owner_note text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.discount_approvals%rowtype;
begin
  if not private.is_owner() then
    raise exception 'Only the owner can approve or reject an extra discount' using errcode = '42501';
  end if;
  select * into v from public.discount_approvals where id = p_id for update;
  if not found then
    raise exception 'Approval request was not found' using errcode = 'P0002';
  end if;
  if v.status <> 'pending' then
    return jsonb_build_object(
      'ok', false, 'code', 'conflict', 'error', 'This request is no longer pending',
      'id', p_id, 'status', v.status, 'amount', v.amount, 'estimateId', v.estimate_id, 'tier', v.tier
    );
  end if;
  if p_amount is not null and round(p_amount, 2) <> v.amount then
    return jsonb_build_object(
      'ok', false, 'code', 'tamper', 'error', 'The approved amount cannot be changed',
      'id', p_id, 'status', v.status, 'amount', v.amount, 'estimateId', v.estimate_id, 'tier', v.tier
    );
  end if;
  if p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;
  update public.discount_approvals set
    status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
    owner_id = auth.uid(),
    decided_at = now(),
    owner_note = left(coalesce(p_owner_note,''), 500),
    low_margin_exception = (p_decision = 'approve' and coalesce(p_low_margin_exception, false))
  where id = p_id and status = 'pending';
  return jsonb_build_object(
    'ok', true, 'id', p_id,
    'status', case when p_decision = 'approve' then 'approved' else 'rejected' end,
    'amount', v.amount, 'estimateId', v.estimate_id, 'tier', v.tier
  );
end;
$$;

create or replace function private.bind_extra_discount(
  p_id uuid,
  p_estimate_id uuid,
  p_revision text,
  p_tier text,
  p_before_total numeric,
  p_consume boolean,
  p_mark_stale boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.discount_approvals%rowtype;
  v_before numeric(12,2);
begin
  if not private.is_active_staff() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not private.user_can_access_job(auth.uid(), p_estimate_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v from public.discount_approvals where id = p_id for update;
  if not found then
    raise exception 'Approval request was not found' using errcode = 'P0002';
  end if;
  if v.status = 'pending' then
    return jsonb_build_object(
      'ok', false, 'code', 'pending', 'error', 'A pending request does not reduce the customer price',
      'id', v.id, 'status', v.status, 'amount', v.amount, 'beforeTotal', v.before_total, 'afterTotal', v.after_total,
      'estimateId', v.estimate_id, 'tier', v.tier
    );
  end if;
  if v.status = 'rejected' then
    return jsonb_build_object(
      'ok', false, 'code', 'rejected', 'error', 'A rejected request does not reduce the customer price',
      'id', v.id, 'status', v.status, 'amount', v.amount, 'beforeTotal', v.before_total, 'afterTotal', v.after_total,
      'estimateId', v.estimate_id, 'tier', v.tier
    );
  end if;
  if v.status = 'consumed' then
    return jsonb_build_object(
      'ok', false, 'code', 'replay', 'error', 'This approval was already applied',
      'id', v.id, 'status', v.status, 'amount', v.amount, 'beforeTotal', v.before_total, 'afterTotal', v.after_total,
      'estimateId', v.estimate_id, 'tier', v.tier
    );
  end if;
  if v.status = 'stale' then
    return jsonb_build_object(
      'ok', false, 'code', 'stale_approval', 'error', 'This approval is stale',
      'id', v.id, 'status', v.status, 'amount', v.amount, 'beforeTotal', v.before_total, 'afterTotal', v.after_total,
      'estimateId', v.estimate_id, 'tier', v.tier
    );
  end if;
  if v.status <> 'approved' then
    return jsonb_build_object(
      'ok', false, 'code', 'conflict', 'error', 'This approval cannot be applied',
      'id', v.id, 'status', v.status, 'amount', v.amount, 'beforeTotal', v.before_total, 'afterTotal', v.after_total,
      'estimateId', v.estimate_id, 'tier', v.tier
    );
  end if;
  if v.estimate_id <> p_estimate_id then
    return jsonb_build_object(
      'ok', false, 'code', 'cross_estimate', 'error', 'This approval belongs to a different estimate',
      'id', v.id, 'status', v.status, 'amount', v.amount, 'beforeTotal', v.before_total, 'afterTotal', v.after_total,
      'estimateId', v.estimate_id, 'tier', v.tier
    );
  end if;
  v_before := round(p_before_total, 2);
  if v.tier <> coalesce(p_tier,'') or v.revision <> coalesce(p_revision,'') or v.before_total <> v_before then
    if coalesce(p_mark_stale, false) or coalesce(p_consume, false) then
      update public.discount_approvals set status = 'stale' where id = p_id and status = 'approved';
    end if;
    return jsonb_build_object(
      'ok', false, 'code', 'stale_approval', 'error', 'The estimate changed after approval',
      'id', v.id, 'status', case when coalesce(p_mark_stale, false) or coalesce(p_consume, false) then 'stale' else v.status end,
      'amount', v.amount, 'beforeTotal', v.before_total, 'afterTotal', v.after_total,
      'estimateId', v.estimate_id, 'tier', v.tier
    );
  end if;
  if coalesce(p_consume, false) then
    update public.discount_approvals
      set status = 'consumed', applied_at = now()
      where id = p_id and status = 'approved';
    if not found then
      return jsonb_build_object(
        'ok', false, 'code', 'replay', 'error', 'This approval was already applied',
        'id', v.id, 'status', 'consumed', 'amount', v.amount, 'beforeTotal', v.before_total, 'afterTotal', v.after_total,
        'estimateId', v.estimate_id, 'tier', v.tier
      );
    end if;
  end if;
  return jsonb_build_object(
    'ok', true,
    'id', v.id, 'status', case when coalesce(p_consume, false) then 'consumed' else 'approved' end,
    'amount', v.amount, 'beforeTotal', v.before_total, 'afterTotal', v.after_total,
    'estimateId', v.estimate_id, 'tier', v.tier
  );
end;
$$;

revoke all on function private.request_extra_discount(uuid,text,text,numeric,numeric,numeric,text) from public, anon, service_role;
revoke all on function private.decide_extra_discount(uuid,text,numeric,boolean,text) from public, anon, service_role;
revoke all on function private.bind_extra_discount(uuid,uuid,text,text,numeric,boolean,boolean) from public, anon, service_role;
grant execute on function private.request_extra_discount(uuid,text,text,numeric,numeric,numeric,text) to authenticated;
grant execute on function private.decide_extra_discount(uuid,text,numeric,boolean,text) to authenticated;
grant execute on function private.bind_extra_discount(uuid,uuid,text,text,numeric,boolean,boolean) to authenticated;
