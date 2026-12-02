export const CATEGORIAS_ACOMP = [
  { id: 'carboidratos', nome: 'Carboidratos' },
  { id: 'refogados', nome: 'Refogados' },
  { id: 'frituras', nome: 'Frituras' },
  { id: 'saladas', nome: 'Saladas' },
  { id: 'adicionais', nome: 'Cremes e adicionais' },
];

export const CATEGORIAS_BEBIDA = [
  { id: 'sucos', nome: 'Sucos' },
  { id: 'refrigerantes', nome: 'Refrigerantes' },
];

// Marmita: o rótulo mostra o volume. Prato fechado e porção usam só "Pequena/Grande".
export const TAMANHOS = { P: 'Pequena - 500ml', G: 'Grande - 750ml' };
export const TAMANHOS_PRATO = { P: 'Pequena', G: 'Grande' };

// Tipos de grupo do cardápio:
//  acomp    -> acompanhamentos da marmita (sem preço; pode ter acréscimo)
//  proteina -> proteínas da marmita (o grupo define o preço: g1 ou g2)
//  pf       -> pratos fechados (preço P e G)
//  porcao   -> porções (preço P e G)
//  bebida   -> bebidas (preço e quantidade)
//  avulso   -> itens avulsos, como a bomboniere (preço e quantidade)
export const TIPOS_GRUPO = {
  acomp: 'Acompanhamentos da marmita',
  bebida: 'Bebidas',
  avulso: 'Itens avulsos (ex.: bomboniere)',
};

export const GRUPOS_PADRAO = [
  { id: 'carboidratos', nome: 'Carboidratos', tipo: 'acomp' },
  { id: 'refogados', nome: 'Refogados', tipo: 'acomp' },
  { id: 'frituras', nome: 'Frituras', tipo: 'acomp' },
  { id: 'saladas', nome: 'Saladas', tipo: 'acomp' },
  { id: 'adicionais', nome: 'Cremes e adicionais', tipo: 'acomp' },
  { id: 'g1', nome: 'Proteínas — Grupo 1', tipo: 'proteina', fixo: true },
  { id: 'g2', nome: 'Proteínas — Grupo 2', tipo: 'proteina', fixo: true },
  { id: 'pf', nome: 'Prato fechado', tipo: 'pf', fixo: true },
  { id: 'porcao', nome: 'Porção', tipo: 'porcao', fixo: true },
  { id: 'sucos', nome: 'Sucos', tipo: 'bebida' },
  { id: 'refrigerantes', nome: 'Refrigerantes', tipo: 'bebida' },
  { id: 'bomboniere', nome: 'Bomboniere', tipo: 'avulso' },
].map((g, i) => ({ ...g, ordem: i + 1 }));

// Grupos na ordem em que aparecem. Grupos "fixos" que faltarem na lista salva voltam sozinhos.
export function gruposOrdenados(salvos) {
  let lista = Array.isArray(salvos) && salvos.length ? salvos.filter((g) => g && g.id && g.tipo) : [];
  if (!lista.length) lista = GRUPOS_PADRAO;
  const ids = new Set(lista.map((g) => g.id));
  const faltando = GRUPOS_PADRAO.filter((g) => g.fixo && !ids.has(g.id));
  const todos = [...lista, ...faltando.map((g) => ({ ...g, ordem: 1000 + g.ordem }))];
  return todos
    .map((g, i) => ({ ...g, nome: String(g.nome || '').trim() || g.id, ordem: g.ordem ?? i + 1 }))
    .sort((a, b) => a.ordem - b.ordem);
}

export const gruposDoTipo = (config, tipo) => (config?.grupos || []).filter((g) => g.tipo === tipo);

export const PIX_VAZIO = { tipoChave: 'CNPJ', chave: '', favorecido: '', banco: '' };
export const TIPOS_CHAVE_PIX = ['CNPJ', 'CPF', 'Celular', 'E-mail', 'Chave aleatória'];

export const PAGAMENTOS = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão — crédito ou débito',
};

export const STATUS = {
  novo: 'Novo',
  confirmado: 'Confirmado',
  preparo: 'Em preparo',
  pronto: 'Pronto',
  saiu: 'Saiu para entrega',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

export function rotuloStatus(status, tipo) {
  if (status === 'pronto' && tipo === 'retirada') return 'Pronto para retirada';
  return STATUS[status] || status;
}

// Valores iniciais (o responsável edita tudo no painel).
export const DEFAULT_CONFIG = {
  nome: 'Restaurante Dona Augusta',
  whatsapp: '',
  larguraPapel: 80,
  precos: {
    g1: { P: 2200, G: 2500 },
    g2: { P: 2600, G: 3000 },
  },
  grupoSemProteina: 'g1',
  precoSemProteinaConfirmado: false,
  bairros: [],
  maxAcompanhamentos: 6,
  aceitandoPedidos: true,
  precoSemArroz: 100, // acréscimo (centavos) da opção "Sem arroz"
  semArrozAtivo: true,
  pix: PIX_VAZIO,
};

export function mesclarConfig(c) {
  const base = DEFAULT_CONFIG;
  const x = c || {};
  return {
    ...base,
    ...x,
    precos: {
      g1: { ...base.precos.g1, ...(x.precos?.g1 || {}) },
      g2: { ...base.precos.g2, ...(x.precos?.g2 || {}) },
    },
    bairros: Array.isArray(x.bairros) ? x.bairros : [],
    pix: { ...PIX_VAZIO, ...(x.pix || {}) },
    grupos: gruposOrdenados(x.grupos),
  };
}

// Itens com preço conhecido no cardápio físico. Refrigerantes ficam de fora de propósito:
// os preços ainda não foram informados e o sistema não inventa valores.
export const SEED_ITEMS = [
  { nome: 'Suco de limão', tipo: 'bebida', categoria: 'sucos', volume: '300 ml', preco: 500 },
  { nome: 'Suco de abacaxi', tipo: 'bebida', categoria: 'sucos', volume: '300 ml', preco: 900 },
  { nome: 'Suco de laranja', tipo: 'bebida', categoria: 'sucos', volume: '300 ml', preco: 1000 },
  { nome: 'Suco de maracujá', tipo: 'bebida', categoria: 'sucos', volume: '300 ml', preco: 1000 },
  { nome: 'Suco de duas frutas', tipo: 'bebida', categoria: 'sucos', volume: '300 ml', preco: 1400 },
];
