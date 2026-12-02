import { centavosParaCampo, formatBRL, parseReais } from './money.js';
import { PAGAMENTOS, TAMANHOS, TAMANHOS_PRATO } from './defaults.js';
import {
  REF_SEM_ARROZ,
  acompanhamentosValidos,
  calcularPedido,
  calcularTroco,
  grupoDaMarmita,
  montarAcrescimos,
  precoMarmita,
  soma,
} from './pricing.js';
import { normalizarTelefone } from './clientes.js';

// Campos do pedido que o responsável pode alterar (e que entram na comparação do histórico).
export const CAMPOS_PEDIDO = [
  'nome', 'telefone', 'tipo', 'endereco', 'taxaEntrega', 'taxaAConfirmar', 'pagamento',
  'trocoPara', 'marmitas', 'pratos', 'bebidas', 'avulsos', 'observacoes', 'subtotal', 'total',
];

export function pedidoSalvavel(p) {
  const o = {};
  for (const k of CAMPOS_PEDIDO) o[k] = p[k] === undefined ? null : p[k];
  o.observacoes = p.observacoes || '';
  o.telefone = p.telefone || '';
  o.pratos = p.pratos || [];
  o.avulsos = p.avulsos || [];
  return o;
}

export const rotuloPrato = (p) => `${p.tipo === 'porcao' ? 'Porção' : 'Prato fechado'}: ${p.nome} (${TAMANHOS_PRATO[p.tamanho] || p.tamanho})`;

/* ---------- Marmitas no editor ---------- */

const obsParaMapa = (lista) => Object.fromEntries((lista || []).map((o) => [o.item, o.obs]));

export function marmitaParaRascunho(m) {
  const acrescimos = (m.acrescimos || []).map((a) => ({ ...a }));
  const precoBase = Number.isInteger(m.precoBase) ? m.precoBase : m.preco - soma(acrescimos);
  return {
    tamanho: m.tamanho,
    acompanhamentos: [...m.acompanhamentos],
    proteina: m.proteina ? { ...m.proteina } : null,
    proteinaEscolhida: true,
    grupoPreco: m.grupoPreco,
    precoBase,
    acrescimos,
    semArroz: acrescimos.some((a) => a.ref === REF_SEM_ARROZ),
    obsItens: obsParaMapa(m.obsItens),
    preco: m.preco,
    original: { tamanho: m.tamanho, grupoPreco: m.grupoPreco, precoBase },
  };
}

export function marmitaVazia() {
  return {
    tamanho: 'G',
    acompanhamentos: [],
    proteina: null,
    proteinaEscolhida: false,
    grupoPreco: null,
    precoBase: null,
    acrescimos: [],
    semArroz: false,
    obsItens: {},
    preco: null,
    original: null,
  };
}

// Mantém o preço já cobrado se tamanho e grupo não mudaram; senão usa o preço atual da configuração.
// Os acréscimos (Sem arroz e itens com acréscimo) entram por cima do preço base.
export function reprecificar(m, config, itensPorNome) {
  const grupo = grupoDaMarmita(config, m.proteina);
  const igualAoOriginal = m.original && m.original.tamanho === m.tamanho && m.original.grupoPreco === grupo;
  const precoBase = igualAoOriginal ? m.original.precoBase : precoMarmita(config, m.tamanho, grupo);
  const nomes = [...m.acompanhamentos, ...(m.proteina ? [m.proteina.nome] : [])];
  const acrescimos = montarAcrescimos({ nomes, semArroz: m.semArroz, atuais: m.acrescimos, itensPorNome, config });
  const preco = precoBase === null ? null : precoBase + soma(acrescimos);
  return { ...m, grupoPreco: grupo, precoBase, acrescimos, preco };
}

/* ---------- Rascunho do pedido (estado do editor) ---------- */

export function rascunhoVazio() {
  return {
    nome: '',
    telefone: '',
    tipo: null,
    rua: '',
    numero: '',
    bairroSel: '',
    bairroOutro: '',
    complemento: '',
    referencia: '',
    taxaTexto: '',
    pagamento: null,
    precisaTroco: null,
    trocoTexto: '',
    marmitas: [],
    pratos: [],
    bebidas: [],
    avulsos: [],
    observacoes: '',
  };
}

