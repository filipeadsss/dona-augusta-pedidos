'use client';

import { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, doc, getDoc, getDocs, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { getFirebase, firebaseConfigurado } from '@/lib/firebase';
import SetupNotice from '@/components/SetupNotice';
import PixBox from '@/components/PixBox';
import { PAGAMENTOS, TAMANHOS, TAMANHOS_PRATO, gruposDoTipo, mesclarConfig } from '@/lib/defaults';
import { formatBRL, parseReais } from '@/lib/money';
import {
  calcularPedido,
  calcularTroco,
  grupoDaMarmita,
  montarAcrescimos,
  precoMarmita,
  precoPrato,
  soma,
  taxaDoBairro,
} from '@/lib/pricing';
import { limparParaCriar } from '@/lib/order';
import { normalizarTelefone } from '@/lib/clientes';
import { linkWhatsApp, montarMensagem, numeroWhatsApp } from '@/lib/message';

const FORM_VAZIO = {
  nome: '',
  telefone: '',
  tipo: null,
  rua: '',
  numero: '',
  bairro: '',
  bairroOutro: '',
  complemento: '',
  referencia: '',
  pagamento: null,
  precisaTroco: null,
  trocoPara: '',
  obs: '',
};
const DRAFT_VAZIO = { tamanho: null, acomp: [], proteinaId: null, semArroz: false, obs: {}, editando: null };
const PRATO_VAZIO = { itemId: null, tamanho: null, obs: '' };
const CHAVE_SALVA = 'dona-augusta-cliente';

const porOrdem = (a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || String(a.nome).localeCompare(String(b.nome), 'pt-BR');
const ehArroz = (nome) => /^arroz/i.test(String(nome || '').trim());

function resolverMarmitas(cart, mapa, config) {
  const itensPorNome = new Map([...mapa.values()].map((i) => [i.nome, i]));
  return cart.map((m) => {
    const prot = m.proteinaId && m.proteinaId !== 'nenhuma' ? mapa.get(m.proteinaId) : null;
    const grupo = grupoDaMarmita(config, prot);
    const acompanhamentos = m.acomp.map((id) => mapa.get(id)?.nome).filter(Boolean);
    const precoBase = precoMarmita(config, m.tamanho, grupo);
    const acrescimos = montarAcrescimos({
      nomes: [...acompanhamentos, ...(prot ? [prot.nome] : [])],
      semArroz: m.semArroz,
      itensPorNome,
      config,
    });
    const obsItens = [...m.acomp, ...(prot ? [prot.id] : [])]
      .map((id) => ({ item: mapa.get(id)?.nome, obs: String(m.obs?.[id] || '').trim().slice(0, 100) }))
      .filter((o) => o.item && o.obs);
    return {
      uid: m.uid,
      tamanho: m.tamanho,
      acompanhamentos,
      proteina: prot ? { nome: prot.nome, grupo: prot.grupo } : null,
      grupoPreco: grupo,
      precoBase,
      acrescimos,
      obsItens,
      preco: precoBase === null ? null : precoBase + soma(acrescimos),
    };
  });
}

function resolverPratos(lista, mapa) {
  return lista
    .map((p) => {
      const it = mapa.get(p.itemId);
      if (!it) return null;
      return {
        uid: p.uid,
        tipo: it.tipo,
        nome: it.nome,
        tamanho: p.tamanho,
        preco: precoPrato(it, p.tamanho),
        obs: String(p.obs || '').trim().slice(0, 200),
      };
    })
    .filter(Boolean);
}

function resolverQuantidades(qtds, mapa, tipo, config) {
  return Object.entries(qtds)
    .filter(([, q]) => q > 0)
    .map(([id, q]) => {
      const it = mapa.get(id);
      if (!it || it.tipo !== tipo) return null;
      const base = { nome: it.nome, volume: it.volume || '', qtd: q, precoUnit: it.preco };
      if (tipo === 'avulso') {
        const g = (config.grupos || []).find((x) => x.id === it.categoria);
        return { grupo: g?.nome || '', ...base };
      }
      return base;
    })
    .filter(Boolean);
}

function bairroFinal(form) {
  return form.bairro === '__outro' ? form.bairroOutro.trim() : form.bairro;
}

export default function Cardapio() {
  const [fb, setFb] = useState(undefined);
  const [config, setConfig] = useState(mesclarConfig(null));
  const [items, setItems] = useState(null);
  const [erroDados, setErroDados] = useState('');

  const [passo, setPasso] = useState(1);
  const [secao, setSecao] = useState('marmita');
  const [draft, setDraft] = useState(DRAFT_VAZIO);
  const [draftPrato, setDraftPrato] = useState(PRATO_VAZIO);
  const [cart, setCart] = useState([]);
  const [pratosCart, setPratosCart] = useState([]);
  const [qtds, setQtds] = useState({});
  const [form, setForm] = useState(FORM_VAZIO);
  const [clienteAchado, setClienteAchado] = useState(null);
  const [erros, setErros] = useState([]);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    const f = getFirebase();
    if (!f) {
      setFb(null);
      return undefined;
    }
    setFb(f);
    try {
      const salvo = JSON.parse(localStorage.getItem(CHAVE_SALVA) || 'null');
      if (salvo) setForm((x) => ({ ...x, ...salvo }));
    } catch (e) {
      /* sem armazenamento: segue sem lembrar dados */
    }
    const u1 = onSnapshot(
      doc(f.db, 'config', 'restaurante'),
      (s) => setConfig(mesclarConfig(s.exists() ? s.data() : null)),
      () => setErroDados('Não foi possível carregar o cardápio. Tente de novo em instantes.')
    );
    const u2 = onSnapshot(
      collection(f.db, 'items'),
      (s) => setItems(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => setErroDados('Não foi possível carregar o cardápio. Tente de novo em instantes.')
    );
    return () => {
      u1();
      u2();
    };
  }, []);

  // Cadastro do cliente: ao digitar um telefone completo, procura o cadastro feito pelo restaurante.
  const telDigitos = normalizarTelefone(form.telefone);
  useEffect(() => {
    if (!fb || !telDigitos) {
      setClienteAchado(null);
      return undefined;
    }
    let cancelado = false;
    getDoc(doc(fb.db, 'clientes', telDigitos))
      .then((s) => {
        if (cancelado) return;
        if (!s.exists()) {
          setClienteAchado(null);
          return;
        }
        const c = s.data();
        const e = c.endereco || {};
        const naTabela = config.bairros.some((b) => b.nome === e.bairro);
        setClienteAchado({ nome: c.nome });
        setForm((f) => ({
          ...f,
          nome: c.nome || f.nome,
          rua: e.rua || f.rua,
          numero: e.numero || f.numero,
          bairro: e.bairro ? (naTabela ? e.bairro : '__outro') : f.bairro,
          bairroOutro: e.bairro && !naTabela ? e.bairro : f.bairroOutro,
          complemento: e.complemento ?? f.complemento,
          referencia: e.referencia ?? f.referencia,
        }));
      })
      .catch(() => {
        if (!cancelado) setClienteAchado(null);
      });
    return () => {
      cancelado = true;
    };
  }, [fb, telDigitos]); // eslint-disable-line react-hooks/exhaustive-deps

  const mapa = useMemo(() => new Map((items || []).map((i) => [i.id, i])), [items]);
  const indiceGrupo = useMemo(() => new Map(config.grupos.map((g, i) => [g.id, i])), [config.grupos]);

  const acompPorGrupo = useMemo(
    () =>
      gruposDoTipo(config, 'acomp')
        .map((g) => ({ ...g, lista: (items || []).filter((i) => i.tipo === 'acomp' && i.categoria === g.id).sort(porOrdem) }))
        .filter((g) => g.lista.length > 0),
    [items, config]
  );
  const proteinas = useMemo(
    () =>
      (items || [])
        .filter((i) => i.tipo === 'proteina')
        .sort((a, b) => (indiceGrupo.get(a.grupo) ?? 99) - (indiceGrupo.get(b.grupo) ?? 99) || porOrdem(a, b)),
    [items, indiceGrupo]
  );
  const pratosPorTipo = useMemo(() => {
    const filtrar = (tipo) =>
      (items || [])
        .filter((i) => i.tipo === tipo && (precoPrato(i, 'P') || precoPrato(i, 'G')))
        .sort(porOrdem);
    return { pf: filtrar('pf'), porcao: filtrar('porcao') };
  }, [items]);
  const disponiveis = (lista) => lista.filter((i) => i.disponivel !== false).length > 0;
  const nomeGrupo = (id, padrao) => config.grupos.find((g) => g.id === id)?.nome || padrao;
  const SECOES = [
    { id: 'marmita', nome: 'Monte sua marmita', ativo: true },
    { id: 'pf', nome: nomeGrupo('pf', 'Prato fechado'), ativo: disponiveis(pratosPorTipo.pf) },
    { id: 'porcao', nome: nomeGrupo('porcao', 'Porção'), ativo: disponiveis(pratosPorTipo.porcao) },
  ];

  const extrasPorGrupo = useMemo(
    () =>
      config.grupos
        .filter((g) => g.tipo === 'bebida' || g.tipo === 'avulso')
        .map((g) => ({
          ...g,
          lista: (items || [])
            .filter((i) => i.tipo === g.tipo && i.categoria === g.id && Number.isInteger(i.preco) && i.preco > 0)
            .sort(porOrdem),
        }))
        .filter((g) => g.lista.length > 0),
    [items, config.grupos]
  );

  const max = config.maxAcompanhamentos || 6;
  const marmitas = resolverMarmitas(cart, mapa, config);
  const pratos = resolverPratos(pratosCart, mapa);
  const bebidas = resolverQuantidades(qtds, mapa, 'bebida', config);
  const avulsos = resolverQuantidades(qtds, mapa, 'avulso', config);
  const tipo = form.tipo;
  const bairroSel = bairroFinal(form);
  const taxaEntrega =
    tipo === 'entrega' && form.bairro && form.bairro !== '__outro' ? taxaDoBairro(config, form.bairro) : null;
  const calc = calcularPedido({
    marmitas: marmitas.filter((m) => m.preco !== null),
    pratos: pratos.filter((p) => p.preco !== null),
    bebidas,
    avulsos,
    tipo,
    taxaEntrega,
  });
  const draftTemAlgo = draft.tamanho || draft.acomp.length > 0 || draft.proteinaId || draft.semArroz;
  const pratoTemAlgo = draftPrato.itemId || draftPrato.tamanho || draftPrato.obs;
  const precoSemArroz = Number.isInteger(config.precoSemArroz) ? config.precoSemArroz : 0;

  function toggleAcomp(id) {
    setErros([]);
    setDraft((d) => {
      if (d.acomp.includes(id)) {
        const obs = { ...d.obs };
        delete obs[id];
        return { ...d, acomp: d.acomp.filter((x) => x !== id), obs };
      }
      if (d.acomp.length >= max) return d;
      return { ...d, acomp: [...d.acomp, id] };
    });
  }

  function setObs(id, texto) {
    setDraft((d) => ({ ...d, obs: { ...d.obs, [id]: texto.slice(0, 100) } }));
  }

  function escolherProteina(id) {
    setErros([]);
    setDraft((d) => {
      const obs = { ...d.obs };
      if (d.proteinaId && d.proteinaId !== id) delete obs[d.proteinaId];
      return { ...d, proteinaId: id, obs };
    });
  }

  function adicionarMarmita() {
    const e = [];
    if (!draft.tamanho) e.push('Escolha o tamanho da marmita.');
    if (!draft.proteinaId) e.push('Escolha uma proteína ou toque em "Sem proteína".');
    if (draft.semArroz && draft.acomp.some((id) => ehArroz(mapa.get(id)?.nome))) {
      e.push('Você marcou "Sem arroz" e também escolheu arroz. Tire um dos dois.');
    }
    if (e.length) {
      setErros(e);
      return;
    }
    const nova = {
      uid: draft.editando || `m${Date.now()}`,
      tamanho: draft.tamanho,
      acomp: draft.acomp,
      proteinaId: draft.proteinaId,
      semArroz: draft.semArroz,
      obs: draft.obs,
    };
    setCart((c) => (draft.editando ? c.map((m) => (m.uid === draft.editando ? nova : m)) : [...c, nova]));
    setDraft(DRAFT_VAZIO);
    setErros([]);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function editarMarmita(uid) {
    const m = cart.find((x) => x.uid === uid);
    if (!m) return;
    setSecao('marmita');
    setDraft({ tamanho: m.tamanho, acomp: m.acomp, proteinaId: m.proteinaId, semArroz: m.semArroz, obs: m.obs || {}, editando: uid });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function adicionarPrato() {
    const it = mapa.get(draftPrato.itemId);
    const e = [];
    if (!it) e.push('Escolha o prato.');
    if (!draftPrato.tamanho) e.push('Escolha o tamanho (Pequena ou Grande).');
    else if (it && !precoPrato(it, draftPrato.tamanho)) e.push('Este tamanho não está disponível para este item.');
    if (e.length) {
      setErros(e);
      return;
    }
    setPratosCart((l) => [
      ...l,
      { uid: `p${Date.now()}`, itemId: draftPrato.itemId, tamanho: draftPrato.tamanho, obs: draftPrato.obs },
    ]);
    setDraftPrato(PRATO_VAZIO);
    setErros([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function mudarQtd(id, delta) {
    setQtds((q) => ({ ...q, [id]: Math.max(0, Math.min(20, (q[id] || 0) + delta)) }));
  }

  function continuarDoPasso1() {
    if (draftTemAlgo || pratoTemAlgo) {
      setErros([
        draftTemAlgo
          ? 'Você começou a montar uma marmita. Toque em "Adicionar esta marmita ao pedido" para guardá-la.'
          : 'Você começou a escolher um item. Toque em "Adicionar ao pedido" para guardá-lo.',
      ]);
      return;
    }
    if (cart.length + pratosCart.length === 0) {
      setErros(['Escolha pelo menos uma marmita, prato fechado ou porção para continuar.']);
      return;
    }
    setErros([]);
    setPasso(2);
    window.scrollTo({ top: 0 });
  }

  function setCampo(campo, valor) {
    setForm((f) => ({ ...f, [campo]: valor }));
  }

  // Monta e valida o pedido com os dados mais recentes (config e itens).
  function montarPedido(configAtual, mapaAtual) {
    const problemas = [];
    const ms = resolverMarmitas(cart, mapaAtual, configAtual);
    const ps = resolverPratos(pratosCart, mapaAtual);
    const bs = resolverQuantidades(qtds, mapaAtual, 'bebida', configAtual);
    const as = resolverQuantidades(qtds, mapaAtual, 'avulso', configAtual);

    const indisponiveis = new Set();
    const checar = (id, padrao) => {
      const it = mapaAtual.get(id);
      if (!it || it.disponivel === false) indisponiveis.add(it?.nome || padrao);
    };
    cart.forEach((m) => {
      m.acomp.forEach((id) => checar(id, 'um item'));
      if (m.proteinaId !== 'nenhuma') checar(m.proteinaId, 'uma proteína');
    });
    pratosCart.forEach((p) => checar(p.itemId, 'um prato'));
    Object.keys(qtds).forEach((id) => {
      if (qtds[id] > 0) checar(id, 'um item');
    });
    if (indisponiveis.size) {
      problemas.push(`Acabou agora: ${[...indisponiveis].join(', ')}. Volte e escolha outra opção antes de enviar.`);
    }
    if (ms.some((m) => m.preco === null) || ps.some((p) => p.preco === null)) {
      problemas.push('Não foi possível calcular o preço de um item. Avise o restaurante.');
    }

    const nome = form.nome.trim();
    if (nome.length < 2) problemas.push('Escreva seu nome.');
    const telBruto = form.telefone.trim();
    const telefone = normalizarTelefone(telBruto);
    if (telBruto && !telefone) problemas.push('Confira o telefone: use DDD + número, por exemplo 31 99999-8888 (ou deixe vazio).');
    if (!form.tipo) problemas.push('Escolha entre entrega ou retirada.');
    const bairro = bairroFinal(form);
    if (form.tipo === 'entrega') {
      if (!form.rua.trim()) problemas.push('Escreva o nome da rua.');
      if (!form.numero.trim()) problemas.push('Escreva o número da casa.');
      if (!bairro) problemas.push('Escolha ou escreva o bairro.');
    }
    if (!form.pagamento) problemas.push('Escolha a forma de pagamento.');

    const taxa =
      form.tipo === 'entrega' && form.bairro && form.bairro !== '__outro'
        ? taxaDoBairro(configAtual, form.bairro)
        : null;
    const c = calcularPedido({
      marmitas: ms.filter((m) => m.preco !== null),
      pratos: ps.filter((p) => p.preco !== null),
      bebidas: bs,
      avulsos: as,
      tipo: form.tipo,
      taxaEntrega: taxa,
    });

    let trocoPara = null;
    if (form.pagamento === 'dinheiro') {
      if (form.precisaTroco === null) {
        problemas.push('Diga se precisa de troco.');
      } else if (form.precisaTroco) {
        const valor = parseReais(form.trocoPara);
        const t = calcularTroco(c.total, valor);
        if (!t.ok) problemas.push(t.erro);
        else trocoPara = valor;
      }
    }

    const pedido = {
      nome,
      telefone,
      tipo: form.tipo,
      endereco:
        form.tipo === 'entrega'
          ? {
              rua: form.rua.trim(),
              numero: form.numero.trim(),
              bairro,
              complemento: form.complemento.trim(),
              referencia: form.referencia.trim(),
            }
          : {},
      taxaEntrega: form.tipo === 'entrega' && !c.taxaAConfirmar ? c.taxa : null,
      taxaAConfirmar: c.taxaAConfirmar,
      pagamento: form.pagamento,
      trocoPara,
      marmitas: ms.map(({ tamanho, acompanhamentos, proteina, grupoPreco, precoBase, acrescimos, obsItens, preco }) => ({
        tamanho,
        acompanhamentos,
        proteina,
        grupoPreco,
        precoBase,
        acrescimos,
        obsItens,
        preco,
      })),
      pratos: ps.map(({ tipo: t, nome: n, tamanho, preco, obs }) => ({ tipo: t, nome: n, tamanho, preco, obs })),
      bebidas: bs,
      avulsos: as,
      observacoes: form.obs.trim().slice(0, 300),
      subtotal: c.subtotal,
      total: c.total,
      status: 'novo',
    };
    return { pedido, problemas };
  }

  async function enviar() {
    if (enviando) return;
    setErros([]);
    setEnviando(true);
    try {
      // Confere de novo, com dados frescos, se nada acabou e se os preços continuam os mesmos.
      const [snapItens, snapConfig] = await Promise.all([
        getDocs(collection(fb.db, 'items')),
        getDoc(doc(fb.db, 'config', 'restaurante')),
      ]);
      const configAtual = mesclarConfig(snapConfig.exists() ? snapConfig.data() : null);
      const mapaAtual = new Map(snapItens.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
      const numeroLoja = numeroWhatsApp(configAtual.whatsapp);

      if (configAtual.aceitandoPedidos === false) {
        setErros(['O restaurante não está recebendo pedidos pelo link neste momento.']);
        return;
      }
      if (!numeroLoja) {
        setErros(['O WhatsApp do restaurante ainda não foi configurado. Avise o restaurante.']);
        return;
      }

      const { pedido, problemas } = montarPedido(configAtual, mapaAtual);
      if (problemas.length) {
        setErros(problemas);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const ref = await addDoc(collection(fb.db, 'orders'), { ...limparParaCriar(pedido), createdAt: serverTimestamp() });
      const codigo = ref.id.slice(0, 5).toUpperCase();
      const texto = montarMensagem({ restaurante: configAtual.nome, pedido, ref: codigo });
      const url = linkWhatsApp(numeroLoja, texto);

      try {
        localStorage.setItem(
          CHAVE_SALVA,
          JSON.stringify({
            nome: form.nome,
            telefone: form.telefone,
            rua: form.rua,
            numero: form.numero,
            bairro: form.bairro,
            bairroOutro: form.bairroOutro,
            complemento: form.complemento,
            referencia: form.referencia,
          })
        );
      } catch (e) {
        /* ignora */
      }

      setResultado({ url, texto, codigo, total: pedido.total });
      setPasso(4);
      window.scrollTo({ top: 0 });
      setTimeout(() => {
        window.location.href = url;
      }, 400);
    } catch (e) {
      setErros(['Não consegui enviar o pedido. Confira a internet e tente de novo.']);
    } finally {
      setEnviando(false);
    }
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(resultado.texto);
      setCopiado(true);
    } catch (e) {
      setCopiado(false);
    }
  }

  function novoPedido() {
    setCart([]);
    setPratosCart([]);
    setQtds({});
    setDraft(DRAFT_VAZIO);
    setDraftPrato(PRATO_VAZIO);
    setSecao('marmita');
    setForm((f) => ({
      ...FORM_VAZIO,
      nome: f.nome,
      telefone: f.telefone,
      rua: f.rua,
      numero: f.numero,
      bairro: f.bairro,
      bairroOutro: f.bairroOutro,
      complemento: f.complemento,
      referencia: f.referencia,
    }));
    setResultado(null);
    setPasso(1);
  }

  if (!firebaseConfigurado || fb === null) return <SetupNotice />;
  if (fb === undefined || items === null) {
    return (
      <div className="container">
        <h1>{config.nome}</h1>
        <p className="muted">{erroDados || 'Carregando o cardápio...'}</p>
      </div>
    );
  }

  const semMarmita = acompPorGrupo.length === 0 && proteinas.filter((p) => p.disponivel !== false).length === 0;
  const hoje = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

  // ---------- Tela final ----------
  if (passo === 4 && resultado) {
    return (
      <div className="container">
        <h1>{config.nome}</h1>
        <div className="goodbox">
          <h2>Pedido registrado!</h2>
          <p>
            Código <b>{resultado.codigo}</b> · Total <b>{formatBRL(resultado.total)}</b>
          </p>
        </div>
        <div className="info">
          <b>Falta só um passo:</b> toque no botão verde para abrir o WhatsApp e depois toque em <b>Enviar</b>. É assim que o
          restaurante confirma seu pedido.
        </div>
        <a className="btn ok full" href={resultado.url}>
          Abrir o WhatsApp e enviar
        </a>
        <p className="center small muted">Se o WhatsApp não abriu sozinho, use o botão acima.</p>
        <button className="btn secondary full" onClick={copiar}>
          {copiado ? 'Mensagem copiada!' : 'Copiar a mensagem do pedido'}
        </button>
        <p style={{ marginTop: 24 }}>
          <button className="btn secondary full" onClick={novoPedido}>
            Fazer outro pedido
          </button>
        </p>
      </div>
    );
  }

  const aceitando = config.aceitandoPedidos !== false;
  const itemPrato = mapa.get(draftPrato.itemId);
  const secaoAtual = SECOES.find((s) => s.id === secao) || SECOES[0];

  return (
    <>
      <div className="container">
        <h1>{config.nome}</h1>
        <p className="muted" style={{ textTransform: 'capitalize' }}>Cardápio de {hoje}</p>
        <div className="steps" aria-label={`Passo ${passo} de 3`}>
          <span className={passo >= 1 ? 'on' : ''} />
          <span className={passo >= 2 ? 'on' : ''} />
          <span className={passo >= 3 ? 'on' : ''} />
        </div>
        <p className="small muted">
          Passo {passo} de 3 — {passo === 1 ? 'Monte seu pedido' : passo === 2 ? 'Bebidas e outros itens' : 'Entrega e pagamento'}
        </p>

        {!aceitando && (
          <div className="alert">No momento o restaurante não está recebendo pedidos por este link.</div>
        )}
        {erroDados && <div className="alert">{erroDados}</div>}
        {erros.length > 0 && (
          <div className="alert" role="alert">
            <b>Confira antes de continuar:</b>
            <ul>{erros.map((e, i) => <li key={i}>{e}</li>)}</ul>
          </div>
        )}

        {/* ---------- PASSO 1 ---------- */}
        {passo === 1 && (
          <>
            <div className="secoes" role="tablist">
              {SECOES.map((s) => (
                <button
                  key={s.id}
                  role="tab"
                  aria-selected={secao === s.id}
                  className={`secao ${secao === s.id ? 'on' : ''}`}
                  disabled={!s.ativo}
                  onClick={() => { setErros([]); setSecao(s.id); }}
                >
                  {s.nome}
                  {!s.ativo && <span className="price">indisponível</span>}
                </button>
              ))}
            </div>

            {secao === 'marmita' && (semMarmita ? (
              <div className="info">O cardápio de marmitas de hoje ainda não foi publicado. Volte daqui a pouco.</div>
            ) : (
              <div className="card">
                <h2>{draft.editando ? 'Editando a marmita' : `Marmita ${cart.length + 1}`}</h2>

                <h3>1. Tamanho</h3>
                <div className="chips">
                  {Object.entries(TAMANHOS).map(([k, nome]) => (
                    <button
                      key={k}
                      className={`chip ${draft.tamanho === k ? 'on' : ''}`}
                      onClick={() => { setErros([]); setDraft((d) => ({ ...d, tamanho: k })); }}
                    >
                      {nome}
                    </button>
                  ))}
                </div>

                <h3>
                  2. Acompanhamentos <span className="counter">{draft.acomp.length} de {max}</span>
                </h3>
                <p className="small muted">Escolha até {max}. Pode escolher menos.</p>

                {config.semArrozAtivo !== false && (
                  <div className="chips" style={{ margin: '8px 0' }}>
                    <button
                      className={`chip ${draft.semArroz ? 'on' : ''}`}
                      aria-pressed={draft.semArroz}
                      onClick={() => { setErros([]); setDraft((d) => ({ ...d, semArroz: !d.semArroz })); }}
                    >
                      Sem arroz
                      <span className="price">{precoSemArroz > 0 ? `+ ${formatBRL(precoSemArroz)}` : 'sem custo extra'}</span>
                    </button>
                  </div>
                )}

                {acompPorGrupo.map((g) => {
                  const marcados = g.lista.filter((it) => draft.acomp.includes(it.id));
                  return (
                    <div key={g.id}>
                      <p style={{ fontWeight: 700, margin: '12px 0 6px' }}>{g.nome}</p>
                      <div className="chips">
                        {g.lista.map((it) => {
                          const on = draft.acomp.includes(it.id);
                          const esgotado = it.disponivel === false;
                          const cheio = !on && draft.acomp.length >= max;
                          return (
                            <button
                              key={it.id}
                              className={`chip ${on ? 'on' : ''}`}
                              disabled={esgotado || cheio}
                              onClick={() => toggleAcomp(it.id)}
                              aria-pressed={on}
                            >
                              {it.nome}
                              {esgotado && <span className="price">esgotado</span>}
                              {!esgotado && it.acrescimo > 0 && <span className="price">+ {formatBRL(it.acrescimo)}</span>}
                            </button>
                          );
                        })}
                      </div>
                      {marcados.map((it) => (
                        <div className="obs-item" key={it.id}>
                          <label htmlFor={`obs-${it.id}`}>{it.nome}:</label>
                          <input
                            id={`obs-${it.id}`}
                            type="text"
                            maxLength={100}
                            placeholder="Observação (ex.: pouco)"
                            value={draft.obs[it.id] || ''}
                            onChange={(e) => setObs(it.id, e.target.value)}
                          />
                        </div>
                      ))}
                    </div>
                  );
                })}
                {draft.acomp.length >= max && <p className="small counter">Você já escolheu {max}. Para trocar, desmarque um.</p>}

                <h3>3. Proteína</h3>
                <p className="small muted">Escolha uma, ou nenhuma.</p>
                <div className="chips">
                  {config.precoSemProteinaConfirmado && (
                    <button
                      className={`chip ${draft.proteinaId === 'nenhuma' ? 'on' : ''}`}
                      onClick={() => escolherProteina('nenhuma')}
                    >
                      Sem proteína
                      <span className="price">
                        {draft.tamanho ? formatBRL(precoMarmita(config, draft.tamanho, config.grupoSemProteina)) : 'escolha o tamanho'}
                      </span>
                    </button>
                  )}
                  {proteinas.map((p) => {
                    const on = draft.proteinaId === p.id;
                    const esgotado = p.disponivel === false;
                    return (
                      <button
                        key={p.id}
                        className={`chip ${on ? 'on' : ''}`}
                        disabled={esgotado}
                        onClick={() => escolherProteina(p.id)}
                      >
                        {p.nome}
                        <span className="price">
                          {esgotado ? 'esgotado' : draft.tamanho ? formatBRL(precoMarmita(config, draft.tamanho, p.grupo)) : 'escolha o tamanho'}
                          {!esgotado && p.acrescimo > 0 ? ` + ${formatBRL(p.acrescimo)}` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {draft.proteinaId && draft.proteinaId !== 'nenhuma' && mapa.get(draft.proteinaId) && (
                  <div className="obs-item">
                    <label htmlFor="obs-prot">{mapa.get(draft.proteinaId).nome}:</label>
                    <input
                      id="obs-prot"
                      type="text"
                      maxLength={100}
                      placeholder="Observação (ex.: bem passado)"
                      value={draft.obs[draft.proteinaId] || ''}
                      onChange={(e) => setObs(draft.proteinaId, e.target.value)}
                    />
                  </div>
                )}

                <p style={{ marginTop: 18 }}>
                  <button className="btn full" onClick={adicionarMarmita} disabled={!aceitando}>
                    {draft.editando ? 'Salvar alterações da marmita' : 'Adicionar esta marmita ao pedido'}
                  </button>
                </p>
                {draftTemAlgo && !draft.editando && (
                  <button className="btn secondary small" onClick={() => setDraft(DRAFT_VAZIO)}>
                    Limpar escolhas
                  </button>
                )}
              </div>
            ))}

            {secao !== 'marmita' && (
              <div className="card">
                <h2>{secaoAtual.nome}</h2>
                <h3>1. Escolha o item</h3>
                <div className="chips">
                  {pratosPorTipo[secao].map((it) => {
                    const esgotado = it.disponivel === false;
                    return (
                      <button
                        key={it.id}
                        className={`chip ${draftPrato.itemId === it.id ? 'on' : ''}`}
                        disabled={esgotado}
                        onClick={() => { setErros([]); setDraftPrato((d) => ({ ...d, itemId: it.id, tamanho: precoPrato(it, d.tamanho) ? d.tamanho : null })); }}
                      >
                        {it.nome}
                        {esgotado && <span className="price">esgotado</span>}
                      </button>
                    );
                  })}
                </div>

                <h3>2. Tamanho</h3>
                <div className="chips">
                  {Object.entries(TAMANHOS_PRATO).map(([k, nome]) => {
                    const p = itemPrato ? precoPrato(itemPrato, k) : null;
                    return (
                      <button
                        key={k}
                        className={`chip ${draftPrato.tamanho === k ? 'on' : ''}`}
                        disabled={Boolean(itemPrato) && !p}
                        onClick={() => { setErros([]); setDraftPrato((d) => ({ ...d, tamanho: k })); }}
                      >
                        {nome}
                        <span className="price">{itemPrato ? (p ? formatBRL(p) : 'indisponível') : 'escolha o item'}</span>
                      </button>
                    );
                  })}
                </div>

                <h3>3. Observação</h3>
                <p className="small muted">
                  {secao === 'pf'
                    ? 'Quer tirar algum item do prato? Escreva aqui. Não é possível acrescentar itens.'
                    : 'Se quiser, escreva uma observação.'}
                </p>
                <input
                  type="text"
                  maxLength={200}
                  placeholder={secao === 'pf' ? 'Ex.: sem salada' : 'Observação (se quiser)'}
                  value={draftPrato.obs}
                  onChange={(e) => setDraftPrato((d) => ({ ...d, obs: e.target.value }))}
                />

                <p style={{ marginTop: 18 }}>
                  <button className="btn full" onClick={adicionarPrato} disabled={!aceitando}>
                    Adicionar ao pedido
                  </button>
                </p>
              </div>
            )}

            {(cart.length > 0 || pratosCart.length > 0) && (
              <div className="card">
                <h2>Seu pedido até agora</h2>
                {marmitas.map((m, i) => (
                  <div className="item-line" key={m.uid} style={{ alignItems: 'flex-start' }}>
                    <div>
                      <b>Marmita {i + 1} — {TAMANHOS[m.tamanho]}</b> · {formatBRL(m.preco)}
                      <div className="small muted">
                        {m.acompanhamentos.length ? m.acompanhamentos.join(', ') : 'Sem acompanhamentos'}
                      </div>
                      <div className="small">{m.proteina ? m.proteina.nome : 'Sem proteína'}</div>
                      {m.acrescimos.map((a) => (
                        <div className="small" key={a.ref}>{a.nome} (+{formatBRL(a.valor)})</div>
                      ))}
                      {m.obsItens.map((o) => (
                        <div className="small muted" key={o.item}>{o.item}: {o.obs}</div>
                      ))}
                    </div>
                    <div className="row" style={{ flexShrink: 0 }}>
                      <button className="btn secondary small" onClick={() => editarMarmita(m.uid)}>Editar</button>
                      <button className="btn danger small" onClick={() => setCart((c) => c.filter((x) => x.uid !== m.uid))}>Tirar</button>
                    </div>
                  </div>
                ))}
                {pratos.map((p) => (
                  <div className="item-line" key={p.uid} style={{ alignItems: 'flex-start' }}>
                    <div>
                      <b>{p.tipo === 'porcao' ? 'Porção' : 'Prato fechado'} — {p.nome}</b> · {formatBRL(p.preco)}
                      <div className="small muted">{TAMANHOS_PRATO[p.tamanho]}{p.obs ? ` · ${p.obs}` : ''}</div>
                    </div>
                    <button className="btn danger small" onClick={() => setPratosCart((l) => l.filter((x) => x.uid !== p.uid))}>Tirar</button>
                  </div>
                ))}
                <p className="small muted" style={{ marginTop: 10 }}>
                  Quer mais alguma coisa? É só montar de novo acima.
                </p>
              </div>
            )}
          </>
        )}

        {/* ---------- PASSO 2 ---------- */}
        {passo === 2 && (
          <div className="card">
            <h2>Quer mais alguma coisa?</h2>
            <p className="small muted">Pode pular. Bebidas e outros itens são cobrados à parte.</p>
            {extrasPorGrupo.length === 0 && <p className="muted">Hoje não há bebidas ou outros itens para pedir pelo link.</p>}
            {extrasPorGrupo.map((g) => (
              <div key={g.id}>
                <h3>{g.nome}</h3>
                {g.lista.map((it) => {
                  const esgotado = it.disponivel === false;
                  return (
                    <div className="item-line" key={it.id}>
                      <div>
                        <b>{it.nome}</b> {it.volume && <span className="muted">{it.volume}</span>}
                        <div className="small">{esgotado ? 'esgotado' : formatBRL(it.preco)}</div>
                      </div>
                      {!esgotado && (
                        <div className="qty">
                          <button aria-label={`Tirar um ${it.nome}`} onClick={() => mudarQtd(it.id, -1)}>−</button>
                          <span className="n">{qtds[it.id] || 0}</span>
                          <button aria-label={`Colocar um ${it.nome}`} onClick={() => mudarQtd(it.id, 1)}>+</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {/* ---------- PASSO 3 ---------- */}
        {passo === 3 && (
          <>
            <div className="card">
              <h2>Seus dados</h2>
              <label className="field" htmlFor="tel">Telefone com DDD (se quiser)</label>
              <input
                id="tel"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="31 99999-8888"
                value={form.telefone}
                onChange={(e) => setCampo('telefone', e.target.value)}
              />
              {clienteAchado ? (
                <div className="goodbox small">
                  Encontramos seu cadastro, <b>{clienteAchado.nome}</b>. Seus dados foram preenchidos: confira abaixo.
                </div>
              ) : (
                <p className="small muted">Se você já tem cadastro no restaurante, digite o telefone e seus dados aparecem sozinhos.</p>
              )}

              <label className="field" htmlFor="nome">Seu nome</label>
              <input id="nome" type="text" autoComplete="name" value={form.nome} onChange={(e) => setCampo('nome', e.target.value)} />

              <label className="field">Como você quer receber?</label>
              <div className="chips">
                <button className={`chip ${form.tipo === 'entrega' ? 'on' : ''}`} onClick={() => setCampo('tipo', 'entrega')}>Entrega em casa</button>
                <button className={`chip ${form.tipo === 'retirada' ? 'on' : ''}`} onClick={() => setCampo('tipo', 'retirada')}>Retirar no restaurante</button>
              </div>

              {form.tipo === 'retirada' && <div className="info">Você vai buscar o pedido no restaurante. Sem taxa de entrega.</div>}

              {form.tipo === 'entrega' && (
                <>
                  <label className="field" htmlFor="rua">Rua</label>
                  <input id="rua" type="text" autoComplete="street-address" value={form.rua} onChange={(e) => setCampo('rua', e.target.value)} />
                  <label className="field" htmlFor="numero">Número</label>
                  <input id="numero" type="text" value={form.numero} onChange={(e) => setCampo('numero', e.target.value)} />
                  <label className="field" htmlFor="bairro">Bairro</label>
                  <select id="bairro" value={form.bairro} onChange={(e) => setCampo('bairro', e.target.value)}>
                    <option value="">Escolha seu bairro</option>
                    {config.bairros.map((b) => (
                      <option key={b.nome} value={b.nome}>{b.nome} — entrega {formatBRL(b.taxa)}</option>
                    ))}
                    <option value="__outro">Outro bairro (o restaurante confirma a taxa)</option>
                  </select>
                  {form.bairro === '__outro' && (
                    <>
                      <label className="field" htmlFor="bairroOutro">Qual é o bairro?</label>
                      <input id="bairroOutro" type="text" value={form.bairroOutro} onChange={(e) => setCampo('bairroOutro', e.target.value)} />
                    </>
                  )}
                  <label className="field" htmlFor="compl">Complemento (se tiver)</label>
                  <input id="compl" type="text" value={form.complemento} onChange={(e) => setCampo('complemento', e.target.value)} />
                  <label className="field" htmlFor="ref">Ponto de referência (se quiser)</label>
                  <input id="ref" type="text" value={form.referencia} onChange={(e) => setCampo('referencia', e.target.value)} />
                </>
              )}
            </div>

            <div className="card">
              <h2>Pagamento</h2>
              <div className="chips">
                {Object.entries(PAGAMENTOS).map(([k, nome]) => (
                  <button key={k} className={`chip ${form.pagamento === k ? 'on' : ''}`} onClick={() => setCampo('pagamento', k)}>{nome}</button>
                ))}
              </div>
              {form.pagamento === 'pix' && <PixBox pix={config.pix} />}
              {form.pagamento === 'dinheiro' && (
                <>
                  <label className="field">Precisa de troco?</label>
                  <div className="chips">
                    <button className={`chip ${form.precisaTroco === false ? 'on' : ''}`} onClick={() => setCampo('precisaTroco', false)}>Não</button>
                    <button className={`chip ${form.precisaTroco === true ? 'on' : ''}`} onClick={() => setCampo('precisaTroco', true)}>Sim</button>
                  </div>
                  {form.precisaTroco === true && (
                    <>
                      <label className="field" htmlFor="troco">Troco para quanto?</label>
                      <input id="troco" type="text" inputMode="decimal" placeholder="Ex.: 50" value={form.trocoPara} onChange={(e) => setCampo('trocoPara', e.target.value)} />
                      {(() => {
                        const v = parseReais(form.trocoPara);
                        if (v === null || v === 0) return null;
                        const t = calcularTroco(calc.total, v);
                        return t.ok
                          ? <p className="small"><b>Seu troco será de {formatBRL(t.troco)}</b></p>
                          : <p className="small" style={{ color: 'var(--warn)' }}>{t.erro}</p>;
                      })()}
                    </>
                  )}
                </>
              )}
            </div>

            <div className="card">
              <label className="field" htmlFor="obs" style={{ marginTop: 0 }}>Alguma observação?</label>
              <textarea id="obs" maxLength={300} value={form.obs} onChange={(e) => setCampo('obs', e.target.value)} />
            </div>

            <div className="card">
              <h2>Resumo</h2>
              {marmitas.map((m, i) => (
                <div className="item-line" key={m.uid}>
                  <span>
                    Marmita {i + 1} ({TAMANHOS[m.tamanho]}){m.proteina ? ` · ${m.proteina.nome}` : ' · sem proteína'}
                    {m.acrescimos.length > 0 && <span className="small muted"> · {m.acrescimos.map((a) => a.nome).join(', ')}</span>}
                  </span>
                  <b>{formatBRL(m.preco)}</b>
                </div>
              ))}
              {pratos.map((p) => (
                <div className="item-line" key={p.uid}>
                  <span>{p.tipo === 'porcao' ? 'Porção' : 'Prato fechado'} · {p.nome} ({TAMANHOS_PRATO[p.tamanho]})</span>
                  <b>{formatBRL(p.preco)}</b>
                </div>
              ))}
              {bebidas.map((b, i) => (
                <div className="item-line" key={`b${i}`}>
                  <span>{b.qtd}x {b.nome}</span>
                  <b>{formatBRL(b.precoUnit * b.qtd)}</b>
                </div>
              ))}
              {avulsos.map((a, i) => (
                <div className="item-line" key={`a${i}`}>
                  <span>{a.qtd}x {a.nome}</span>
                  <b>{formatBRL(a.precoUnit * a.qtd)}</b>
                </div>
              ))}
              {tipo === 'entrega' && (
                <div className="item-line">
                  <span>Entrega {bairroSel ? `(${bairroSel})` : ''}</span>
                  <b>{calc.taxaAConfirmar ? 'a confirmar' : formatBRL(calc.taxa)}</b>
                </div>
              )}
              <div className="item-line" style={{ fontSize: 22 }}>
                <b>Total</b>
                <b>{formatBRL(calc.total)}</b>
              </div>
              {calc.taxaAConfirmar && tipo === 'entrega' && (
                <p className="small muted">O restaurante vai confirmar o valor da entrega pelo WhatsApp.</p>
              )}
            </div>
          </>
        )}
      </div>

      {/* ---------- Barra fixa ---------- */}
      <div className="bar">
        <div className="inner">
          {passo > 1 && (
            <button className="btn secondary" style={{ flex: '0 0 auto' }} onClick={() => { setErros([]); setPasso(passo - 1); window.scrollTo({ top: 0 }); }}>
              Voltar
            </button>
          )}
          <span className="total">{formatBRL(calc.total)}</span>
          {passo === 1 && <button className="btn" onClick={continuarDoPasso1} disabled={!aceitando}>Continuar</button>}
          {passo === 2 && <button className="btn" onClick={() => { setPasso(3); window.scrollTo({ top: 0 }); }}>Continuar</button>}
          {passo === 3 && (
            <button className="btn ok" onClick={enviar} disabled={enviando || !aceitando}>
              {enviando ? 'Enviando...' : 'Enviar pedido'}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
