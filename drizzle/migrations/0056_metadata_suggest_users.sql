-- 0056: AI extraction of title, abstract, keywords and references from the uploaded file.
-- Founders and administrators always have it. This switch lets an administrator allow every signed-in author to use it as well. Off by default.
alter table public.editorial_settings add column if not exists metadata_suggest_users boolean not null default false;
