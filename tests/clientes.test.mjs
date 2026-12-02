import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buscarClientes,
  enderecoEmTexto,
  formatarTelefone,
  normalizarTelefone,
  rotuloCliente,
  validarCliente,
} from '../src/lib/clientes.js';

test('telefone: aceita máscaras, +55 e rejeita números curtos ou longos', () => {
  assert.equal(normalizarTelefone('(31) 99999-8888'), '31999998888');
  assert.equal(normalizarTelefone('+55 31 99999-8888'), '31999998888');
  assert.equal(normalizarTelefone('5531999998888'), '31999998888');
  assert.equal(normalizarTelefone('3133334444'), '3133334444');
  assert.equal(normalizarTelefone('99999-8888'), '');
  assert.equal(normalizarTelefone('abc'), '');
  assert.equal(normalizarTelefone(''), '');
  assert.equal(formatarTelefone('31999998888'), '(31) 99999-8888');
  assert.equal(formatarTelefone('3133334444'), '(31) 3333-4444');
});

test('rótulo do cliente no formato "Carolina - Rua X, 105 - Centro - AP201"', () => {
  const c = { nome: 'Carolina', telefone: '31999998888', endereco: { rua: 'Rua X', numero: '105', bairro: 'Centro', complemento: 'AP201' } };
  assert.equal(enderecoEmTexto(c.endereco), 'Rua X, 105 - Centro - AP201');
  assert.equal(rotuloCliente(c), 'Carolina - Rua X, 105 - Centro - AP201');
  assert.equal(rotuloCliente({ nome: 'Seu João', endereco: {} }), 'Seu João');
});

test('busca por nome, parte do telefone e rua, em ordem alfabética', () => {
  const lista = [
    { nome: 'Zélia', telefone: '31911112222', endereco: { rua: 'Rua A', numero: '1', bairro: 'Centro' } },
    { nome: 'Carolina', telefone: '31999998888', endereco: { rua: 'Rua X', numero: '105', bairro: 'Centro' } },
    { nome: 'Carlos', telefone: '31988887777', endereco: {} },
  ];
  assert.deepEqual(buscarClientes(lista, '').map((c) => c.nome), ['Carlos', 'Carolina', 'Zélia']);
  assert.deepEqual(buscarClientes(lista, 'carol').map((c) => c.nome), ['Carolina']);
  assert.deepEqual(buscarClientes(lista, 'car').map((c) => c.nome), ['Carlos', 'Carolina']);
  assert.deepEqual(buscarClientes(lista, '9999').map((c) => c.nome), ['Carolina']);
  assert.deepEqual(buscarClientes(lista, 'rua x').map((c) => c.nome), ['Carolina']);
});

test('validação do cadastro de cliente', () => {
  let r = validarCliente({ nome: '', telefone: '123' });
  assert.equal(r.cliente, null);
  assert.ok(r.erros.length >= 2);

  r = validarCliente({ nome: 'Dona Rosa', telefone: '(31) 98888-7777', rua: 'Rua B' });
  assert.ok(r.erros.some((e) => e.includes('endereço')));

  r = validarCliente({ nome: ' Dona Rosa ', telefone: '(31) 98888-7777' });
  assert.deepEqual(r.erros, []);
  assert.equal(r.cliente.telefone, '31988887777');
  assert.equal(r.cliente.nome, 'Dona Rosa');

  r = validarCliente({ nome: 'Dona Rosa', telefone: '31988887777', rua: 'Rua B', numero: '5', bairro: 'Centro', complemento: 'casa 2' });
  assert.deepEqual(r.erros, []);
  assert.equal(r.cliente.endereco.bairro, 'Centro');
});
