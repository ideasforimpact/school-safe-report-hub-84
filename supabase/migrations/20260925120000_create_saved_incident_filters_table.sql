-- Create saved_incident_filters table
-- Shared saved filter presets for the Incidents list — every employee under
-- a client sees and can apply the same client-wide list, but only the
-- employee who created a given filter (created_by, FK -> employees.id) may
-- edit or delete it. Every read/write goes through the
-- saved-filters-management edge function, which scopes queries explicitly
-- by clientId (list/apply) and additionally by created_by (edit/delete), so
-- there is no separate user_id column here.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'saved_incident_filters'
  ) THEN
    CREATE TABLE public.saved_incident_filters (
      id uuid DEFAULT gen_random_uuid() NOT NULL,
      client_id uuid NOT NULL,
      created_by uuid NOT NULL,
      name text NOT NULL,
      filters jsonb DEFAULT '{}'::jsonb NOT NULL,
      created_at timestamptz DEFAULT now() NOT NULL,
      updated_at timestamptz DEFAULT now() NOT NULL,
      CONSTRAINT saved_incident_filters_pkey PRIMARY KEY (id)
    );

    COMMENT ON TABLE public.saved_incident_filters IS 'Shared, per-client saved filter presets for the incidents list';
  END IF;
END $$;

-- Foreign keys
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='clients')
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='saved_incident_filters_client_id_fkey') THEN
    ALTER TABLE public.saved_incident_filters
      ADD CONSTRAINT saved_incident_filters_client_id_fkey
      FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='employees')
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='saved_incident_filters_created_by_fkey') THEN
    ALTER TABLE public.saved_incident_filters
      ADD CONSTRAINT saved_incident_filters_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES public.employees(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS idx_saved_incident_filters_client_id ON public.saved_incident_filters (client_id);
CREATE INDEX IF NOT EXISTS idx_saved_incident_filters_created_by ON public.saved_incident_filters (created_by);

-- No two saved filters under the same client can share a name (case-insensitive),
-- regardless of who created them — backs the duplicate-name rejection in the
-- edge function, which now checks client-wide, not per-creator.
DROP INDEX IF EXISTS public.uq_saved_incident_filters_owner_name;
CREATE UNIQUE INDEX IF NOT EXISTS uq_saved_incident_filters_client_name
  ON public.saved_incident_filters (client_id, lower(name));

-- Keep updated_at current on every UPDATE
DROP TRIGGER IF EXISTS set_saved_incident_filters_updated_at ON public.saved_incident_filters;
CREATE TRIGGER set_saved_incident_filters_updated_at
  BEFORE UPDATE ON public.saved_incident_filters
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================
-- RLS Policies for saved_incident_filters
-- Defense-in-depth only: all app traffic goes through the
-- saved-filters-management edge function (service-role client, scoped
-- explicitly by clientId), which never relies on these policies for
-- authorization. They exist in case anything ever queries this table
-- directly with the anon/authenticated key.
-- ============================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'saved_incident_filters'
  ) THEN
    ALTER TABLE public.saved_incident_filters ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Allow authentication function access" ON public.saved_incident_filters;
    BEGIN
      CREATE POLICY "Allow authentication function access" ON public.saved_incident_filters
      FOR SELECT USING (
        current_setting('role'::text) = 'authenticated'::text
        OR current_setting('role'::text) = 'anon'::text
        OR current_setting('role'::text) = 'postgres'::text
      );
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN OTHERS THEN NULL; END;

    -- The list is shared per client (view/apply), but edit/delete stay
    -- restricted to whoever created that particular filter.
    DROP POLICY IF EXISTS "Employees can view their own saved filters" ON public.saved_incident_filters;
    DROP POLICY IF EXISTS "Employees can view saved filters for their client" ON public.saved_incident_filters;
    BEGIN
      CREATE POLICY "Employees can view saved filters for their client" ON public.saved_incident_filters
      FOR SELECT USING (
        auth.uid() IS NOT NULL
        AND (
          client_id = public.get_current_user_client_id()
          OR public.is_current_user_backoffice_admin() = true
        )
      );
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN OTHERS THEN NULL; END;

    DROP POLICY IF EXISTS "Employees can insert their own saved filters" ON public.saved_incident_filters;
    DROP POLICY IF EXISTS "Employees can insert saved filters for their client" ON public.saved_incident_filters;
    BEGIN
      CREATE POLICY "Employees can insert saved filters for their client" ON public.saved_incident_filters
      FOR INSERT WITH CHECK (
        auth.uid() IS NOT NULL
        AND client_id = public.get_current_user_client_id()
      );
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN OTHERS THEN NULL; END;

    DROP POLICY IF EXISTS "Employees can update their own saved filters" ON public.saved_incident_filters;
    DROP POLICY IF EXISTS "Employees can update saved filters for their client" ON public.saved_incident_filters;
    BEGIN
      CREATE POLICY "Employees can update their own saved filters" ON public.saved_incident_filters
      FOR UPDATE USING (
        auth.uid() IS NOT NULL
        AND client_id = public.get_current_user_client_id()
        AND created_by = (SELECT id FROM public.employees WHERE employees.user_id = auth.uid() LIMIT 1)
      );
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN OTHERS THEN NULL; END;

    DROP POLICY IF EXISTS "Employees can delete their own saved filters" ON public.saved_incident_filters;
    DROP POLICY IF EXISTS "Employees can delete saved filters for their client" ON public.saved_incident_filters;
    BEGIN
      CREATE POLICY "Employees can delete their own saved filters" ON public.saved_incident_filters
      FOR DELETE USING (
        auth.uid() IS NOT NULL
        AND client_id = public.get_current_user_client_id()
        AND created_by = (SELECT id FROM public.employees WHERE employees.user_id = auth.uid() LIMIT 1)
      );
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN OTHERS THEN NULL; END;
  END IF;
END $$;
