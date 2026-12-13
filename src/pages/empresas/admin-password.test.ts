/**
 * Testes (bun test) do gerador de senha do administrador (admin-password.ts).
 * Confere o padrão "primeiro nome + 2 símbolos + 2 números", o uso do nome da loja quando falta a responsável,
 * a retirada de acentos e a senha aleatória de 12 caracteres quando não há nome nenhum.
 */
import { describe, expect, test } from 'bun:test';
import { generateAdminPassword } from './admin-password';

describe('Senha do administrador (padrão nome + 2 símbolos + 2 números)', () => {
  test('usa o primeiro nome da responsável', () => {
    for (let i = 0; i < 100; i++) {
      expect(generateAdminPassword('Juliana Morbeck Saad', 'Carmelita Joias')).toMatch(/^Juliana[@#$%*+]{2}[0-9]{2}$/);
    }
  });
  test('sem responsável, usa o nome da loja', () => {
    for (let i = 0; i < 100; i++) {
      expect(generateAdminPassword('', 'Carmelita Joias')).toMatch(/^Carmelita[@#$%*+]{2}[0-9]{2}$/);
    }
  });
  test('tira acento e deixa a inicial maiúscula', () => {
    expect(generateAdminPassword('  ângela maria', '')).toMatch(/^Angela[@#$%*+]{2}[0-9]{2}$/);
  });
  test('sem nome nenhum, gera a senha aleatória de 12 caracteres', () => {
    for (let i = 0; i < 100; i++) {
      const p = generateAdminPassword();
      expect(p).toHaveLength(12);
      expect(p).toMatch(/^[A-Za-z2-9]+$/);
    }
  });
});
