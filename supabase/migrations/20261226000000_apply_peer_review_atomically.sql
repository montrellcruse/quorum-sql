-- Both providers decide the same pending revision. The public overloads below
-- retain their signatures, including the legacy history-only calls.
CREATE OR REPLACE FUNCTION public.apply_query_review(
  _query_id uuid, _history_id uuid, _actor_id uuid, _approve boolean
)
RETURNS json
LANGUAGE plpgsql
SET search_path = ''
-- Function-local settings restore the caller's value on return or error.
SET app.bypass_status_check = 'true'
AS $$
DECLARE
  _actor_email text;
  _query public.sql_queries%ROWTYPE;
  _history public.query_history%ROWTYPE;
  _quota integer;
  _votes integer;
BEGIN
  IF _actor_id IS NULL OR _actor_id IS DISTINCT FROM auth.uid() THEN
    RETURN json_build_object('success', false, 'error', 'Unauthorized', 'code', 'forbidden');
  END IF;

  -- Lock the membership before the query, as draft submission does.
  SELECT lower(btrim(u.email)) INTO _actor_email
  FROM public.sql_queries q
  JOIN public.team_members m ON m.team_id = q.team_id
  JOIN auth.users u ON u.id = m.user_id
  WHERE q.id = _query_id AND m.user_id = _actor_id
  FOR SHARE OF m;
  IF nullif(_actor_email, '') IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Query unavailable', 'code', 'forbidden');
  END IF;

  -- Serialize decisions before checking the current revision or counting votes.
  SELECT * INTO _query FROM public.sql_queries WHERE id = _query_id FOR UPDATE;
  IF NOT FOUND OR _query.status <> 'pending_approval' THEN
    RETURN json_build_object('success', false, 'error', 'Query is not pending approval');
  END IF;

  SELECT * INTO _history FROM public.query_history
  WHERE query_id = _query_id ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR _history.id IS DISTINCT FROM _history_id
     OR _history.status <> 'pending_approval' OR _history.sql_content <> _query.sql_content THEN
    RETURN json_build_object('success', false, 'error', 'Revision changed. Refresh before reviewing.');
  END IF;
  IF lower(btrim(_history.modified_by_email)) = _actor_email
     OR lower(btrim(_query.last_modified_by_email)) = _actor_email THEN
    RETURN json_build_object('success', false, 'error', 'Cannot review changes you submitted', 'code', 'forbidden');
  END IF;

  IF NOT _approve THEN
    UPDATE public.sql_queries SET status = 'draft' WHERE id = _query_id;
    UPDATE public.query_history SET status = 'rejected' WHERE id = _history_id;
    DELETE FROM public.query_approvals WHERE query_history_id = _history_id;
    RETURN json_build_object('success', true, 'message', 'Query rejected successfully');
  END IF;

  SELECT approval_quota INTO _quota FROM public.teams WHERE id = _query.team_id;
  INSERT INTO public.query_approvals (query_history_id, user_id) VALUES (_history_id, _actor_id)
  ON CONFLICT (query_history_id, user_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'You have already approved this query');
  END IF;

  SELECT count(*) INTO _votes FROM public.query_approvals WHERE query_history_id = _history_id;
  IF _votes >= _quota THEN
    UPDATE public.sql_queries SET status = 'approved' WHERE id = _query_id;
    UPDATE public.query_history SET status = 'approved' WHERE id = _history_id;
  END IF;
  RETURN json_build_object(
    'success', true, 'approved', _votes >= _quota, 'approval_count', _votes, 'approval_quota', _quota,
    'message', CASE WHEN _votes >= _quota THEN 'Query fully approved' ELSE 'Approval recorded' END
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apply_query_review(uuid, uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.approve_query_with_quota(
  _query_id uuid, _query_history_id uuid, _approver_user_id uuid
)
RETURNS json LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.apply_query_review(_query_id, _query_history_id, _approver_user_id, true);
$$;

CREATE OR REPLACE FUNCTION public.reject_query_with_authorization(
  _query_id uuid, _query_history_id uuid, _rejecter_user_id uuid
)
RETURNS json LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.apply_query_review(_query_id, _query_history_id, _rejecter_user_id, false);
$$;

-- Older clients expect a void result and an exception on refusal. Derive the
-- reviewer identity from the session even when an email is supplied.
CREATE OR REPLACE FUNCTION public.approve_query_with_quota(
  _history_id uuid, _approver_id uuid, _approver_email text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _result json;
BEGIN
  _result := public.approve_query_with_quota(
    (SELECT query_id FROM public.query_history WHERE id = _history_id), _history_id, _approver_id
  );
  IF _result->>'success' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION '%', _result->>'error';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_query_with_authorization(
  _history_id uuid, _rejecter_id uuid, _reason text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _result json;
BEGIN
  _result := public.reject_query_with_authorization(
    (SELECT query_id FROM public.query_history WHERE id = _history_id), _history_id, _rejecter_id
  );
  IF _result->>'success' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION '%', _result->>'error';
  END IF;
END;
$$;
