-- User Story #974: Aadhaar, PAN, Passport and Voter ID are captured as number only
-- (no file upload), so employee_documents.document_url can be empty for them.
ALTER TABLE public.employee_documents
  ALTER COLUMN document_url DROP NOT NULL;
