-- reassign_assessment_attempt: atomically hand an assessment off to a new assignee.
--
-- Closing out the current attempt, giving the new assignee their attempt, and
-- mirroring assigned_to/status back onto assessments needs to happen as one unit -
-- if the edge function did these as separate round trips and the middle one failed,
-- the assessment could be left with zero "current" attempts (breaking every read
-- that joins on assessment_attempts.is_current) or a stale assignee on assessments.
-- Wrapping it in a single PL/pgSQL function gives that atomicity via the function's
-- own implicit transaction: any exception rolls back everything it did.
--
-- If the new assignee already had an attempt on this assessment before (e.g. it
-- was A -> B -> A: A submits, it's reassigned to B, then reassigned back to A),
-- that prior attempt is reactivated instead of starting a blank one - A should see
-- their own previous submission again, not lose it a second time. A genuinely new
-- assignee (someone who has never held this assessment) still always starts blank.

CREATE OR REPLACE FUNCTION public.reassign_assessment_attempt(
  p_assessment_id uuid,
  p_client_id uuid,
  p_assigned_to uuid,
  p_assigned_by uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_existing_id uuid;
  v_new_status text;
BEGIN
  -- Close out whoever currently holds the assessment - their answers/status/score
  -- stay on their own attempt row as history, untouched.
  UPDATE public.assessment_attempts
  SET is_current = false, updated_at = now()
  WHERE assessment_id = p_assessment_id AND is_current = true;

  -- Does the new assignee already have an attempt of their own on this
  -- assessment (from an earlier stint)? Resume the most recent one rather than
  -- inserting a fresh blank row over it.
  SELECT id, status INTO v_existing_id, v_new_status
  FROM public.assessment_attempts
  WHERE assessment_id = p_assessment_id AND assigned_to = p_assigned_to AND is_current = false
  ORDER BY updated_at DESC
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.assessment_attempts
    SET is_current = true, assigned_by = p_assigned_by, assigned_at = now(), updated_at = now()
    WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.assessment_attempts (
      assessment_id, client_id, assigned_to, assigned_by, is_current, status, answers
    ) VALUES (
      p_assessment_id, p_client_id, p_assigned_to, p_assigned_by, true, 'New', '[]'::jsonb
    );
    v_new_status := 'New';
  END IF;

  UPDATE public.assessments
  SET assigned_to = p_assigned_to, status = v_new_status, updated_at = now()
  WHERE id = p_assessment_id AND client_id = p_client_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.reassign_assessment_attempt(uuid, uuid, uuid, uuid) TO service_role;
