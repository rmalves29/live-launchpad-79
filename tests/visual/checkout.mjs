// Capturas de tela do Checkout do sistema (/t/:slug/checkout) para garantir que o LAYOUT não muda
// quando a página é dividida em partes menores (fase 4 do checkout).
//
// Mesmo esquema da Loja da Live: sobe o front localmente (vite), abre num Chrome sem janela e responde
// AQUI toda chamada ao servidor com dados fixos. Nada vai ao Supabase de produção, nenhum pedido é criado.
//
//   npm run capturar:checkout   → grava as capturas de referência em referencia/
//   npm run comparar:checkout   → tira de novo e compara pixel a pixel (diferenças em diferencas/)
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '../..');
const COMPARAR = process.argv.includes('--comparar');
export const PORTA = 5198;
export const BASE_URL = `http://localhost:${PORTA}`;
const REF = path.join(AQUI, 'referencia');
const NOVAS = path.join(AQUI, COMPARAR ? 'atuais' : 'referencia');
const DIF = path.join(AQUI, 'diferencas');
const AGORA = new Date('2026-11-21T19:00:00-03:00');

// ------------------------------------------------------------------ dados fixos (fictícios)
export const TENANT = { id: 'aaaaaaaa-0000-4000-8000-00000000000a', name: 'Loja Exemplo', slug: 'exemplo', logo_url: null, primary_color: '#7c3aed', is_active: true, pay_on_pickup_enabled: true };
const item = (id, code, name, qty, price, extra = {}) => ({ id, product_name: name, product_code: code, qty, unit_price: price, image_url: null, category_id: null, ...extra });
export const PEDIDOS = [
  { id: 5001, customer_phone: '11900000000', customer_name: 'Cliente Exemplo', event_type: 'LIVE', event_date: '2026-11-20', created_at: '2026-11-20T21:00:00Z', total_amount: 139.8, is_paid: false, is_cancelled: false, payment_method: null, payment_link: null, cart_id: 1,
    items: [item(1, 'C101', 'Colar Aurora Dourado', 1, 89.9, { color: 'Dourado' }), item(2, 'C102', 'Brinco Gota Cristal', 1, 49.9)] },
  { id: 5002, customer_phone: '11900000000', customer_name: 'Cliente Exemplo', event_type: 'BAZAR', event_date: '2026-11-18', created_at: '2026-11-18T15:00:00Z', total_amount: 199.5, is_paid: false, is_cancelled: false, payment_method: null, payment_link: null, cart_id: 2,
    items: [item(3, 'C103', 'Pulseira Elos Finos', 1, 59.9), item(4, 'C104', 'Anel Solitário Prata', 2, 39.9, { size: '16' }), item(5, 'C105', 'Choker Pérolas', 1, 29.9), item(6, 'C106', 'Tornozeleira Estrela', 1, 29.9)] },
  { id: 4990, customer_phone: '11900000000', customer_name: 'Cliente Exemplo', event_type: 'LIVE', event_date: '2026-11-02', created_at: '2026-11-02T21:00:00Z', total_amount: 79.9, is_paid: true, is_cancelled: false, payment_method: 'pix', payment_link: null, cart_id: 3, order_status: 'enviado', melhor_envio_tracking_code: 'AB123456789BR',
    items: [item(7, 'C107', 'Brinco Argola Média', 1, 79.9)] },
  { id: 4980, customer_phone: '11900000000', customer_name: 'Cliente Exemplo', event_type: 'BAZAR', event_date: '2026-10-25', created_at: '2026-10-25T15:00:00Z', total_amount: 59.9, is_paid: true, is_cancelled: false, payment_method: 'pix', payment_link: null, cart_id: 4, order_status: 'em_separacao',
    items: [item(8, 'C108', 'Colar Ponto de Luz', 1, 59.9)] },
];
const CLIENTE = { name: 'Cliente Exemplo', phone: '11900000000', cpf: '529.982.247-25', email: 'cliente@exemplo.com', cep: '01310100', street: 'Avenida Paulista', number: '1000', complement: 'Ap 1', neighborhood: 'Bela Vista', city: 'São Paulo', state: 'SP' };
const FRETES = [
  { id: 1, tenant_id: TENANT.id, name: 'Entrega padrão', price: 15.9, delivery_days: 5, description: 'Chega em 5 a 8 dias úteis', is_active: true, channel: 'bazar', free_shipping_min_order: null, coverage_type: 'all', created_at: '2026-01-01T00:00:00Z' },
  { id: 2, tenant_id: TENANT.id, name: 'Retirar na Loja', price: 0, delivery_days: 0, description: null, is_active: true, channel: 'bazar', free_shipping_min_order: null, coverage_type: 'all', created_at: '2026-01-02T00:00:00Z' },
];
const PRESENTES = [{ id: 'g1', tenant_id: TENANT.id, name: 'Bolsinha de presente', minimum_purchase_amount: 400, is_active: true, channel: 'bazar' }];

