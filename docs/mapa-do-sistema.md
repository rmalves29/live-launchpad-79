# Mapa do sistema Cartzy

Atualizado em 07/12/2026. Antes de criar uma função, uma tela ou uma regra nova, procure aqui a área certa e use o que
já existe. As regras que valem para qualquer mudança estão em `AGENTS.md` (seção "Regras contra a colcha de retalhos").

- Front: Vite + React + TypeScript, publicado pelo Lovable (`src/`).
- Back: Supabase `hxtbsieodbtzgcvvkeqx` — Postgres com RLS, Edge Functions em Deno (`supabase/functions/`), pg_cron, pg_net.
- Código compartilhado entre funções: `supabase/functions/_shared/`. Uma função **nunca** importa arquivo da pasta de outra.
- Testes: `tests/` (rodam no CI a cada push). Comparação visual da Loja da Live: `tests/visual/`.

---

## 1. Pedidos, checkout e cobrança

| O quê | Onde |
|---|---|
| Regras de dinheiro (cupom, promoção, Pix, rateio por pedido) | `_shared/regras-pedido.ts`, `_shared/cobranca-pedidos.ts`, `_shared/order-totals.ts`, `_shared/pix-discount.ts` |
| Qual gateway cobra (InfinitePay > Pagar.me > Mercado Pago) | `_shared/payment-provider.ts` |
| Volta do pagamento (`/pagamento/retorno`) | `_shared/payment-return.ts` |
| Gerar cobrança | `create-payment` (Mercado Pago e Pagar.me), `create-infinitepay-payment`, `pagarme-create-order` |
| Total que a tela mostra | `checkout-resumo` (mesma conta da cobrança) |
| Confirmação de pagamento (só por aqui, nunca pelo navegador) | `mp-webhook`, `pagarme-webhook`, `infinitepay-webhook` |
| Checkout público | tela `src/pages/pedidos/PublicCheckout.tsx` (`/t/:slug/checkout`); dados: `public-checkout-orders`, `public-checkout-customer-address` |
| Vitrine pública (link da loja) | `storefront-add-to-cart`, `storefront-lookup-by-instagram`, `storefront-resolve-visitor` |
| Pedidos não pagos | `orders-auto-cancel` (cron, a cada minuto) |
| Telas internas | `src/pages/pedidos/` (Index, Manual, Live, TikTokAutomacao) |

## 2. Loja da Live

| O quê | Onde |
|---|---|
| API pública da vitrine da live | `live-shop` |
| Regras da live (kits, preço por quantidade, upsell, selos, prova social, lead) | `_shared/live-*.ts` |
| Promoção "leve X pague Y" na live | `live-shop` + `_shared/regras-pedido.ts` (`product_promotions.apply_live`) |
| Página da afiliada | `affiliate-portal` |
| Tela | `src/pages/live/` — **layout fixo**: qualquer mudança passa pela comparação visual (`tests/visual`) |

## 3. Lives no Instagram e TikTok

- Instagram: `instagram-webhook`, `instagram-sync-live-comments` (cron), `instagram-post-comments`, `instagram-resend-dm`,
  `instagram-simulate-comment`, login `instagram-oauth-url` / `instagram-auth-callback`, `instagram-refresh-tokens` (cron), `instagram-profile-avatar`.
- TikTok: `tiktok-live-comment` (recebe do leitor local), `tiktok-register` (cadastro pelo link da bio).
- Telas: `src/pages/pedidos/Live.tsx` (uma tela para as duas plataformas), `/t/:slug/cadastro-instagram`, `/t/:slug/cadastro-tiktok`.

## 4. WhatsApp

| O quê | Onde |
|---|---|
| Mensagens automáticas de pedido | `zapi-send-item-added` (com a pausa anti-bloqueio de 30 min), `zapi-send-paid-order`, `zapi-send-product-canceled`, `zapi-send-tracking` |
| Mensagem avulsa | `zapi-send-message`, `zapi-proxy` |
| Recebimento | `uazapi-webhook` → `zapi-webhook` |
| Conexões (QR Code) | `uazapi-instance-manager`, `fluxo-ensure-whatsapp` |
| API Oficial da Meta | `whatsapp-official-*` |
| Cobrança por WhatsApp | `cobranca-process` (envia); quem entra na lista: `src/lib/cobranca-destinatarios.ts` (tela `src/pages/whatsapp/Cobranca.tsx`) — filtro Live = `LIVE` + `INSTAGRAM_LIVE`, sem cancelados, uma linha por telefone, revalida pago/cancelado antes de disparar |
| Push no navegador | `push-*` |
| Código compartilhado | `_shared/uazapi-api.ts`, `_shared/anti-block-delay.ts`, `_shared/zapi-phone.ts`, `_shared/consent-v2.ts`, `_shared/live-whatsapp.ts` |
| Gatilhos no banco | `send_whatsapp_on_item_added`, `item_added_flush_tick` (cron), `process_paid_order`, `send_tracking_whatsapp_on_update` — todos mandam a chave interna `x-cartzy-internal-key` |

## 5. Fluxo de Envio (grupos VIP)

- Funções: `fe-*` (grupos, campanhas, agendamentos, automação de retorno, exportação), `sendflow-*` (fila de envios + vigia),
  `fe-spawn-group`, `sorteio-grupos`, `landing-fluxo-signup`.
