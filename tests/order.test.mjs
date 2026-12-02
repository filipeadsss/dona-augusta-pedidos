import test from 'node:test';
import assert from 'node:assert/strict';
import { mesclarConfig } from '../src/lib/defaults.js';
import {
  descreverMudancas,
  finalizarRascunho,
  marmitaVazia,
  pedidoSalvavel,
  rascunhoDePedido,
  rascunhoVazio,
  reprecificar,
} from '../src/lib/order.js';
import { inicioPeriodo } from '../src/lib/periodos.js';

const config = mesclarConfig({
  bairros: [
    { nome: 'Centro', taxa: 400 },
    { nome: 'Eldorado', taxa: 600 },
  ],
  precoSemProteinaConfirmado: true,
});

function pedidoBase() {
  return {
    nome: 'Maria',
    tipo: 'entrega',
    endereco: { rua: 'Rua A', numero: '10', bairro: 'Eldorado', complemento: '', referencia: '' },
    taxaEntrega: 600,
    taxaAConfirmar: false,
    pagamento: 'dinheiro',
    trocoPara: 10000,
    marmitas: [
      { tamanho: 'G', acompanhamentos: ['Arroz', 'Feijão'], proteina: { nome: 'Frango', grupo: 'g1' }, grupoPreco: 'g1', preco: 2500 },
    ],
    bebidas: [{ nome: 'Suco de limão', volume: '300 ml', qtd: 2, precoUnit: 500 }],
    observacoes: '',
    subtotal: 3500,
    total: 4100,
    status: 'novo',
  };
}

test('editar sem mexer em nada gera pedido igual e nenhuma mudança', () => {
  const p = pedidoBase();
  const r = rascunhoDePedido(p, config);
  const res = finalizarRascunho(r, config);
  assert.deepEqual(res.erros, []);
  assert.deepEqual(descreverMudancas(pedidoSalvavel(p), res.pedido), []);
  assert.equal(res.pedido.total, 4100);
});

test('trocar tamanho reprecifica; trocar proteína de grupo reprecifica', () => {
  const r = rascunhoDePedido(pedidoBase(), config);
  r.marmitas[0].tamanho = 'P';
  let res = finalizarRascunho(r, config);
  assert.equal(res.pedido.marmitas[0].preco, 2200);
  r.marmitas[0].proteina = { nome: 'Bife', grupo: 'g2' };
  res = finalizarRascunho(r, config);
  assert.equal(res.pedido.marmitas[0].preco, 2600);
  assert.equal(res.pedido.total, 2600 + 1000 + 600);
});

test('preço antigo é mantido quando tamanho e grupo não mudam, mesmo com tabela nova', () => {
  const m = rascunhoDePedido(pedidoBase(), config).marmitas[0];
  const tabelaNova = mesclarConfig({ precos: { g1: { P: 9900, G: 9900 }, g2: { P: 9900, G: 9900 } } });
  assert.equal(reprecificar(m, tabelaNova).preco, 2500);
  assert.equal(reprecificar({ ...m, tamanho: 'P' }, tabelaNova).preco, 9900);
});

test('histórico descreve o que foi editado', () => {
  const antes = pedidoBase();
  const r = rascunhoDePedido(antes, config);
  r.nome = 'Mariana';
  r.marmitas[0].acompanhamentos = ['Arroz', 'Batata'];
  r.marmitas[0].proteina = null;
  r.bebidas[0].qtd = 3;
  r.bebidas.push({ nome: 'Suco de laranja', volume: '300 ml', qtd: 1, precoUnit: 1000 });
  r.bairroSel = 'Centro';
  r.taxaTexto = '4,00';
  const res = finalizarRascunho(r, config);
  assert.deepEqual(res.erros, []);
  const l = descreverMudancas(pedidoSalvavel(antes), res.pedido);
  const txt = l.join('\n');
  for (const t of [
    'Nome: Maria → Mariana',
    'Bairro: Eldorado → Centro',
    'Taxa de entrega: R$',
    'acompanhamento removido: Feijão',
    'acompanhamento adicionado: Batata',
    'proteína: Frango → sem proteína',
    'Bebida Suco de limão 300 ml: 2x → 3x',
    'Bebida adicionada: 1x Suco de laranja 300 ml',
    'Total:',
  ]) {
    assert.ok(txt.replace(/\s/g, ' ').includes(t), `faltou: ${t}\n${txt}`);
  }
});

test('adicionar e remover marmita aparecem no histórico', () => {
  const antes = pedidoBase();
  const r = rascunhoDePedido(antes, config);
  r.marmitas.push({ ...marmitaVazia(), proteinaEscolhida: true });
  const res = finalizarRascunho(r, config);
  assert.ok(descreverMudancas(pedidoSalvavel(antes), res.pedido).some((x) => x.includes('Marmita 2 adicionada')));
  const volta = descreverMudancas(pedidoSalvavel(res.pedido), pedidoSalvavel(antes));
  assert.ok(volta.some((x) => x.includes('Marmita 2 removida')));
});

