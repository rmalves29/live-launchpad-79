// Simulação de cliente no Checkout do sistema (/t/:slug/checkout): faz o que uma cliente faria e ANOTA tudo
// o que a página manda para o servidor (busca, cupom, cobrança) e cada aviso que aparece para ela.
// Servidor simulado (nada vai à produção, nenhum pagamento real). Grava o roteiro em simulacao/<nome>.json
// e as telas em simulacao/<nome>/. Rodar a versão antiga e a nova e comparar os .json prova que o
// comportamento é o mesmo.
//
//   node simulacao-cliente.mjs <nome>          (ex.: antes / depois)
//   node simulacao-cliente.mjs --comparar antes depois
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { simularServidor, TENANT, PORTA, BASE_URL } from './checkout.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '../..');
const SAIDA = path.join(AQUI, 'simulacao');
const AGORA = new Date('2026-11-21T19:00:00-03:00');

const CUPONS = {
  BEMVINDA: { id: 'c1', tenant_id: TENANT.id, code: 'BEMVINDA', discount_type: 'percentage', discount_value: 10, is_active: true, channel: 'bazar', used_count: 3, usage_limit: null, expires_at: null, starts_at: null, min_purchase_amount: 0, min_items_quantity: 0, apply_to_promotional: true },
  DEZREAIS: { id: 'c2', tenant_id: TENANT.id, code: 'DEZREAIS', discount_type: 'fixed', discount_value: 10, is_active: true, channel: 'bazar', used_count: 0, usage_limit: null, expires_at: null, starts_at: null, min_purchase_amount: 0, min_items_quantity: 0, apply_to_promotional: true },
  VENCIDO: { id: 'c3', tenant_id: TENANT.id, code: 'VENCIDO', discount_type: 'percentage', discount_value: 20, is_active: true, channel: 'bazar', used_count: 0, usage_limit: null, expires_at: '2026-10-01T00:00:00Z', starts_at: null, min_purchase_amount: 0, min_items_quantity: 0 },
};
const extras = {
  tabela(tabela, url) {
    if (tabela !== 'coupons') return undefined;
    const code = (url.searchParams.get('code') || '').replace(/^eq\./, '');
    return CUPONS[code] ?? null;
  },
  funcao(nome, corpo) {
    if (nome === 'create-payment') {
      if (corpo?.payment_method === 'pay_on_pickup') return { success: true, pay_on_pickup: true };
      return { success: true, init_point: `${BASE_URL}/pagamento-simulado?total=${corpo?.total}` };
    }
    return undefined;
  },
};

async function avisos(page) {
  await page.waitForTimeout(500);
  const t = await page.locator('ol li[data-state="open"], [data-sonner-toast]').allInnerTexts();
  await page.clock.runFor(6000);
  await page.waitForTimeout(150);
  return t.map((x) => x.replace(/\s+/g, ' ').trim());
}
const totalNaTela = async (page) => {
  const l = page.locator('div.text-xl.font-bold:has-text("Total:")');
  return (await l.count()) ? (await l.first().innerText()).replace(/\s+/g, ' ') : '';
};