export function rascunhoDePedido(p, config) {
  const e = p.endereco || {};
  const entrega = p.tipo === 'entrega';
  const naTabela = (config.bairros || []).some((b) => b.nome === e.bairro);
  return {
    nome: p.nome || '',
    telefone: p.telefone || '',
    tipo: p.tipo,
    rua: e.rua || '',
    numero: e.numero || '',
    bairroSel: entrega ? (naTabela ? e.bairro : e.bairro ? '__outro' : '') : '',
    bairroOutro: entrega && !naTabela ? e.bairro || '' : '',
    complemento: e.complemento || '',
    referencia: e.referencia || '',
    taxaTexto: Number.isInteger(p.taxaEntrega) ? centavosParaCampo(p.taxaEntrega) : '',
    pagamento: p.pagamento,
    precisaTroco: p.pagamento === 'dinheiro' ? Boolean(p.trocoPara) : null,
    trocoTexto: p.trocoPara ? centavosParaCampo(p.trocoPara) : '',
    marmitas: p.marmitas.map(marmitaParaRascunho),
    pratos: (p.pratos || []).map((x) => ({ ...x })),
    bebidas: p.bebidas.map((b) => ({ ...b })),
    avulsos: (p.avulsos || []).map((a) => ({ ...a })),
    observacoes: p.observacoes || '',
  };
}

const ehArroz = (nome) => /^arroz/i.test(String(nome || '').trim());

// Valida o rascunho e devolve o pedido pronto para salvar (valores em centavos).
export function finalizarRascunho(r, config, itensPorNome) {
  const erros = [];
  const max = config.maxAcompanhamentos || 6;

  const nome = (r.nome || '').trim();
  if (!nome) erros.push('Informe o nome do cliente.');
  if (nome.length > 80) erros.push('O nome está muito longo (máximo 80 letras).');
  if (!r.tipo) erros.push('Escolha entrega ou retirada.');
  if (!r.pagamento) erros.push('Escolha a forma de pagamento.');

  const telBruto = String(r.telefone || '').trim();
  const telefone = normalizarTelefone(telBruto);
  if (telBruto && !telefone) erros.push('Telefone inválido: use DDD + número (ex.: 31 99999-8888) ou deixe vazio.');

  const bairro = r.bairroSel === '__outro' ? (r.bairroOutro || '').trim() : r.bairroSel || '';
  if (r.tipo === 'entrega') {
    if (!(r.rua || '').trim()) erros.push('Informe a rua.');
    if (!(r.numero || '').trim()) erros.push('Informe o número.');
    if (!bairro) erros.push('Informe o bairro.');
  }

  const marmitas = r.marmitas.map((m) => reprecificar(m, config, itensPorNome));
  marmitas.forEach((m, i) => {
    if (!m.proteinaEscolhida) erros.push(`Marmita ${i + 1}: escolha uma proteína ou "Sem proteína".`);
    if (!acompanhamentosValidos(m.acompanhamentos.length, max)) {
      erros.push(`Marmita ${i + 1}: no máximo ${max} acompanhamentos.`);
    }
    if (m.preco === null) erros.push(`Marmita ${i + 1}: preço não configurado para este tamanho.`);
    if (m.semArroz && m.acompanhamentos.some(ehArroz)) {
      erros.push(`Marmita ${i + 1}: tem "Sem arroz" e também arroz. Tire um dos dois.`);
    }
  });

  const pratos = (r.pratos || []).map((p) => ({
    tipo: p.tipo,
    nome: p.nome,
    tamanho: p.tamanho,
    preco: p.preco,
    obs: String(p.obs || '').trim().slice(0, 200),
  }));
  pratos.forEach((p, i) => {
    if (!Number.isInteger(p.preco) || p.preco <= 0) erros.push(`${rotuloPrato(p)}: sem preço.`);
    if (i > 29) erros.push('Muitos pratos no pedido (máximo 30).');
  });

  const bebidas = r.bebidas.filter((b) => b.qtd > 0).map((b) => ({ nome: b.nome, volume: b.volume || '', qtd: b.qtd, precoUnit: b.precoUnit }));
  const avulsos = (r.avulsos || [])
    .filter((a) => a.qtd > 0)
    .map((a) => ({ grupo: a.grupo || '', nome: a.nome, volume: a.volume || '', qtd: a.qtd, precoUnit: a.precoUnit }));
  if (marmitas.length + pratos.length + bebidas.length + avulsos.length === 0) {
    erros.push('Adicione pelo menos um item ao pedido.');
  }

  let taxaEntrega = null;
  if (r.tipo === 'entrega' && String(r.taxaTexto || '').trim() !== '') {
    const t = parseReais(r.taxaTexto);
    if (t === null) erros.push('Taxa de entrega inválida.');
    else taxaEntrega = t;
  }

  const calc = calcularPedido({
    marmitas: marmitas.filter((m) => m.preco !== null),
    pratos: pratos.filter((p) => Number.isInteger(p.preco)),
    bebidas,
    avulsos,
    tipo: r.tipo,
    taxaEntrega,
  });

  let trocoPara = null;
  if (r.pagamento === 'dinheiro' && r.precisaTroco) {
    const valor = parseReais(r.trocoTexto);
    const t = calcularTroco(calc.total, valor);
    if (!t.ok) erros.push(t.erro);
    else trocoPara = valor;
  }

  const obs = (r.observacoes || '').trim();
  if (obs.length > 300) erros.push('A observação está muito longa (máximo 300 letras).');
  if (!erros.length && calc.total <= 0) erros.push('O total do pedido precisa ser maior que zero.');

  if (erros.length) return { erros, pedido: null, calc };

  const pedido = {
    nome,
    telefone,
    tipo: r.tipo,
    endereco:
      r.tipo === 'entrega'
        ? {
            rua: r.rua.trim(),
            numero: r.numero.trim(),
            bairro,
            complemento: (r.complemento || '').trim(),
            referencia: (r.referencia || '').trim(),
          }
        : {},
    taxaEntrega: r.tipo === 'entrega' ? taxaEntrega : null,
    taxaAConfirmar: calc.taxaAConfirmar,
    pagamento: r.pagamento,
    trocoPara,
    marmitas: marmitas.map((m) => {
      const escolhidos = new Set([...m.acompanhamentos, ...(m.proteina ? [m.proteina.nome] : [])]);
      return {
        tamanho: m.tamanho,
        acompanhamentos: m.acompanhamentos,
        proteina: m.proteina,
        grupoPreco: m.grupoPreco,
        precoBase: m.precoBase,
        acrescimos: m.acrescimos.map(({ ref, nome: n, valor }) => ({ ref, nome: n, valor })),
        obsItens: Object.entries(m.obsItens || {})
          .map(([item, o]) => ({ item, obs: String(o || '').trim().slice(0, 100) }))
          .filter((o) => o.obs && escolhidos.has(o.item)),
        preco: m.preco,
      };
    }),
    pratos,
    bebidas,
    avulsos,
    observacoes: obs,
    subtotal: calc.subtotal,
    total: calc.total,
  };
  return { erros: [], pedido, calc };
}

