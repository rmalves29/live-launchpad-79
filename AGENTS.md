# Projeto

- Nome oficial: **Cartzy** (app.cartzy.com.br). "OrderZap"/"orderzap-v2" é nome legado: não usar em código, telas ou docs novos.
- Stack atual: **Vite + React + TypeScript + Supabase + Tailwind + shadcn-ui**. Back-end = Supabase (Postgres com RLS, Auth, Storage, Edge Functions em Deno, pg_cron, pg_net). Não existe Node/Express nem Next.js neste repositório.
- Front publicado pelo Lovable; banco e Edge Functions no projeto Supabase hxtbsieodbtzgcvvkeqx.
- Validar mudanças com `npm run build` e `node --test tests/*.test.mjs`. Documentos em docs/legado/ descrevem a arquitetura antiga e não valem para o código atual.
- Mapa do sistema (onde fica cada coisa): `docs/mapa-do-sistema.md`. Consulte antes de criar função, tela ou regra nova.

# Regras contra a colcha de retalhos

1. **Um dono por assunto.** Antes de escrever código novo, procure no mapa (`docs/mapa-do-sistema.md`) a área e a função que já cuidam do assunto e mude ali. Não crie uma segunda versão (`-v2`, `-novo`, cópia da tela) de algo que já existe.
2. **Dinheiro só num lugar.** Cupom, promoção, desconto do Pix, frete e rateio entre pedidos são calculados apenas em `supabase/functions/_shared/regras-pedido.ts`, `cobranca-pedidos.ts`, `order-totals.ts` e `pix-discount.ts`. As telas mostram o valor que o servidor devolve (`checkout-resumo`, `live-shop`) e nunca mandam desconto para ser confiado: o servidor sempre recalcula.
3. **Pagamento confirmado só pelo aviso do gateway** (webhook). Todo gateway novo usa `_shared/payment-provider.ts` (ordem InfinitePay > Pagar.me > Mercado Pago) e volta para `/pagamento/retorno` via `_shared/payment-return.ts`. Nenhuma loja usa gateway de outra loja ou da plataforma.
4. **WhatsApp só pelas portas que existem.** Mensagens de pedido saem pelas funções `zapi-send-*` e pelos gatilhos do banco, que respeitam a pausa anti-bloqueio. Não chame a Z-API ou a uazapi direto de um lugar novo; use `_shared/uazapi-api.ts`. Chamadas internas (banco → função, função → função) levam a chave `x-cartzy-internal-key`.
5. **Código compartilhado fica em `_shared/`.** Uma função nunca importa arquivo da pasta de outra função (isso quebra a publicação).
6. **Nada temporário em produção.** Funções de teste, diagnóstico ou "tmp" não ficam publicadas; se precisar, apague depois de usar.
7. **Mudança em dinheiro, checkout, Loja da Live ou integração vem com teste** em `tests/` e passa no CI antes de ir para a `main`. A Loja da Live tem layout fixo: confira com `tests/visual`.
8. **Banco só por migração** nova em `supabase/migrations/`, escrita para poder rodar de novo sem erro (`if not exists`). Nunca apagar `fe_group_events`.
9. **Integração nova de frete ou ERP** segue o mesmo formato das que já existem na área (cotar, etiqueta, rastreio; produtos, pedidos, estoque) e o estoque do ERP precisa atualizar o Cartzy sozinho.
10. **Avisos ao Rafael não vão por WhatsApp.** Alerta de sistema vai para o sininho (`system_alerts`).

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
- Mercado Pago and Melhor Envio one-click connection (OAuth) lives in provider-oauth / provider-oauth-callback / provider-oauth-refresh with pure rules in _shared/provider-oauth.ts. One Cartzy app per service (secrets MP_OAUTH_CLIENT_ID/SECRET, ME_CLIENT_ID/SECRET); the per-store token goes into the same access_token field the pasted token uses, so payments and shipping code never branch on how the store connected. The callback trusts only the single-use state row (provider_oauth_states), never a tenant from the URL.
- Event raffles (Live > Sorteios) are drawn only by the SQL function sorteio_evento_sortear (access check, eligibility re-validation, uniform pick, idempotent by request_id, one atomic insert); event_raffle_draws is read-only to tenants via RLS and the browser never picks or writes a winner, so history cannot be forged. Removing a draw is a soft delete only through sorteio_evento_excluir (deleted_at/deleted_by, same access check); lists and the "exclude already drawn" rule ignore deleted rows, and rows are never physically deleted, so removals stay auditable.

- Mass billing (WhatsApp > Cobrança) recipient rules are pure functions in src/lib/cobranca-destinatarios.ts (event-type groups, cancelled/no-phone exclusion, per-phone dedup, pre-dispatch revalidation); the screen only queries and applies them, so every live order origin is covered in one place and stays testable.
