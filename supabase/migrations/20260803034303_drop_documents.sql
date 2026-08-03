-- The documents feature (originally MVP item 5) was cut from scope on
-- 2026-08-02 — it will not be built. The table never had a UI, a store, or a
-- storage bucket behind it, but it did carry a live INSERT policy: dead attack
-- surface with no feature attached.
--
-- The policies and constraint would drop with the table anyway; dropping them
-- explicitly keeps the name-by-name replay in scripts/check-schema-sync.mjs
-- accurate.
drop policy "members can view documents" on documents;
drop policy "members can upload documents" on documents;
alter table documents drop constraint documents_file_name_length;
drop table documents;