/* ---------- Histórico: descreve o que mudou ---------- */

const vazio = (v) => (v === null || v === undefined || v === '' ? '(vazio)' : String(v));
const rotuloTaxa = (p) =>
  p.tipo !== 'entrega' ? 'sem entrega' : p.taxaAConfirmar || !Number.isInteger(p.taxaEntrega) ? 'a confirmar' : formatBRL(p.taxaEntrega);
const rotuloProteina = (m) => (m.proteina ? m.proteina.nome : 'sem proteína');
const chaveBebida = (b) => `${b.grupo || ''}|${b.nome}|${b.volume || ''}`;
const nomeBebida = (b) => `${b.nome}${b.volume ? ` ${b.volume}` : ''}`;
const textoPrato = (p) => `${rotuloPrato(p)}${p.obs ? ` — obs.: ${p.obs}` : ''} — ${formatBRL(p.preco)}`;
const textoAcrescimo = (a) => `${a.nome} (+${formatBRL(a.valor)})`;

function diffQuantidades(L, antes, depois, rotuloLista, fem) {
  const o = fem ? 'a' : 'o';
  const ba = new Map((antes || []).map((b) => [chaveBebida(b), b]));
  const bd = new Map((depois || []).map((b) => [chaveBebida(b), b]));
  for (const [k, b] of ba) {
    const novo = bd.get(k);
    if (!novo) L.push(`${rotuloLista} removid${o}: ${b.qtd}x ${nomeBebida(b)}`);
    else if (novo.qtd !== b.qtd) L.push(`${rotuloLista} ${nomeBebida(b)}: ${b.qtd}x → ${novo.qtd}x`);
    else if (novo.precoUnit !== b.precoUnit) L.push(`${rotuloLista} ${nomeBebida(b)}: valor ${formatBRL(b.precoUnit)} → ${formatBRL(novo.precoUnit)}`);
  }
  for (const [k, b] of bd) {
    if (!ba.has(k)) L.push(`${rotuloLista} adicionad${o}: ${b.qtd}x ${nomeBebida(b)}`);
  }
}