async function cenario(browser, nome, opcoes, passos, log, pasta) {
  const ctx = await browser.newContext({ ...opcoes, permissions: ['clipboard-read', 'clipboard-write'], locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', reducedMotion: 'reduce' });
  await ctx.addInitScript((id) => { try { localStorage.setItem(`push_optin_done:${id}`, '1'); } catch {} }, TENANT.id);
  const page = await ctx.newPage();
  await page.clock.install({ time: AGORA });
  const eventos = [];
  await simularServidor(page, (e) => eventos.push(e), extras);
  const anotar = async (acao) => {
    const a = await avisos(page);
    eventos.push({ tipo: 'passo', acao, avisos: a, total: await totalNaTela(page) });
  };
  const foto = async (n) => { await page.screenshot({ path: path.join(pasta, `${nome}-${n}.png`), fullPage: true, animations: 'disabled', caret: 'hide' }); };
  let erro = null;
  try {
    await page.goto(`${BASE_URL}/t/exemplo/checkout`, { waitUntil: 'networkidle' });
    await page.getByText('Buscar Pedidos em Aberto').waitFor();
    await passos(page, anotar, foto);
  } catch (e) { erro = String(e.message).split('\n')[0]; }
  log[nome] = { erro, eventos: eventos.filter((e) => !(e.tipo === 'funcao' && e.nome === 'checkout-resumo')) , resumoChamadas: eventos.filter((e) => e.tipo === 'funcao' && e.nome === 'checkout-resumo').map((e) => e.corpo) };
  await ctx.close();
}

const buscarPorTelefone = async (page, anotar) => {
  await page.getByPlaceholder('(11) 98765-4321').fill('11900000000');
  await page.getByRole('button', { name: 'Buscar Pedidos' }).click();
  await page.getByText('Selecione os Pedidos').waitFor();
  await anotar('buscou pelo telefone');
};
const irParaFinalizar = async (page, anotar) => {
  await page.getByRole('button', { name: 'Selecionar Todos' }).click();
  await anotar('selecionou todos');
  await page.getByRole('button', { name: 'Continuar para Finalizar' }).click();
  await page.getByText('Entrega padrão').waitFor({ timeout: 15_000 });
  await anotar('abriu finalizar (frete calculado pelo CEP do cadastro)');
};
const pagar = async (page, anotar) => {
  await page.getByRole('button', { name: /Fazer Pagamento Agora|Confirmar pedido/ }).click();
  await page.waitForTimeout(800);
  await anotar('clicou em pagar');
};

const CENARIOS = {
  async pix_entrega_cupom_percentual(page, anotar, foto) {
    await buscarPorTelefone(page, anotar);
    await irParaFinalizar(page, anotar);
    await page.getByText('Entrega padrão').click(); await anotar('escolheu Entrega padrão');
    await page.getByPlaceholder('Digite o código do cupom ou nome do brinde').fill('bemvinda');
    await page.getByRole('button', { name: 'Aplicar' }).click(); await anotar('aplicou cupom BEMVINDA (10%)');
    await foto('antes-de-pagar');
    await pagar(page, anotar);
  },
  async cartao_entrega_cupom_fixo_trocado(page, anotar, foto) {
    await buscarPorTelefone(page, anotar);
    await irParaFinalizar(page, anotar);
    await page.getByText('Entrega padrão').click(); await anotar('escolheu Entrega padrão');
    await page.getByPlaceholder('Digite o código do cupom ou nome do brinde').fill('BEMVINDA');
    await page.getByRole('button', { name: 'Aplicar' }).click(); await anotar('aplicou BEMVINDA');
    await page.getByRole('button', { name: 'Remover' }).click(); await anotar('removeu o cupom');
    await page.getByPlaceholder('Digite o código do cupom ou nome do brinde').fill('DEZREAIS');
    await page.getByRole('button', { name: 'Aplicar' }).click(); await anotar('aplicou DEZREAIS (R$ 10)');
    await page.getByText('Cartão de Crédito').click(); await anotar('escolheu cartão');
    await foto('antes-de-pagar');
    await pagar(page, anotar);
  },
  async retirada_pagar_na_loja(page, anotar, foto) {
    await buscarPorTelefone(page, anotar);
    await irParaFinalizar(page, anotar);
    await page.getByText('Retirar na Loja').click(); await anotar('escolheu Retirar na Loja');
    await page.getByText('Pagar na Retirada').click(); await anotar('marcou pagar na retirada');
    await foto('antes-de-confirmar');
    await pagar(page, anotar);
  },
  async um_pedido_so_e_erros(page, anotar, foto) {
    await buscarPorTelefone(page, anotar);
    await page.getByText('Pedido #5002').click(); await anotar('marcou só o pedido #5002');
    await page.getByRole('button', { name: 'Continuar para Finalizar' }).click();
    await page.getByText('Entrega padrão').waitFor({ timeout: 15_000 });
    await anotar('abriu finalizar');
    await pagar(page, anotar); // sem frete escolhido
    await page.getByText('Entrega padrão').click();
    await page.getByPlaceholder('000.000.000-00').fill('111.111.111-12');
    await page.getByPlaceholder('000.000.000-00').blur(); await anotar('digitou CPF inválido');
    await pagar(page, anotar);
    await page.getByPlaceholder('000.000.000-00').fill('529.982.247-25');
    await page.getByPlaceholder('Digite o código do cupom ou nome do brinde').fill('NAOEXISTE');
    await page.getByRole('button', { name: 'Aplicar' }).click(); await anotar('cupom que não existe');
    await page.getByPlaceholder('Digite o código do cupom ou nome do brinde').fill('VENCIDO');
    await page.getByRole('button', { name: 'Aplicar' }).click(); await anotar('cupom vencido');
    await foto('erros');
    await page.getByRole('button', { name: '← Voltar' }).click(); await anotar('voltou para a lista');
  },
  async busca_por_instagram(page, anotar, foto) {
    await page.getByRole('radio', { name: '@ Instagram' }).click();
    await page.getByPlaceholder('seuusuario').fill('@clienteexemplo');
    await page.getByRole('button', { name: 'Buscar Pedidos' }).click();
    await page.getByText('Selecione os Pedidos').waitFor();
    await anotar('buscou pelo @');
    await irParaFinalizar(page, anotar);
    await page.getByText('Entrega padrão').click({ timeout: 5000 }).catch(() => {});
    await pagar(page, anotar); // cadastro vazio: deve pedir os dados
    await foto('dados-vazios');
  },
  async telefone_sem_pedidos_e_vazio(page, anotar) {
    await page.getByRole('button', { name: 'Buscar Pedidos' }).click(); await anotar('buscou sem digitar telefone');
  },
  async historico(page, anotar, foto) {
    await page.getByPlaceholder('(31) 99999-9999').fill('11900000000');
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    await page.getByText('Pedido #4990').waitFor(); await anotar('buscou histórico');
    await page.getByRole('button', { name: 'Detalhes' }).first().click(); await anotar('abriu detalhes');
    await page.getByRole('button', { name: 'Copiar' }).click(); await anotar('copiou rastreio');
    await page.getByRole('button', { name: 'Ocultar' }).click(); await anotar('ocultou detalhes');
    await foto('historico');
  },
};

async function rodar(nomeVersao) {
  const pasta = path.join(SAIDA, nomeVersao);
  rmSync(pasta, { recursive: true, force: true }); mkdirSync(pasta, { recursive: true });
  const vite = spawn('npx', ['vite', '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: RAIZ, stdio: 'ignore', detached: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--font-render-hinting=none', '--disable-gpu'] });
  const log = {};
  try {
    for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE_URL)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
    for (const [nome, passos] of Object.entries(CENARIOS)) {
      await cenario(browser, nome, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, passos, log, pasta);
      console.log(`${log[nome].erro ? 'FALHOU' : 'ok    '} ${nome}${log[nome].erro ? ' — ' + log[nome].erro : ''}`);
    }
  } finally { await browser.close(); try { process.kill(-vite.pid); } catch {} }
  writeFileSync(path.join(SAIDA, `${nomeVersao}.json`), JSON.stringify(log, null, 2));
}

function comparar(a, b) {
  const A = JSON.parse(readFileSync(path.join(SAIDA, `${a}.json`), 'utf8'));
  const B = JSON.parse(readFileSync(path.join(SAIDA, `${b}.json`), 'utf8'));
  let iguais = true;
  for (const nome of Object.keys(A)) {
    const ok = JSON.stringify(A[nome]) === JSON.stringify(B[nome]);
    if (!ok) iguais = false;
    console.log(`${ok ? 'IGUAL    ' : 'DIFERENTE'} ${nome}`);
  }
  if (!iguais) process.exitCode = 1;
}

if (process.argv[2] === '--comparar') comparar(process.argv[3], process.argv[4]);
else rodar(process.argv[2] || 'atual').catch((e) => { console.error(e); process.exitCode = 1; });
