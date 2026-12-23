# v99: v96 + SCHOLARPRESS.zip patch merged + self-test fixes

Merged the 26-file patch (src/, drizzle/) over scholarly-admin-android-v96 (migrations 0056, 0057; suggest-access admin; paid DOI add-on).

Self-test run 1 (Submission failed) -> 0058_alias_fk_deferred.sql
  papers AFTER INSERT triggers fire by name: zz_register_public_id_alias ran before zz_register_scholarpress_id, so the alias FK was
  checked before the PAPER row existed in identifier_registry. FK is now DEFERRABLE INITIALLY DEFERRED. Verified in a minimal Postgres.
  APPLY 0056, 0057, 0058 to Supabase.

Self-test run 2:
- Double submit: TEST bug. article-selftest-pdf.ts rebuilt the PDF with a new creation time, so the second submit hashed differently
  (IDEMPOTENCY_KEY_REUSED). PDFs are now byte-identical (fixed dates, updateMetadata:false).
- Public PDF 404: TEST bug. The self-test requested /article/<id>.pdf; the real route is /article/<id>/pdf (article_.$scholarpressId.pdf.ts).
- AI screening, groq 404: Groq shut down llama-3.3-70b-versatile on 2026-08-16. Default is now openai/gpt-oss-120b (GROQ_DEFAULT_MODEL), used by
  screening and metadata suggest. Override with GROQ_MODEL.
- AI screening, gemini INVALID_OUTPUT: Gemini 3 thinking tokens ate the 4096 output limit and cut the JSON. callGemini now asks for minimal
  thinking, doubles the output limit, drops thinking on a 400, and falls back to GEMINI_FALLBACK_MODEL on a 404 (same as suggest.server.ts).
- Mail not configured: environment, not code. GMAIL_SENDER must be a valid e-mail and GMAIL_APP_PASSWORD non-empty, on THIS deployment's
  environment (Production), then redeploy. Check /api/public/health -> optional.gmail_mail.

Not run: typecheck/tests (no package registry for installs in the build sandbox). Changed files were syntax-checked only.
Vercel: install = bun install --frozen-lockfile, build = npm run build (vercel.json); clear dashboard overrides, redeploy with cache off.