test('validações do editor', () => {
  const r = rascunhoVazio();
  let res = finalizarRascunho(r, config);
  assert.ok(res.erros.length >= 3);
  assert.equal(res.pedido, null);

  const ok = rascunhoVazio();
  ok.nome = 'Seu João';
  ok.tipo = 'retirada';
  ok.pagamento = 'pix';
  ok.marmitas = [{ ...marmitaVazia(), tamanho: 'G', proteina: { nome: 'Frango', grupo: 'g1' }, proteinaEscolhida: true, acompanhamentos: ['A', 'B', 'C', 'D', 'E', 'F'] }];
  res = finalizarRascunho(ok, config);
  assert.deepEqual(res.erros, []);
  assert.equal(res.pedido.total, 2500);
  assert.equal(res.pedido.taxaEntrega, null);
  assert.deepEqual(res.pedido.endereco, {});

  ok.marmitas[0].acompanhamentos.push('G');
  res = finalizarRascunho(ok, config);
  assert.ok(res.erros.some((e) => e.includes('no máximo 6')));

  ok.marmitas[0].acompanhamentos.pop();
  ok.marmitas[0].proteinaEscolhida = false;
  res = finalizarRascunho(ok, config);
  assert.ok(res.erros.some((e) => e.includes('proteína')));
});

test('pedido novo pelo painel: entrega com taxa vazia fica a confirmar; troco é validado', () => {
  const r = rascunhoVazio();
  r.nome = 'Dona Rosa';
  r.tipo = 'entrega';
  r.rua = 'Rua B';
  r.numero = '5';
  r.bairroSel = '__outro';
  r.bairroOutro = 'Vila Nova';
  r.pagamento = 'dinheiro';
  r.precisaTroco = true;
  r.trocoTexto = '10';
  r.marmitas = [{ ...marmitaVazia(), proteinaEscolhida: true }];
  let res = finalizarRascunho(r, config);
  assert.ok(res.erros.some((e) => e.includes('pelo menos')));
  r.trocoTexto = '50';
  res = finalizarRascunho(r, config);
  assert.deepEqual(res.erros, []);
  assert.equal(res.pedido.taxaAConfirmar, true);
  assert.equal(res.pedido.taxaEntrega, null);
  assert.equal(res.pedido.endereco.bairro, 'Vila Nova');
  assert.equal(res.pedido.trocoPara, 5000);
});

test('períodos dos filtros (21/10/2026 é uma quarta-feira)', () => {
  const agora = new Date(2026, 9, 21, 15, 30);
  const fmt = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  assert.equal(fmt(inicioPeriodo('hoje', agora)), '2026-10-21');
  assert.equal(fmt(inicioPeriodo('semana', agora)), '2026-10-19');
  assert.equal(fmt(inicioPeriodo('14dias', agora)), '2026-10-8');
  assert.equal(fmt(inicioPeriodo('mes', agora)), '2026-10-1');
  assert.equal(inicioPeriodo('ativos', agora), null);
  // domingo: a semana começa na segunda anterior
  assert.equal(fmt(inicioPeriodo('semana', new Date(2026, 9, 25, 10))), '2026-10-19');
  // segunda-feira: começa no próprio dia
  assert.equal(fmt(inicioPeriodo('semana', new Date(2026, 9, 26, 10))), '2026-10-26');
});

/* ---------- Novos recursos: sem arroz, observação por item, pratos, avulsos, telefone ---------- */
import { limparParaCriar } from '../src/lib/order.js';

const itensPorNome = new Map([
  ['Arroz', { nome: 'Arroz' }],
  ['Frango', { nome: 'Frango', acrescimo: 0 }],
  ['Camarão', { nome: 'Camarão', acrescimo: 500 }],
]);

function pedidoNovoCompleto() {
  const r = rascunhoVazio();
  r.nome = 'Carolina';
  r.telefone = '(31) 99999-8888';
  r.tipo = 'retirada';
  r.pagamento = 'pix';
  r.marmitas = [
    {
      ...marmitaVazia(),
      tamanho: 'G',
      acompanhamentos: ['Feijão', 'Camarão'],
      proteina: { nome: 'Frango', grupo: 'g1' },
      proteinaEscolhida: true,
      semArroz: true,
      obsItens: { Feijão: 'pouco caldo', Frango: 'bem passado', Fantasma: 'some' },
    },
  ];
  r.pratos = [{ tipo: 'pf', nome: 'Feijoada', tamanho: 'P', preco: 1800, obs: ' sem couve ' }];
  r.bebidas = [{ nome: 'Suco de limão', volume: '300 ml', qtd: 1, precoUnit: 500 }];
  r.avulsos = [{ grupo: 'Bomboniere', nome: 'Bombom', volume: '', qtd: 2, precoUnit: 150 }];
  return r;
}

