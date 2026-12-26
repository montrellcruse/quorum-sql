-- Discard restores approved history, so only the existing submission and
-- review procedures may publish approved snapshots through the app.
DROP POLICY IF EXISTS "Reserve approved history inserts for the workflow" ON public.query_history;
CREATE POLICY "Reserve approved history inserts for the workflow"
ON public.query_history AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (status <> 'approved');

DROP POLICY IF EXISTS "Reserve approved history updates for the workflow" ON public.query_history;
CREATE POLICY "Reserve approved history updates for the workflow"
ON public.query_history AS RESTRICTIVE FOR UPDATE TO authenticated
USING (status <> 'approved') WITH CHECK (status <> 'approved');

CREATE OR REPLACE FUNCTION public.change_query_draft(
  _query_id uuid, _action text, _history_id uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
-- Restore the caller's status guard on return, including exceptional exits.
SET app.bypass_status_check = 'true'
AS $$
DECLARE
  _actor uuid := auth.uid();
  _email text;
  _role public.app_role;
  _query public.sql_queries%ROWTYPE;
  _version public.query_history%ROWTYPE;
BEGIN
  IF _actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF _action IS NULL OR _action NOT IN ('start', 'discard', 'revert')
     OR (_action = 'revert') <> (_history_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid draft action' USING ERRCODE = '22023';
  END IF;

  -- Acquire membership before the query, matching draft submission.
  SELECT m.role, lower(btrim(u.email)) INTO _role, _email
  FROM public.sql_queries q
  JOIN public.team_members m ON m.team_id = q.team_id
  JOIN auth.users u ON u.id = m.user_id
  WHERE q.id = _query_id AND m.user_id = _actor
  FOR SHARE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Query not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO _query FROM public.sql_queries WHERE id = _query_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Query not found' USING ERRCODE = 'P0002';
  END IF;
  IF (_action = 'start' AND _query.status <> 'approved')
     OR (_action = 'discard' AND _query.status <> 'draft')
     OR (_action = 'revert' AND _query.status NOT IN ('approved', 'draft', 'rejected')) THEN
    RAISE EXCEPTION 'Draft action conflicts with current query status' USING ERRCODE = '22023';
  END IF;

  -- Resolve the snapshot under the lock, independent of the UI history limit.
  SELECT * INTO _version FROM public.query_history
  WHERE query_id = _query_id AND status = 'approved'
    AND (_history_id IS NULL OR id = _history_id)
  ORDER BY created_at DESC, id DESC LIMIT 1 FOR SHARE;

  IF _action = 'start' THEN
    IF _version.sql_content IS DISTINCT FROM _query.sql_content THEN
      RAISE EXCEPTION 'No matching approved version to restore' USING ERRCODE = '22023';
    END IF;
    UPDATE public.sql_queries SET status = 'draft' WHERE id = _query_id;
    RETURN 'draft';
  END IF;

  IF _action = 'revert' THEN
    IF _version.id IS NULL THEN
      RAISE EXCEPTION 'Approved version not found' USING ERRCODE = 'P0002';
    END IF;
    IF nullif(_email, '') IS NULL THEN
      RAISE EXCEPTION 'User email required' USING ERRCODE = '42501';
    END IF;
    UPDATE public.sql_queries
    SET status = 'draft', sql_content = _version.sql_content, last_modified_by_email = _email
    WHERE id = _query_id;
    RETURN 'draft';
  END IF;

  IF _version.id IS NOT NULL THEN
    UPDATE public.sql_queries
    SET status = 'approved', sql_content = _version.sql_content,
        last_modified_by_email = _version.modified_by_email
    WHERE id = _query_id;
    RETURN 'approved';
  END IF;

  -- Discarding a draft that has never been approved removes the query.
  -- Match the existing owner/admin delete policy even in a definer function.
  IF _query.user_id <> _actor AND _role <> 'admin' THEN
    RAISE EXCEPTION 'Only the owner or an admin can remove a draft' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.sql_queries WHERE id = _query_id;
  RETURN 'deleted';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.change_query_draft(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_query_draft(uuid, text, uuid) TO authenticated;
