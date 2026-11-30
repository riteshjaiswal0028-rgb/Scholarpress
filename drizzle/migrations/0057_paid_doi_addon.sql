-- 0057: a DOI is a paid extra (default 200 INR). Without it the article is published without a DOI and is not eligible for DOI registration.
-- The DOI service product already exists (DOI_METADATA); it only needs an INR price.
insert into public.product_prices(product_id, currency, amount_minor)
select id, 'INR', 20000 from public.products where code = 'DOI_METADATA'
on conflict (product_id, currency) do nothing;

alter table public.papers   add column if not exists doi_eligible boolean not null default false;
alter table public.payments add column if not exists doi_addon_minor integer not null default 0 check (doi_addon_minor >= 0);

-- Papers that already exist when this starts keep the old behaviour (they were promised a DOI); only new submissions follow the paid-extra rule.
update public.papers set doi_eligible = true where doi_eligible = false;
