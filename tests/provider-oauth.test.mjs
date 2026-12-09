// Run with Node 24+: node --test tests/provider-oauth.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as o from '../supabase/functions/_shared/provider-oauth.ts';

const env = (m) => (k) => m[k];
const APP = { clientId: 'cid', clientSecret: 'sec' };

test('aplicativo do Cartzy: sem os dois segredos, a conexão automática fica desligada', () => {
  assert.equal(o.oauthApp('mercado_pago', env({})), null);
  assert.equal(o.oauthApp('mercado_pago', env({ MP_OAUTH_CLIENT_ID: 'a' })), null);
  assert.deepEqual(o.oauthApp('mercado_pago', env({ MP_OAUTH_CLIENT_ID: ' a ', MP_OAUTH_CLIENT_SECRET: 'b' })), { clientId: 'a', clientSecret: 'b' });
  // Melhor Envio aceita os nomes que a renovação antiga já usava
  assert.deepEqual(o.oauthApp('melhor_envio', env({ MELHOR_ENVIO_CLIENT_ID: '1', MELHOR_ENVIO_CLIENT_SECRET: '2' })), { clientId: '1', clientSecret: '2' });
  assert.deepEqual(o.oauthApp('melhor_envio', env({ ME_CLIENT_ID: '3', ME_CLIENT_SECRET: '4', MELHOR_ENVIO_CLIENT_ID: '1', MELHOR_ENVIO_CLIENT_SECRET: '2' })), { clientId: '3', clientSecret: '4' });
});

test('endereço de volta único para os dois serviços', () => {
  assert.equal(o.callbackUrl('https://x.supabase.co/'), 'https://x.supabase.co/functions/v1/provider-oauth-callback');
});

test('state e verificador: aleatórios, longos e seguros para URL', () => {
  const a = o.randomCode(), b = o.randomCode();
  assert.notEqual(a, b);
  assert.equal(a.length, 64);
  assert.match(a, /^[A-Za-z0-9_-]+$/);
});

test('PKCE S256 (vetor do RFC 7636)', async () => {
  assert.equal(await o.pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('link do Mercado Pago: código + PKCE, sem escopo', () => {
  const u = new URL(o.authorizationUrl('mercado_pago', { clientId: 'cid', redirectUri: 'https://x/cb', state: 'S', codeChallenge: 'C' }));
  assert.equal(u.origin + u.pathname, 'https://auth.mercadopago.com/authorization');
  assert.equal(u.searchParams.get('client_id'), 'cid');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('platform_id'), 'mp');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://x/cb');
  assert.equal(u.searchParams.get('state'), 'S');
  assert.equal(u.searchParams.get('code_challenge'), 'C');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('scope'), null);
});

test('link do Melhor Envio: com as permissões de frete e etiqueta', () => {
  const u = new URL(o.authorizationUrl('melhor_envio', { clientId: '28', redirectUri: 'https://x/cb', state: 'S' }));
  assert.equal(u.origin + u.pathname, 'https://melhorenvio.com.br/oauth/authorize');
  const scopes = u.searchParams.get('scope').split(' ');
  for (const s of ['shipping-calculate', 'cart-write', 'shipping-checkout', 'shipping-generate', 'shipping-print', 'shipping-tracking', 'shipping-cancel']) assert.ok(scopes.includes(s), s);
  assert.equal(u.searchParams.get('code_challenge'), null);
});

test('troca do código: MP leva o verificador; ME leva o User-Agent exigido', () => {
  const mp = o.tokenRequest('mercado_pago', APP, { type: 'authorization_code', code: 'K', redirectUri: 'https://x/cb', codeVerifier: 'V' });
  assert.equal(mp.url, 'https://api.mercadopago.com/oauth/token');
  assert.deepEqual(JSON.parse(mp.body), { client_id: 'cid', client_secret: 'sec', grant_type: 'authorization_code', code: 'K', redirect_uri: 'https://x/cb', code_verifier: 'V' });
  const me = o.tokenRequest('melhor_envio', APP, { type: 'authorization_code', code: 'K', redirectUri: 'https://x/cb', codeVerifier: 'V' });
  assert.equal(me.url, 'https://melhorenvio.com.br/oauth/token');
  assert.equal(JSON.parse(me.body).code_verifier, undefined);
  assert.ok(me.headers['User-Agent']);
  const rf = o.tokenRequest('melhor_envio', APP, { type: 'refresh_token', refreshToken: 'R' });
  assert.deepEqual(JSON.parse(rf.body), { client_id: 'cid', client_secret: 'sec', grant_type: 'refresh_token', refresh_token: 'R' });
});

test('resposta do token: lê validade, chave pública e conta; erro reconhece token revogado', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const ok = o.parseTokenResponse('mercado_pago', 200, JSON.stringify({ access_token: 'APP_USR-1', refresh_token: 'TG-1', public_key: 'APP_USR-pk', user_id: 123, expires_in: 15552000 }), now);
  assert.equal(ok.ok, true);
  assert.equal(ok.accessToken, 'APP_USR-1');
  assert.equal(ok.publicKey, 'APP_USR-pk');
  assert.equal(ok.accountId, '123');
  assert.equal(ok.expiresAt, new Date(now + 15552000 * 1000).toISOString());
  // sem expires_in: usa a validade padrão do serviço (ME 30 dias)
  const me = o.parseTokenResponse('melhor_envio', 200, JSON.stringify({ access_token: 'x', refresh_token: 'y' }), now);
  assert.equal(me.expiresAt, new Date(now + 30 * 86400000).toISOString());
  const bad = o.parseTokenResponse('mercado_pago', 400, JSON.stringify({ error: 'invalid_grant', message: 'invalid_grant' }));
  assert.equal(bad.ok, false);
  assert.equal(bad.invalidGrant, true);
  const down = o.parseTokenResponse('melhor_envio', 502, '<html>');
  assert.equal(down.ok, false);
  assert.equal(down.invalidGrant, false);
});

