-- Create assessment_attempts table
--
-- One row per assignee per assessment ("attempt"). Previously `assessments` held
-- the current assignee AND the submitted answers/status/score on the same row, so
-- reassigning an assessment to a different employee only ever changed who it was
-- assigned to - the new assignee inherited the previous assignee's answers/status/
-- score because there was nowhere else for them to live. This table gives every
-- assignment its own submission record: reassignment closes out the current attempt
-- (preserved as history, `is_current = false`) and gives the new assignee either a
-- fresh attempt, or - if they held this assessment before (A -> B -> A) - their own
-- prior attempt reactivated, so they see their own previous submission rather than
-- losing it a second time. See reassign_assessment_attempt() for that logic.
--
-- `assessments` keeps mirrored `assigned_to`/`status` columns in lockstep with the
-- current attempt so existing RLS policies, list filters, and the realtime
-- subscription on `assessments` (see 20260112081552_update_realtime_assessment.sql)
-- keep working unmodified. The submission content itself (answers, score, comments,
-- attachments, completion/closure/rework fields) lives exclusively here from now on.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'assessment_attempts'
  ) THEN
    CREATE TABLE public.assessment_attempts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      assessment_id uuid NOT NULL,
      client_id uuid,
      assigned_to uuid,
      assigned_by uuid,
      assigned_at timestamptz NOT NULL DEFAULT now(),
      is_current boolean NOT NULL DEFAULT true,
      status text NOT NULL DEFAULT 'New',
      answers jsonb DEFAULT '[]'::jsonb,
      score integer,
      submit_comment text,
      submit_attachment jsonb,
      completed_by uuid,
      completed_on timestamptz,
      closure_comments text,
      closure_attachment jsonb,
      rework_comments text,
      rework_attachments jsonb,
      is_reworked boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT assessment_attempts_status_check CHECK (
        status = ANY (ARRAY['New'::text, 'Draft'::text, 'In Progress'::text, 'Submitted'::text, 'Completed'::text])
      )
    );

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'assessments') THEN
      ALTER TABLE public.assessment_attempts
        ADD CONSTRAINT assessment_attempts_assessment_id_fkey
        FOREIGN KEY (assessment_id) REFERENCES public.assessments(id) ON DELETE CASCADE;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'clients') THEN
      ALTER TABLE public.assessment_attempts
        ADD CONSTRAINT assessment_attempts_client_id_fkey
        FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'employees') THEN
      ALTER TABLE public.assessment_attempts
        ADD CONSTRAINT assessment_attempts_assigned_to_fkey
        FOREIGN KEY (assigned_to) REFERENCES public.employees(id) ON DELETE CASCADE;

      ALTER TABLE public.assessment_attempts
        ADD CONSTRAINT assessment_attempts_assigned_by_fkey
        FOREIGN KEY (assigned_by) REFERENCES public.employees(id) ON DELETE SET NULL;

      ALTER TABLE public.assessment_attempts
        ADD CONSTRAINT assessment_attempts_completed_by_fkey
        FOREIGN KEY (completed_by) REFERENCES public.employees(id) ON DELETE CASCADE;
    END IF;

    -- Exactly one current attempt per assessment.
    CREATE UNIQUE INDEX idx_assessment_attempts_one_current
      ON public.assessment_attempts (assessment_id)
      WHERE is_current;

    CREATE INDEX idx_assessment_attempts_assessment_id ON public.assessment_attempts USING btree (assessment_id);
    CREATE INDEX idx_assessment_attempts_assigned_to ON public.assessment_attempts USING btree (assigned_to);
    CREATE INDEX idx_assessment_attempts_client_id ON public.assessment_attempts USING btree (client_id);
  END IF;
END $$;

-- Backfill: give every existing assessment its first (current) attempt, copying
-- the submission data that today lives on the assessments row itself. Uses
-- `assigned_by = created_by` as the best available guess for who made the
-- original assignment, since that information isn't tracked separately today.
INSERT INTO public.assessment_attempts (
  assessment_id, client_id, assigned_to, assigned_by, assigned_at, is_current,
  status, answers, score, submit_comment, submit_attachment,
  completed_by, completed_on, closure_comments, closure_attachment,
  rework_comments, rework_attachments, is_reworked, created_at, updated_at
)
SELECT
  a.id, a.client_id, a.assigned_to, a.created_by, a.created_at, true,
  a.status, COALESCE(a.answers, '[]'::jsonb), a.score, a.submit_comment, a.submit_attachment,
  a.completed_by, a.completed_on, a.closure_comments, a.closure_attachment,
  a.rework_comments, a.rework_attachments, COALESCE(a.is_reworked, false), a.created_at, a.updated_at
FROM public.assessments a
WHERE NOT EXISTS (
  SELECT 1 FROM public.assessment_attempts att WHERE att.assessment_id = a.id
);