const TABELAS = {
  tenants_public: TENANT,
  integration_mp: { pix_discount_percent: 5, is_active: true, enable_pix: true, enable_credit_card: true },
  gifts: PRESENTES,
  app_settings: { handling_days: 3 },
  customers: CLIENTE,
  custom_shipping_options: FRETES,
};

function respostaFuncao(nome) {
  if (nome === 'public-checkout-orders') return { success: true, orders: PEDIDOS };
  return {};
}

export async function simularServidor(page, registrar = null, extras = {}) {
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    if (url.startsWith(BASE_URL)) return route.continue();
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    const fn = url.match(/\/functions\/v1\/([^/?]+)/);
    if (fn) {
      let corpo = null; try { corpo = req.postDataJSON(); } catch { corpo = req.postData(); }
      registrar?.({ tipo: 'funcao', nome: fn[1], corpo });
      const r = extras.funcao?.(fn[1], corpo);
      return json(r !== undefined ? r : respostaFuncao(fn[1]));
    }
    if (url.includes('/rest/v1/rpc/')) return json(null);
    const tab = url.match(/\/rest\/v1\/([^/?]+)/);
    if (tab && req.method() !== 'GET') {
      let corpo = null; try { corpo = req.postDataJSON(); } catch { corpo = req.postData(); }
      registrar?.({ tipo: 'gravacao', metodo: req.method(), tabela: tab[1], filtro: new URL(url).search, corpo });
      return json([]);
    }
    if (tab && extras.tabela) {
      const r = extras.tabela(tab[1], new URL(url));
      if (r !== undefined) {
        const umSo = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(umSo ? r : (r === null ? [] : [r])) });
      }
    }
    if (tab) {
      const umSo = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
      const dado = TABELAS[tab[1]];
      if (umSo) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(Array.isArray(dado) ? (dado[0] ?? null) : (dado ?? null)) });
      return json(dado === undefined ? [] : Array.isArray(dado) ? dado : [dado]);
    }
    if (url.includes('viacep.com.br')) return json({ cep: '01310-100', logradouro: 'Avenida Paulista', bairro: 'Bela Vista', localidade: 'São Paulo', uf: 'SP' });
    if (/\.(css)(\?|$)/.test(url) || url.includes('fonts.googleapis')) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    return route.fulfill({ status: 204, body: '' });
  });
}

// ------------------------------------------------------------------ roteiro das telas
async function capturar(page, nome) {
  await page.waitForTimeout(500);
  await page.clock.runFor(6000); // avisos (toasts) somem
  await page.waitForTimeout(200);
  const arquivo = path.join(NOVAS, `${nome}.png`);
  await page.screenshot({ path: arquivo, fullPage: true, animations: 'disabled', caret: 'hide' });
  return arquivo;
}

