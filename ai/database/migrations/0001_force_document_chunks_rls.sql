-- Row-level security also applies to the table owner, as a second guard.
-- The service never connects as the owner; it uses a role with row access only.
ALTER TABLE "document_chunks" FORCE ROW LEVEL SECURITY;
