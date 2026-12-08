-- Bulk import of earlier files (tools/bulk-import.mjs → Settings › Bulk import).
-- Turnover from a Profit and Loss is tagged with its import, so Undo removes only that; typed turnover has no tag.
ALTER TABLE monthly_figures ADD COLUMN turnover_source TEXT;
-- 1 when the import created the client, so Undo can remove a client it added (if nothing else was added since).
ALTER TABLE import_log ADD COLUMN created_client INTEGER NOT NULL DEFAULT 0;