async function roteiro(page, prefixo) {
  const tiradas = [];
  await page.goto(`${BASE_URL}/t/exemplo/checkout`, { waitUntil: 'networkidle' });
  await page.getByText('Buscar Pedidos em Aberto').waitFor();
  tiradas.push(await capturar(page, `${prefixo}-1-inicio`));

  await page.getByPlaceholder('(11) 98765-4321').fill('11900000000');
  await page.getByRole('button', { name: 'Buscar Pedidos' }).click();
  await page.getByText('Selecione os Pedidos').waitFor();
  tiradas.push(await capturar(page, `${prefixo}-2-pedidos`));

  await page.getByText('Ver todos (+1 produtos)').click();
  await page.getByRole('button', { name: 'Selecionar Todos' }).click();
  tiradas.push(await capturar(page, `${prefixo}-3-selecionados`));

  await page.getByRole('button', { name: 'Continuar para Finalizar' }).click();
  await page.getByText('Entrega padrão').waitFor({ timeout: 15_000 });
  await page.getByText('Entrega padrão').click();
  tiradas.push(await capturar(page, `${prefixo}-4-finalizar`));

  await page.getByText('Retirar na Loja').click();
  await page.getByText('Pagar na Retirada').click();
  tiradas.push(await capturar(page, `${prefixo}-5-retirada`));

  await page.getByPlaceholder('(31) 99999-9999').fill('11900000000');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.getByText('Pedido #4990').waitFor();
  tiradas.push(await capturar(page, `${prefixo}-6-historico`));

  await page.getByRole('button', { name: 'Detalhes' }).first().click();
  tiradas.push(await capturar(page, `${prefixo}-7-historico-detalhes`));

  await page.getByRole('radio', { name: '@ Instagram' }).click();
  tiradas.push(await capturar(page, `${prefixo}-8-busca-por-arroba`));
  return tiradas;
}

// ------------------------------------------------------------------ comparação
function comparar(nome) {
  const a = PNG.sync.read(readFileSync(path.join(REF, nome)));
  const b = PNG.sync.read(readFileSync(path.join(NOVAS, nome)));
  if (a.width !== b.width || a.height !== b.height) return { nome, diferentes: -1, motivo: `tamanho mudou: ${a.width}x${a.height} → ${b.width}x${b.height}` };
  const dif = new PNG({ width: a.width, height: a.height });
  const n = pixelmatch(a.data, b.data, dif.data, a.width, a.height, { threshold: 0.05 });
  if (n > 0) writeFileSync(path.join(DIF, nome), PNG.sync.write(dif));
  return { nome, diferentes: n };
}

async function esperarServidor() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE_URL); if (r.ok) return; } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('o front não subiu em 60 s');
}

async function main() {
  if (COMPARAR && !existsSync(REF)) throw new Error('sem capturas de referência: rode "npm run capturar:checkout" antes de mexer');
  mkdirSync(NOVAS, { recursive: true });
  if (COMPARAR) { rmSync(DIF, { recursive: true, force: true }); mkdirSync(DIF, { recursive: true }); }

  const vite = spawn('npx', ['vite', '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: RAIZ, stdio: 'ignore', detached: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--font-render-hinting=none', '--disable-gpu'] });
  const arquivos = [];
  try {
    await esperarServidor();
    const telas = [
      ['checkout-celular', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
      ['checkout-computador', { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }],
    ];
    for (const [nome, opcoes] of telas) {
      const ctx = await browser.newContext({ ...opcoes, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', reducedMotion: 'reduce' });
      // o aviso de notificações abre sozinho na entrada: marcado como já respondido para não cobrir a tela
      await ctx.addInitScript((id) => { try { localStorage.setItem(`push_optin_done:${id}`, '1'); } catch {} }, TENANT.id);
      const page = await ctx.newPage();
      if (process.env.DEPURAR) { page.on('console', (m) => console.log('[console]', m.text().slice(0, 200))); page.on('pageerror', (e) => console.log('[erro]', e.message)); }
      await page.clock.install({ time: AGORA });
      await simularServidor(page);
      arquivos.push(...(await roteiro(page, nome)));
      await ctx.close();
    }
  } finally {
    await browser.close();
    try { process.kill(-vite.pid); } catch { /* já saiu */ }
  }

  const nomes = arquivos.map((a) => path.basename(a));
  if (!COMPARAR) { console.log(`capturas de referência gravadas: ${nomes.length}\n${nomes.join('\n')}`); return; }
  const resultado = nomes.map(comparar);
  for (const r of resultado) console.log(`${r.diferentes === 0 ? 'IGUAL     ' : 'DIFERENTE '} ${r.nome}${r.diferentes ? ` (${r.motivo || r.diferentes + ' pixels'})` : ''}`);
  if (resultado.some((r) => r.diferentes !== 0)) { console.log(`\nveja as diferenças marcadas em ${DIF}`); process.exitCode = 1; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exitCode = 1; });