export function descreverMudancas(antes, depois) {
  const L = [];
  const cmp = (rotulo, x, y) => {
    if (vazio(x) !== vazio(y)) L.push(`${rotulo}: ${vazio(x)} → ${vazio(y)}`);
  };

  cmp('Nome', antes.nome, depois.nome);
  cmp('Telefone', antes.telefone, depois.telefone);
  cmp('Atendimento', antes.tipo === 'entrega' ? 'Entrega' : 'Retirada', depois.tipo === 'entrega' ? 'Entrega' : 'Retirada');
  const ea = antes.endereco || {};
  const ed = depois.endereco || {};
  [['rua', 'Rua'], ['numero', 'Número'], ['bairro', 'Bairro'], ['complemento', 'Complemento'], ['referencia', 'Referência']].forEach(([k, rot]) =>
    cmp(rot, ea[k], ed[k])
  );
  cmp('Taxa de entrega', rotuloTaxa(antes), rotuloTaxa(depois));
  cmp('Pagamento', PAGAMENTOS[antes.pagamento], PAGAMENTOS[depois.pagamento]);
  cmp('Troco para', Number.isInteger(antes.trocoPara) ? formatBRL(antes.trocoPara) : null, Number.isInteger(depois.trocoPara) ? formatBRL(depois.trocoPara) : null);
  cmp('Observação', antes.observacoes, depois.observacoes);

  const ma = antes.marmitas || [];
  const md = depois.marmitas || [];
  const n = Math.max(ma.length, md.length);
  for (let i = 0; i < n; i += 1) {
    const a = ma[i];
    const d = md[i];
    const rot = `Marmita ${i + 1}`;
    if (!a) {
      L.push(`${rot} adicionada: ${TAMANHOS[d.tamanho]}, ${rotuloProteina(d)}, ${formatBRL(d.preco)}`);
      continue;
    }
    if (!d) {
      L.push(`${rot} removida (${TAMANHOS[a.tamanho]}, ${rotuloProteina(a)}, ${formatBRL(a.preco)})`);
      continue;
    }
    cmp(`${rot}, tamanho`, TAMANHOS[a.tamanho], TAMANHOS[d.tamanho]);
    cmp(`${rot}, proteína`, rotuloProteina(a), rotuloProteina(d));
    a.acompanhamentos.filter((x) => !d.acompanhamentos.includes(x)).forEach((x) => L.push(`${rot}: acompanhamento removido: ${x}`));
    d.acompanhamentos.filter((x) => !a.acompanhamentos.includes(x)).forEach((x) => L.push(`${rot}: acompanhamento adicionado: ${x}`));

    const aa = a.acrescimos || [];
    const da = d.acrescimos || [];
    aa.filter((x) => !da.some((y) => y.ref === x.ref)).forEach((x) => L.push(`${rot}: acréscimo removido: ${textoAcrescimo(x)}`));
    da.filter((x) => !aa.some((y) => y.ref === x.ref)).forEach((x) => L.push(`${rot}: acréscimo adicionado: ${textoAcrescimo(x)}`));

    const oa = obsParaMapa(a.obsItens);
    const od = obsParaMapa(d.obsItens);
    for (const item of new Set([...Object.keys(oa), ...Object.keys(od)])) {
      if ((oa[item] || '') !== (od[item] || '')) L.push(`${rot}, observação de ${item}: ${vazio(oa[item])} → ${vazio(od[item])}`);
    }
    if (a.preco !== d.preco) L.push(`${rot}, valor: ${formatBRL(a.preco)} → ${formatBRL(d.preco)}`);
  }

  const pa = (antes.pratos || []).map(textoPrato);
  const pd = (depois.pratos || []).map(textoPrato);
  const restoD = [...pd];
  pa.forEach((t) => {
    const i = restoD.indexOf(t);
    if (i >= 0) restoD.splice(i, 1);
    else L.push(`Removido: ${t}`);
  });
  restoD.forEach((t) => L.push(`Adicionado: ${t}`));

  diffQuantidades(L, antes.bebidas, depois.bebidas, 'Bebida', true);
  diffQuantidades(L, antes.avulsos, depois.avulsos, 'Item avulso', false);

  if (antes.total !== depois.total) L.push(`Total: ${formatBRL(antes.total)} → ${formatBRL(depois.total)}`);
  return L;
}

// Ao CRIAR um pedido, campos opcionais vazios não são enviados (as regras do Firestore só conhecem os que existem).
export function limparParaCriar(pedido) {
  const o = { ...pedido };
  if (!o.telefone) delete o.telefone;
  if (!o.pratos || o.pratos.length === 0) delete o.pratos;
  if (!o.avulsos || o.avulsos.length === 0) delete o.avulsos;
  return o;
}
