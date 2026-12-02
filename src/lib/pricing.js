import { formatBRL } from './money.js';

export function grupoDaMarmita(config, proteina) {
  // Sem proteína NÃO tem desconto: usa o grupo de preço escolhido pelo responsável.
  return proteina ? proteina.grupo : config.grupoSemProteina;
}

export function precoMarmita(config, tamanho, grupo) {
  const v = config?.precos?.[grupo]?.[tamanho];
  return Number.isInteger(v) && v > 0 ? v : null;
}

export function acompanhamentosValidos(qtd, max = 6) {
  return Number.isInteger(qtd) && qtd >= 0 && qtd <= max;
}

export function taxaDoBairro(config, nomeBairro) {
  const b = (config?.bairros || []).find((x) => x.nome === nomeBairro);
  return b && Number.isInteger(b.taxa) && b.taxa >= 0 ? b.taxa : null;
}

// Preço de um prato fechado ou porção no tamanho escolhido (centavos) ou null se não existir.
export function precoPrato(item, tamanho) {
  const v = tamanho === 'P' ? item?.precoP : tamanho === 'G' ? item?.precoG : null;
  return Number.isInteger(v) && v > 0 ? v : null;
}

export const REF_SEM_ARROZ = '__sem_arroz__';

export const soma = (lista) => (lista || []).reduce((s, a) => s + (Number.isInteger(a?.valor) ? a.valor : 0), 0);

// Acréscimos de uma marmita: "Sem arroz", mais o acréscimo cadastrado em cada item escolhido.
//  nomes: nomes dos itens escolhidos (acompanhamentos e proteína)
//  atuais: acréscimos que a marmita já tinha (o valor já cobrado é mantido)
//  itensPorNome: Map nome -> item do cardápio
export function montarAcrescimos({ nomes, semArroz, atuais = [], itensPorNome, config }) {
  const out = [];
  const jaTinha = (ref) => (atuais || []).find((a) => a.ref === ref);
  if (semArroz && config?.semArrozAtivo !== false) {
    const antigo = jaTinha(REF_SEM_ARROZ);
    const valor = antigo ? antigo.valor : config?.precoSemArroz;
    out.push({ ref: REF_SEM_ARROZ, nome: 'Sem arroz', valor: Number.isInteger(valor) && valor >= 0 ? valor : 0 });
  }
  for (const nome of nomes) {
    const antigo = jaTinha(nome);
    const it = itensPorNome?.get(nome);
    const valor = antigo ? antigo.valor : it?.acrescimo;
    if (Number.isInteger(valor) && valor > 0) out.push({ ref: nome, nome, valor });
  }
  return out;
}

// marmitas: [{ preco }]   pratos: [{ preco }]   bebidas/avulsos: [{ precoUnit, qtd }]
// taxaEntrega: centavos, ou null quando o bairro não está na tabela (taxa a confirmar)
export function calcularPedido({ marmitas, pratos = [], bebidas, avulsos = [], tipo, taxaEntrega }) {
  let subtotal = 0;
  for (const m of marmitas) subtotal += m.preco;
  for (const p of pratos) subtotal += p.preco;
  for (const b of bebidas) subtotal += b.precoUnit * b.qtd;
  for (const a of avulsos) subtotal += a.precoUnit * a.qtd;

  let taxa = 0;
  let taxaAConfirmar = false;
  if (tipo === 'entrega') {
    if (Number.isInteger(taxaEntrega)) taxa = taxaEntrega; // aplicada uma única vez
    else taxaAConfirmar = true;
  }
  return { subtotal, taxa, taxaAConfirmar, total: subtotal + taxa };
}

export function calcularTroco(total, trocoPara) {
  if (!Number.isInteger(trocoPara) || trocoPara <= 0) {
    return { ok: false, erro: 'Informe com quanto você vai pagar em dinheiro.' };
  }
  if (trocoPara < total) {
    return { ok: false, erro: `O valor precisa ser pelo menos ${formatBRL(total)}.` };
  }
  return { ok: true, troco: trocoPara - total };
}

// Confere um pedido salvo com os preços ATUAIS da configuração. Devolve avisos em texto.
export function verificarPedido(pedido, config) {
  const avisos = [];
  let somaItens = 0;
  (pedido.marmitas || []).forEach((m, i) => {
    const esperado = precoMarmita(config, m.tamanho, m.grupoPreco);
    const base = Number.isInteger(m.precoBase) ? m.precoBase : m.preco;
    if (esperado !== base) avisos.push(`Marmita ${i + 1}: preço salvo difere do cadastro atual.`);
    somaItens += m.preco;
  });
  (pedido.pratos || []).forEach((p) => {
    somaItens += p.preco;
  });
  (pedido.bebidas || []).forEach((b) => {
    somaItens += b.precoUnit * b.qtd;
  });
  (pedido.avulsos || []).forEach((a) => {
    somaItens += a.precoUnit * a.qtd;
  });
  if (somaItens !== pedido.subtotal) avisos.push('Subtotal não confere com a soma dos itens.');
  const taxa = Number.isInteger(pedido.taxaEntrega) ? pedido.taxaEntrega : 0;
  if (pedido.subtotal + taxa !== pedido.total) avisos.push('Total não confere com subtotal + entrega.');
  return avisos;
}
