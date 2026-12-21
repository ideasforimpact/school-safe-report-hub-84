-- RLS policies + realtime for assessment_attempts table
--
-- Written exclusively by the assessment edge functions (create-assessment,
-- save-assessment-draft, reassign-assessment) using the service-role key, which
-- bypasses RLS - so only SELECT policies are needed here, mirroring the pattern
-- used for vehicle_certificate_renewals
-- (20260824090100_policies_vehicle_certificate_renewals.sql). Access mirrors the
-- existing assessments policies (20251110122500_policies_assessments.sql): a user
-- can see an attempt if they can see its parent assessment - i.e. they're in the
-- same client, they created the assessment, or they're the attempt's assignee.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'assessment_attempts'
  ) THEN
    ALTER TABLE public.assessment_attempts ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Users can view assessment attempts from their client or involvement" ON public.assessment_attempts;
    BEGIN
      CREATE POLICY "Users can view assessment attempts from their client or involvement" ON public.assessment_attempts
      FOR SELECT USING (
        auth.uid() IS NOT NULL AND (
          client_id = public.get_current_user_client_id()
          OR assigned_to IN (SELECT employees.id FROM public.employees WHERE employees.user_id = auth.uid())
          OR EXISTS (
            SELECT 1 FROM public.assessments a
            WHERE a.id = assessment_attempts.assessment_id AND a.created_by = auth.uid()
          )
          OR public.is_current_user_backoffice_admin() = true
        )
      );
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN OTHERS THEN NULL; END;
  END IF;
END $$;

-- Add to the realtime publication so a future "attempt history" UI can subscribe
-- directly, same pattern as assessments itself (20260112081552_update_realtime_assessment.sql).
-- Not required for the reassignment fix - the mirrored assigned_to/status columns
-- on assessments keep the existing AssessmentsTable realtime subscription working
-- as-is - but keeps this table consistent with its parent for future use.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'assessment_attempts'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.assessment_attempts;
  END IF;
END $$;
