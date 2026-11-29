# Projeto

- Nome oficial: **Cartzy** (app.cartzy.com.br). "OrderZap"/"orderzap-v2" é nome legado: não usar em código, telas ou docs novos.
- Stack atual: **Vite + React + TypeScript + Supabase + Tailwind + shadcn-ui**. Back-end = Supabase (Postgres com RLS, Auth, Storage, Edge Functions em Deno, pg_cron, pg_net). Não existe Node/Express nem Next.js neste repositório.
- Front publicado pelo Lovable; banco e Edge Functions no projeto Supabase hxtbsieodbtzgcvvkeqx.
- Validar mudanças com `npm run build` e `node --test tests/*.test.mjs`. Documentos em docs/legado/ descrevem a arquitetura antiga e não valem para o código atual.

# Architecture rules

- Generate new-company admin passwords with browser Web Crypto; retain them only in transient form/welcome state and never persist them in tenant credentials, because authentication provisioning owns password storage.

- Export membership status uses complete per-phone/per-group event history and failed group JIDs, independently of report date/campaign filters; unavailable participant lists never imply an empty group.

- Attribute Fluxo de Envio membership events in the database insert trigger with locked, single-use clicks; campaign metrics use event campaign_id rather than mutable group links to avoid double counting shared groups.

- Keep recurring payment links isolated in their own Empresas dialog and edge function, reusing protected server-side super_admin authorization; existing company management and subscription flows must remain unchanged.
- Resolve order Mercado Pago credentials through the shared active-tenant token helper, failing closed without a token; platform subscription credentials remain separate to prevent cross-store payment routing.- Company pre-registration approval lives in the tenant-onboarding edge function; admin login provisioning is shared via _shared/tenant-onboarding.ts with create-tenant-admin so login-hijack protections stay identical, and the full password is never persisted.

- Platform affiliate program uses platform_affiliate* tables (never the Loja da Live `affiliates` table or legacy referral_*); commission rules (idempotency, months limit, hold, cancel, payout) live in SECURITY DEFINER SQL functions called by pagarme-subscription-webhook and the admin UI, so every path applies the same rules.
- Affiliate leads are registered only through platform_lead_register (60-day first-wins lock) and booked via the affiliate-booking edge function; slot uniqueness is a DB unique index, and shared Pagar.me recurring-link payments are attributed in SQL (platform_pagarme_payment) so webhook and manual linking share one path.
- Platform affiliates have profile role `affiliate` with no tenant; App routing confines them to /afiliado and public pages, and the affiliate dashboard reads its own session directly because the global auth context can lag right after login.
- Self-service signup lives in the public self-signup edge function (rate limit, honeypot, min fill time); tenants stay inactive with tenants.signup_status until payment, and activation happens in SQL (platform_signup_activate, called from platform_payment_attribute) so webhook and manual payment linking activate identically; the welcome WhatsApp never includes the password.
- Correios CWS label batches generate/download each label through the service-role-only SQL function correios_rotulo (one label at a time, resuming via returned receipts across browser rounds), because the same Correios label requests sent from edge functions stay stuck and end in PPN-295 while database-originated ones succeed.
- Live order launching for Instagram and TikTok is one Live page parameterized by platform (same order grouping by phone/day/LIVE); public checkout lookup by @ resolves the registered customer server-side in public-checkout-orders and returns neither her phone nor saved data, because an @ is easy to guess.
- TikTok live automation: a local reader (tiktok-live-reader, tiktok-live-connector) posts comments to the tiktok-live-comment edge function, authenticated by a per-tenant key in tiktok_live_settings; orders reuse carts/orders (event_type TIKTOK_LIVE) and WhatsApp goes out through the send_whatsapp_on_item_added trigger. Unregistered @ orders use customer_phone '@tiktok:<user>' (never the Instagram '@user' form) and are linked on signup by tiktok_register_customer (via the rate-limited tiktok-register function); an already-registered @ never has its phone replaced from the public page; unclaimed reservations expire in tiktok_expire_pending (cron).
- Loja da Live photo zoom is a self-contained lightbox (src/pages/live/ImageLightbox.tsx with pure math in src/lib/zoom-math.ts) rendered at the shop root, outside the variant sheet, so zoom gestures never touch cart, variant or checkout state.
- Every payment gateway (current or new) returns the customer to /pagamento/retorno built by supabase/functions/_shared/payment-return.ts (status, tenant, live=1, order). That page only displays status: payment confirmation is exclusively the gateway webhook, never the browser.