- Telas: `src/pages/fluxo-envio/`, `src/pages/sendflow/`, `src/pages/sorteio/`.
- Quando o Rafael fala "Sendflow" no Cartzy, é este módulo (não a ferramenta externa).
- Sorteio de eventos (menu Live > Sorteios, `/live-sorteios`): tela `src/pages/sorteio/EventRaffles.tsx` + roleta `EventRaffleModal.tsx`,
  regras de tela em `src/lib/sorteio-evento.ts`. Sons da roleta (Web Audio, sem arquivos) em `src/pages/sorteio/raffle-sound.ts`; confetes (canvas próprio no body, ~5s) em `src/pages/sorteio/raffle-confetti.ts`. Quem sorteia e grava é o banco: funções `sorteio_evento_lista`,
  `sorteio_evento_participantes` e `sorteio_evento_sortear`; histórico na tabela `event_raffle_draws` (só leitura para a loja).
  Excluir um sorteado (lixeira na aba Sorteados) é só pela função `sorteio_evento_excluir`: marca `deleted_at`/`deleted_by`, nunca apaga a linha.
  O `/sorteio` antigo (ponderado por valor e sorteio de grupos) continua separado.

## 6. Frete e etiquetas

| Transportadora | Cotação | Etiqueta / rastreio |
|---|---|---|
| Correios (contrato) | `correios-shipping`, `meuscorreios-shipping` | `correios-labels` (cron de auto-remessa), `process-meus-correios` |
| Melhor Envio | `melhor-envio-shipping` | `melhor-envio-labels`, `melhor-envio-webhook` |
| Mandaê | `mandae-shipping` | `mandae-labels`, `mandae-webhook` (no ar, código ainda fora do repositório) |
| Manda Bem | `mandabem-shipping` | `mandabem-labels` |
| Frenet | `frenet-shipping` | `frenet-labels`, `frenet-webhook`, `frenet-tracking-sync` (cron) |
| SuperFrete | `superfrete-shipping` | `superfrete-labels` |
| Frete Barato | `fretebarato-shipping`, `fretebarato-settings` | — |

Rastreio geral: `tracking-posted-sync` (cron), `sync-tracking-codes` (cron, no ar, código fora do repositório). Cache de cotação: `_shared/shipping-quote-cache.ts`.

## 7. ERP (Bling, Olist, Omie, Bagy)

- Bling: `bling-oauth`, `bling-oauth-callback`, `bling-refresh-tokens` (cron), `bling-webhook` (identifica a loja pela empresa do Bling — `integration_bling.bling_company_id`),
  `bling-sync-orders`, `bling-sync-products`, `bling-import-products`, `bling-fill-images`, `bling-deposits`, `bling-list-stores`,
  `bling-sweep-deleted` (cron), `bling-resync-original-stock`, `sync-address-bling`, `sync-bling-tracking` (cron).
- Olist (API v3): `olist-oauth`, `olist-oauth-callback`, `olist-refresh-tokens` (cron), `olist-products` (cron), `olist-orders` (cron), `olist-push-products`.
- Omie: `omie-*` (não funciona hoje). Bagy: `bagy-sync`, `bagy-import-products`.
- Estoque ERP → Cartzy: `erp-stock-reconcile` (cron a cada 15 min, todos os ERPs). Olist também tem `olist-stock-fast` (cron a cada 1 min, 30 páginas de 100 por loja, volta completa em poucos minutos). As duas aplicam o saldo pela mesma regra em `_shared/erp-stock-apply.ts`. Regra: mudança de estoque no ERP atualiza o Cartzy sozinha. O filtro `dataAlteracao` do GET /estoque da Olist não serve para estoque (só pega mudança de cadastro).
- Todo pedido enviado ao Bling vai como "Atendido".

## 8. Lojas, assinatura e plataforma

- Criar loja e acesso: `tenant-onboarding` (pré-cadastro com aprovação), `create-tenant-admin`, `self-signup`, `tenant-welcome` (boas-vindas pela Manuela).
- Assinatura Cartzy (Pagar.me na conta da Mania): `pagarme-create-subscription-v2`, `pagarme-subscription-webhook`, `pagarme-recurring-links`,
  `pagarme-due-dates`, `pagarme-reconcile`, `pagarme-cancel-subscription`. Asaas (site): `assinar-site`, `asaas-webhook`, `asaas-renovar`.
- Pausa automática das integrações de lojas vencidas: `integracoes_pausar_lojas_vencidas` (cron 6h15 UTC) e retomada sozinha na renovação (`integration_auto_pauses`).
- Afiliados da plataforma: `platform-affiliates`, `affiliate-booking`, `affiliate-meeting-reminders` (cron).
- Prospecção (Jarvis/Manuela): `prospect-agent`, `prospect-outreach`.
- Login: `login-rate-limit`.

## 9. Operação e saúde

- Sininho do super admin: `system-health-check` (cron 15 min) → tabela `system_alerts`. Nada é mandado por WhatsApp.
- Auditoria de chamadas internas: tabela `internal_call_audit`.
- Limpeza e arquivo: `archive-and-cleanup`, `cleanup-cron-logs`, `cleanup-fe-group-events`, `cleanup-whatsapp-messages`. **Nunca apagar `fe_group_events`.**
- Fila de espera de produto esgotado: `waitlist-*`.
- Outros: `webhook-retry`, `sentry-proxy`, `ai-agent`, `support-chat`.

## Tarefas automáticas (pg_cron)

Ver a lista atual com `select jobname, schedule from cron.job order by jobname;`. As principais: `orders-auto-cancel-unpaid`, `fe-process-scheduled`,
`sendflow-check-scheduled`, `item-added-flush-every-minute`, `instagram-sync-live-comments-every-minute`, `olist-catalog-sync`, `correios-auto-remessa`
(todas a cada minuto); `erp-stock-reconcile` (15 min); `olist-stock-fast` (1 min); `system-health-check` (15 min); `pausa-integracoes-lojas-vencidas` (diária).