test('marmita com sem arroz e acréscimo de item: preço, observações e total', () => {
  const res = finalizarRascunho(pedidoNovoCompleto(), config, itensPorNome);
  assert.deepEqual(res.erros, []);
  const m = res.pedido.marmitas[0];
  assert.equal(m.precoBase, 2500);
  assert.deepEqual(m.acrescimos.map((a) => [a.nome, a.valor]), [['Sem arroz', 100], ['Camarão', 500]]);
  assert.equal(m.preco, 3100);
  // observação de item que não foi escolhido não vai para o pedido
  assert.deepEqual(m.obsItens, [
    { item: 'Feijão', obs: 'pouco caldo' },
    { item: 'Frango', obs: 'bem passado' },
  ]);
  assert.equal(res.pedido.telefone, '31999998888');
  assert.equal(res.pedido.pratos[0].obs, 'sem couve');
  assert.equal(res.pedido.subtotal, 3100 + 1800 + 500 + 300);
  assert.equal(res.pedido.total, res.pedido.subtotal);
});

test('"Sem arroz" junto com arroz é recusado; telefone inválido é recusado', () => {
  const r = pedidoNovoCompleto();
  r.marmitas[0].acompanhamentos.push('Arroz branco');
  let res = finalizarRascunho(r, config, itensPorNome);
  assert.ok(res.erros.some((e) => e.includes('Sem arroz')));
  r.marmitas[0].acompanhamentos.pop();
  r.telefone = '123';
  res = finalizarRascunho(r, config, itensPorNome);
  assert.ok(res.erros.some((e) => e.includes('Telefone')));
});

test('pedido só com prato fechado ou só com bomboniere é válido; vazio não', () => {
  const r = rascunhoVazio();
  r.nome = 'Seu João';
  r.tipo = 'retirada';
  r.pagamento = 'dinheiro';
  r.precisaTroco = false;
  let res = finalizarRascunho(r, config);
  assert.ok(res.erros.some((e) => e.includes('pelo menos um item')));
  r.pratos = [{ tipo: 'porcao', nome: 'Tropeiro', tamanho: 'G', preco: 2200, obs: '' }];
  res = finalizarRascunho(r, config);
  assert.deepEqual(res.erros, []);
  assert.equal(res.pedido.total, 2200);
  r.pratos = [];
  r.avulsos = [{ grupo: 'Bomboniere', nome: 'Bala', volume: '', qtd: 3, precoUnit: 50 }];
  res = finalizarRascunho(r, config);
  assert.equal(res.pedido.total, 150);
});

test('editar sem mexer em pedido novo não gera mudanças, e o histórico descreve os novos campos', () => {
  const salvo = finalizarRascunho(pedidoNovoCompleto(), config, itensPorNome).pedido;
  const r = rascunhoDePedido(salvo, config);
  const igual = finalizarRascunho(r, config, itensPorNome);
  assert.deepEqual(descreverMudancas(pedidoSalvavel(salvo), igual.pedido), []);

  r.marmitas[0].semArroz = false;
  r.marmitas[0].obsItens.Feijão = 'sem caldo';
  r.pratos[0].obs = 'sem couve e sem laranja';
  r.avulsos[0].qtd = 4;
  r.telefone = '31988887777';
  const novo = finalizarRascunho(r, config, itensPorNome);
  const txt = descreverMudancas(pedidoSalvavel(salvo), novo.pedido).join('\n');
  for (const t of [
    'acréscimo removido: Sem arroz',
    'observação de Feijão: pouco caldo → sem caldo',
    'Removido: Prato fechado: Feijoada (Pequena)',
    'Adicionado: Prato fechado: Feijoada (Pequena) — obs.: sem couve e sem laranja',
    'Item avulso Bombom: 2x → 4x',
    'Telefone:',
    'Total:',
  ]) {
    assert.ok(txt.includes(t), `faltou: ${t}\n${txt}`);
  }
});

test('pedido antigo (sem campos novos) abre no editor e não acusa mudanças', () => {
  const antigo = pedidoBase();
  const r = rascunhoDePedido(antigo, config);
  const res = finalizarRascunho(r, config, itensPorNome);
  assert.deepEqual(res.erros, []);
  assert.deepEqual(descreverMudancas(pedidoSalvavel(antigo), res.pedido), []);
  assert.equal(res.pedido.total, 4100);
});

test('ao criar, campos opcionais vazios não são enviados (regras antigas continuam aceitando)', () => {
  const p = { nome: 'A', telefone: '', pratos: [], avulsos: [], marmitas: [{}], bebidas: [] };
  assert.deepEqual(Object.keys(limparParaCriar(p)).sort(), ['bebidas', 'marmitas', 'nome']);
  const q = { nome: 'A', telefone: '31999998888', pratos: [{}], avulsos: [{}], marmitas: [], bebidas: [] };
  assert.deepEqual(Object.keys(limparParaCriar(q)).sort(), ['avulsos', 'bebidas', 'marmitas', 'nome', 'pratos', 'telefone']);
});
