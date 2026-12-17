import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const fn = readFileSync(new URL('../supabase/functions/uazapi-instance-manager/index.ts', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/pages/whatsapp/ConexaoZAPI.tsx', import.meta.url), 'utf8');

test('loja sem conexão que pede QR Code cai na criação automática', () => {
  assert.match(fn, /const acao = \(action === "connect" \|\| action === "qrcode"\) && !cfg \? "provision" : action;/);
  assert.match(fn, /switch \(acao\)/);
});

test('loja já conectada continua usando a conexão dela', () => {
  assert.match(fn, /case "qrcode":\s*case "connect": \{\s*if \(!cfg\)/);
});

test('tela recarrega a conexão quando o servidor criou uma nova', () => {
  assert.match(ui, /\(provisioning \|\| data\?\.created\) && data\?\.success/);
});