test('renovação: só perto de vencer (MP 30 dias antes, ME 10 dias antes)', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const d = (days) => new Date(now + days * 86400000).toISOString();
  assert.equal(o.needsRenewal('mercado_pago', d(60), now), false);
  assert.equal(o.needsRenewal('mercado_pago', d(29), now), true);
  assert.equal(o.needsRenewal('melhor_envio', d(11), now), false);
  assert.equal(o.needsRenewal('melhor_envio', d(9), now), true);
  assert.equal(o.needsRenewal('melhor_envio', d(-1), now), true);
  assert.equal(o.needsRenewal('melhor_envio', null, now), false);
});

test('volta ao painel com o resultado para o aviso', () => {
  assert.equal(o.backToPanel('app.cartzy.com.br', 'mercado_pago', 'success'), 'https://app.cartzy.com.br/integracoes?conexao=mercado_pago&resultado=success');
  const u = new URL(o.backToPanel('https://app.cartzy.com.br', null, 'error', 'x'.repeat(300)));
  assert.equal(u.searchParams.get('conexao'), 'desconhecida');
  assert.equal(u.searchParams.get('motivo').length, 160);
});

test('callback consome o state uma vez só e nunca usa tenant vindo da URL', () => {
  const src = readFileSync(new URL('../supabase/functions/provider-oauth-callback/index.ts', import.meta.url), 'utf8');
  assert.match(src, /\.is\("used_at", null\)/);
  assert.match(src, /\.gt\("expires_at"/);
  assert.doesNotMatch(src, /searchParams\.get\("tenant/);
  const start = readFileSync(new URL('../supabase/functions/provider-oauth/index.ts', import.meta.url), 'utf8');
  assert.match(start, /authorizeTenantCaller/);
  assert.doesNotMatch(start, /access_token: row|"access_token, refresh_token[^"]*"\)\.eq[^;]*;\s*return json\(\{ success: true, (mercado_pago|access)/);
});

test('renovação usa a mesma conta para gravar e não desliga a integração quando falha', () => {
  const src = readFileSync(new URL('../supabase/functions/provider-oauth-refresh/index.ts', import.meta.url), 'utf8');
  assert.match(src, /oauth_status: tok\.invalidGrant \? "reconectar"/);
  assert.doesNotMatch(src, /is_active: false/);
});

test('User-Agent do Melhor Envio: e-mail vem do segredo ME_CONTACT_EMAIL', () => {
  assert.equal(o.meUserAgent(() => undefined), 'Cartzy (app.cartzy.com.br)');
  assert.equal(o.meUserAgent((k) => (k === 'ME_CONTACT_EMAIL' ? ' dev@exemplo.com ' : undefined)), 'Cartzy (dev@exemplo.com)');
  const r = o.tokenRequest('melhor_envio', APP, { type: 'refresh_token', refreshToken: 'R' }, 'Cartzy (dev@exemplo.com)');
  assert.equal(r.headers['User-Agent'], 'Cartzy (dev@exemplo.com)');
});
