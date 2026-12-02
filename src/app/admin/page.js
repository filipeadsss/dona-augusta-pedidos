'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getFirebase, firebaseConfigurado } from '@/lib/firebase';
import SetupNotice from '@/components/SetupNotice';
import Comanda from '@/components/Comanda';
import Pedidos from '@/components/Pedidos';
import Clientes from '@/components/Clientes';
import { inicioPeriodo } from '@/lib/periodos';
import {
  SEED_ITEMS,
  DEFAULT_CONFIG,
  TIPOS_CHAVE_PIX,
  TIPOS_GRUPO,
  mesclarConfig,
} from '@/lib/defaults';
import { centavosParaCampo, formatBRL, parseReais } from '@/lib/money';
import { numeroWhatsApp } from '@/lib/message';

const porOrdem = (a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || String(a.nome).localeCompare(String(b.nome), 'pt-BR');
export default function Admin() {
  const [fb, setFb] = useState(undefined);
  const [user, setUser] = useState(undefined);
  const [aba, setAba] = useState('pedidos');
  const [config, setConfig] = useState(null);
  const [items, setItems] = useState([]);
  const [pedidos, setPedidos] = useState([]);
  const [semPermissao, setSemPermissao] = useState(false);
  const [imprimir, setImprimir] = useState(null);
  const anteriorNovos = useRef(null);
  const silenciarAte = useRef(0);
  const [filtro, setFiltro] = useState('ativos');
  const [novos, setNovos] = useState(0);
  const [clientes, setClientes] = useState([]);
  const [novoPara, setNovoPara] = useState(null);
  const [msgConfig, setMsgConfig] = useState('');

  useEffect(() => {
    document.title = 'Painel — Restaurante Dona Augusta';
    const f = getFirebase();
    if (!f) {
      setFb(null);
      return undefined;
    }
    setFb(f);
    return onAuthStateChanged(f.auth, (u) => setUser(u || null));
  }, []);

  // Dados (só depois de entrar)
  useEffect(() => {
    if (!fb || !user) return undefined;
    setSemPermissao(false);
    const negado = (e) => {
      if (e?.code === 'permission-denied') setSemPermissao(true);
    };
    const u1 = onSnapshot(doc(fb.db, 'config', 'restaurante'), (s) => setConfig(s.exists() ? s.data() : false), negado);
    const u2 = onSnapshot(collection(fb.db, 'items'), (s) => setItems(s.docs.map((d) => ({ id: d.id, ...d.data() }))), negado);
    // Contador de pedidos novos (independe do filtro da lista): alimenta o aviso sonoro e o título.
    const u3 = onSnapshot(query(collection(fb.db, 'orders'), where('status', '==', 'novo')), (s) => setNovos(s.size), negado);
    const u4 = onSnapshot(collection(fb.db, 'clientes'), (s) => setClientes(s.docs.map((d) => ({ telefone: d.id, ...d.data() }))), () => {});
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [fb, user]);

  // Lista de pedidos conforme o filtro escolhido
  useEffect(() => {
    if (!fb || !user) return undefined;
    const negado = (e) => {
      if (e?.code === 'permission-denied') setSemPermissao(true);
    };
    const col = collection(fb.db, 'orders');
    let q;
    if (filtro === 'ativos') {
      q = query(col, where('status', 'in', ['novo', 'confirmado', 'preparo', 'pronto', 'saiu']));
    } else if (filtro === 'todos') {
      q = query(col, orderBy('createdAt', 'desc'), limit(500));
    } else {
      q = query(col, where('createdAt', '>=', Timestamp.fromDate(inicioPeriodo(filtro))), orderBy('createdAt', 'desc'), limit(1000));
    }
    return onSnapshot(
      q,
      (s) => {
        const arr = s.docs.map((d) => ({ id: d.id, ...d.data() }));
        const t = (o) => (o.createdAt?.toMillis ? o.createdAt.toMillis() : Number.MAX_SAFE_INTEGER);
        arr.sort((a, b) => t(b) - t(a));
        setPedidos(arr);
      },
      negado
    );
  }, [fb, user, filtro]);

  // Aviso sonoro e no título quando chega pedido novo
  useEffect(() => {
    document.title = novos > 0 ? `(${novos}) NOVO PEDIDO — Dona Augusta` : 'Painel — Restaurante Dona Augusta';
    if (anteriorNovos.current !== null && novos > anteriorNovos.current && Date.now() > silenciarAte.current) {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        [0, 0.25, 0.5].forEach((t) => {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.frequency.value = 880;
          g.gain.value = 0.2;
          o.connect(g);
          g.connect(ctx.destination);
          o.start(ctx.currentTime + t);
          o.stop(ctx.currentTime + t + 0.15);
        });
      } catch (e) {
        /* sem som */
      }
    }
    anteriorNovos.current = novos;
  }, [novos]);

  // Impressão: mostra a comanda, abre a janela de impressão e esconde de novo
  useEffect(() => {
    if (!imprimir || !fb) return undefined;
    const depois = () => setImprimir(null);
    window.addEventListener('afterprint', depois);
    const t = setTimeout(() => {
      window.print();
      updateDoc(doc(fb.db, 'orders', imprimir.pedido.id), { impressoes: increment(1), precisaReimprimir: false }).catch(() => {});
    }, 200);
    const limpa = setTimeout(depois, 120000);
    return () => {
      clearTimeout(t);
      clearTimeout(limpa);
      window.removeEventListener('afterprint', depois);
    };
  }, [imprimir, fb]);

  if (!firebaseConfigurado || fb === null) return <SetupNotice />;
  if (fb === undefined || user === undefined) return <div className="container"><p className="muted">Carregando...</p></div>;
  if (user === null) return <Login fb={fb} />;

  const cfg = mesclarConfig(config || null);

  return (
    <>
      <div className="container wide no-print">
        <div className="row spread">
          <div>
            <h1>Painel — {cfg.nome}</h1>
            <p className="small muted">{user.email}</p>
          </div>
          <button className="btn secondary small" onClick={() => signOut(fb.auth)}>Sair</button>
        </div>

        {semPermissao && (
          <div className="alert">
            Este e-mail (<b>{user.email}</b>) não tem permissão para usar o painel. Confira se ele está na lista de
            responsáveis nas regras do Firestore (arquivo firestore.rules) e se o e-mail está verificado.
          </div>
        )}

        <div className="tabs">
          <button className={`tab ${aba === 'pedidos' ? 'on' : ''}`} onClick={() => setAba('pedidos')}>
            Pedidos{novos > 0 ? ` (${novos} novo${novos > 1 ? 's' : ''})` : ''}
          </button>
          <button className={`tab ${aba === 'clientes' ? 'on' : ''}`} onClick={() => setAba('clientes')}>Clientes</button>
          <button className={`tab ${aba === 'cardapio' ? 'on' : ''}`} onClick={() => setAba('cardapio')}>Cardápio de hoje</button>
          <button className={`tab ${aba === 'config' ? 'on' : ''}`} onClick={() => setAba('config')}>Configurações</button>
        </div>

        {aba === 'pedidos' && (
          <Pedidos
            fb={fb}
            email={user.email}
            pedidos={pedidos}
            config={cfg}
            items={items}
            clientes={clientes}
            novoPara={novoPara}
            onNovoParaUsado={() => setNovoPara(null)}
            filtro={filtro}
            setFiltro={setFiltro}
            silenciarAte={silenciarAte}
            onPrint={(pedido, copia) => setImprimir({ pedido, copia })}
          />
        )}
        {aba === 'clientes' && (
          <Clientes
            fb={fb}
            config={cfg}
            clientes={clientes}
            onNovoPedido={(c) => {
              setNovoPara(c);
              setAba('pedidos');
            }}
          />
        )}
        {aba === 'cardapio' && <Cardapio fb={fb} items={items} cfg={cfg} configExiste={config !== false && config !== null} />}
        {aba === 'config' && <Configuracoes key={JSON.stringify(config)} fb={fb} config={cfg} msg={msgConfig} setMsg={setMsgConfig} />}
      </div>

      {imprimir && (
        <Comanda pedido={imprimir.pedido} restaurante={cfg.nome} largura={cfg.larguraPapel} copia={imprimir.copia} />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ Login */

function Login({ fb }) {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');

  async function google() {
    setErro('');
    try {
      await signInWithPopup(fb.auth, new GoogleAuthProvider());
    } catch (e) {
      setErro(
        e?.code === 'auth/unauthorized-domain'
          ? 'Este endereço do site ainda não foi autorizado no Firebase (Authentication > Configurações > Domínios autorizados).'
          : 'Não foi possível entrar com o Google. Tente de novo.'
      );
    }
  }

  async function emailSenha(ev) {
    ev.preventDefault();
    setErro('');
    try {
      await signInWithEmailAndPassword(fb.auth, email.trim(), senha);
    } catch (e) {
      setErro('E-mail ou senha incorretos.');
    }
  }

  return (
    <div className="container">
      <h1>Painel do restaurante</h1>
      <div className="card">
        <p>Entre com o e-mail autorizado.</p>
        <button className="btn full" onClick={google}>Entrar com o Google</button>
        <p className="center muted small">ou</p>
        <form onSubmit={emailSenha}>
          <label className="field" htmlFor="em">E-mail</label>
          <input id="em" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          <label className="field" htmlFor="se">Senha</label>
          <input id="se" type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
          <p><button className="btn secondary full" type="submit">Entrar com e-mail e senha</button></p>
        </form>
        {erro && <div className="alert">{erro}</div>}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- Cardápio */

const novoIdGrupo = () => `g-${Date.now().toString(36)}`;

function Cardapio({ fb, items, cfg, configExiste }) {
  const [msg, setMsg] = useState('');
  const [novoNome, setNovoNome] = useState('');
  const [novoTipo, setNovoTipo] = useState('acomp');
  const grupos = cfg.grupos;

  async function salvarGrupos(lista) {
    const limpa = lista.map((g, i) => {
      const o = { id: g.id, nome: g.nome, tipo: g.tipo, ordem: i + 1 };
      if (g.fixo) o.fixo = true;
      return o;
    });
    try {
      await setDoc(doc(fb.db, 'config', 'restaurante'), { grupos: limpa }, { merge: true });
      return true;
    } catch (e) {
      setMsg('Não consegui salvar os grupos. Tente de novo.');
      return false;
    }
  }

  async function moverGrupo(i, dir) {
    const lista = [...grupos];
    const j = i + dir;
    if (j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    await salvarGrupos(lista);
  }

  async function renomearGrupo(id, nome) {
    const n = nome.trim();
    if (!n) return false;
    return salvarGrupos(grupos.map((g) => (g.id === id ? { ...g, nome: n } : g)));
  }

  async function apagarGrupo(g) {
    const usado = items.some((i) => i.categoria === g.id || i.grupo === g.id);
    if (g.fixo) {
      setMsg('Este grupo é fixo e não pode ser apagado (você pode mudar o nome e a posição).');
      return;
    }
    if (usado) {
      setMsg(`O grupo "${g.nome}" ainda tem itens. Apague os itens antes de apagar o grupo.`);
      return;
    }
    if (!window.confirm(`Apagar o grupo "${g.nome}"?`)) return;
    await salvarGrupos(grupos.filter((x) => x.id !== g.id));
  }

  async function adicionarGrupo(ev) {
    ev.preventDefault();
    setMsg('');
    const n = novoNome.trim();
    if (!n) {
      setMsg('Escreva o nome do novo grupo.');
      return;
    }
    if (grupos.some((g) => g.nome.toLowerCase() === n.toLowerCase())) {
      setMsg('Já existe um grupo com esse nome.');
      return;
    }
    if (await salvarGrupos([...grupos, { id: novoIdGrupo(), nome: n, tipo: novoTipo }])) {
      setNovoNome('');
      setMsg(`Grupo "${n}" criado no fim da lista. Use as setas para mudar a posição.`);
    }
  }

  async function marcarTodos(valor) {
    if (!window.confirm(valor ? 'Marcar TUDO como disponível hoje?' : 'Marcar TUDO como esgotado? (use no começo do dia e depois marque o que tem)')) return;
    try {
      for (let i = 0; i < items.length; i += 400) {
        const b = writeBatch(fb.db);
        items.slice(i, i + 400).forEach((it) => b.update(doc(fb.db, 'items', it.id), { disponivel: valor }));
        await b.commit();
      }
    } catch (e) {
      setMsg('Não consegui atualizar. Tente de novo.');
    }
  }

  async function carregarInicial() {
    try {
      const b = writeBatch(fb.db);
      if (!configExiste) b.set(doc(fb.db, 'config', 'restaurante'), DEFAULT_CONFIG);
      const jaTem = new Set(items.map((i) => i.nome));
      SEED_ITEMS.filter((s) => !jaTem.has(s.nome)).forEach((s, idx) => {
        b.set(doc(collection(fb.db, 'items')), { ...s, disponivel: true, ordem: idx + 1 });
      });
      await b.commit();
      setMsg('Configuração inicial carregada. Agora cadastre os acompanhamentos e proteínas.');
    } catch (e) {
      setMsg('Não consegui carregar a configuração inicial (confira as regras do Firestore e o e-mail autorizado).');
    }
  }

  const listaDoGrupo = (g) => {
    if (g.tipo === 'proteina') return items.filter((i) => i.tipo === 'proteina' && i.grupo === g.id);
    if (g.tipo === 'pf' || g.tipo === 'porcao') return items.filter((i) => i.tipo === g.tipo);
    return items.filter((i) => i.tipo === g.tipo && i.categoria === g.id);
  };

  return (
    <>
      <div className="info">
        <b>Como usar no dia a dia:</b> o que estiver marcado como “tem hoje” aparece para o cliente. Para montar o cardápio do
        dia, toque em “Esgotar tudo” e marque só o que foi feito. Se algo acabar, desmarque na hora.
      </div>
      <div className="row" style={{ marginBottom: 8 }}>
        <button className="btn secondary small" onClick={() => marcarTodos(false)}>Esgotar tudo</button>
        <button className="btn secondary small" onClick={() => marcarTodos(true)}>Marcar tudo como disponível</button>
        {items.length === 0 && <button className="btn small" onClick={carregarInicial}>Carregar configuração inicial</button>}
      </div>
      {msg && <div className="info">{msg}</div>}

      {grupos.map((g, i) => (
        <Secao
          key={g.id}
          fb={fb}
          grupo={g}
          lista={listaDoGrupo(g)}
          posicao={i}
          total={grupos.length}
          onMover={moverGrupo}
          onRenomear={renomearGrupo}
          onApagar={apagarGrupo}
          setMsg={setMsg}
        />
      ))}

      <form className="card" onSubmit={adicionarGrupo}>
        <h2>Adicionar grupo</h2>
        <p className="small muted">
          Crie grupos novos de acompanhamentos, bebidas ou itens avulsos (como a bomboniere). Prato fechado e Porção já existem acima.
        </p>
        <div className="inline-form">
          <input type="text" placeholder="Nome do grupo (ex.: Sobremesas)" value={novoNome} onChange={(e) => setNovoNome(e.target.value)} />
          <select value={novoTipo} onChange={(e) => setNovoTipo(e.target.value)} style={{ maxWidth: 280 }}>
            {Object.entries(TIPOS_GRUPO).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
          <button className="btn small" type="submit">+ Adicionar grupo</button>
        </div>
      </form>
    </>
  );
}

const TEXTO_TIPO = {
  acomp: 'Acompanhamentos da marmita',
  proteina: 'Proteínas da marmita (o preço vem da tabela do grupo)',
  pf: 'Cada prato tem preço Pequena e Grande',
  porcao: 'Cada porção tem preço Pequena e Grande',
  bebida: 'Bebidas com preço',
  avulso: 'Itens avulsos com preço',
};

function Secao({ fb, grupo, lista: listaBruta, posicao, total, onMover, onRenomear, onApagar, setMsg }) {
  const lista = [...listaBruta].sort(porOrdem);
  const [nome, setNome] = useState('');
  const [preco, setPreco] = useState('');
  const [precoG, setPrecoG] = useState('');
  const [volume, setVolume] = useState('');
  const [acrescimo, setAcrescimo] = useState('');
  const [editando, setEditando] = useState(false);
  const [novoNome, setNovoNome] = useState(grupo.nome);
  const ehPrato = grupo.tipo === 'pf' || grupo.tipo === 'porcao';
  const comPreco = grupo.tipo === 'bebida' || grupo.tipo === 'avulso';
  const comAcrescimo = grupo.tipo === 'acomp' || grupo.tipo === 'proteina';

  async function adicionar(ev) {
    ev.preventDefault();
    setMsg('');
    const n = nome.trim();
    if (!n) return;
    const dado = { nome: n, tipo: grupo.tipo, disponivel: true, ordem: (lista.at(-1)?.ordem ?? 0) + 1 };
    if (grupo.tipo === 'proteina') dado.grupo = grupo.id;
    else dado.categoria = grupo.id;
    if (comPreco) {
      const p = parseReais(preco);
      if (!p) {
        setMsg('Informe o preço (ex.: 6,50).');
        return;
      }
      dado.preco = p;
      dado.volume = volume.trim();
    }
    if (ehPrato) {
      const pp = preco.trim() ? parseReais(preco) : null;
      const pg = precoG.trim() ? parseReais(precoG) : null;
      if (!pp && !pg) {
        setMsg('Informe pelo menos um preço: Pequena ou Grande.');
        return;
      }
      if (pp) dado.precoP = pp;
      if (pg) dado.precoG = pg;
    }
    if (comAcrescimo && acrescimo.trim()) {
      const a = parseReais(acrescimo);
      if (a === null) {
        setMsg('Acréscimo inválido. Use um valor como 3,00 ou deixe vazio.');
        return;
      }
      if (a > 0) dado.acrescimo = a;
    }
    try {
      await addDoc(collection(fb.db, 'items'), dado);
      setNome('');
      setPreco('');
      setPrecoG('');
      setVolume('');
      setAcrescimo('');
    } catch (e) {
      setMsg('Não consegui salvar o item.');
    }
  }

  async function mover(i, dir) {
    const a = lista[i];
    const b = lista[i + dir];
    if (!a || !b) return;
    // Reatribui ordens sequenciais para evitar empates
    const nova = lista.map((x, idx) => ({ id: x.id, ordem: idx + 1 }));
    const t = nova[i].ordem;
    nova[i].ordem = nova[i + dir].ordem;
    nova[i + dir].ordem = t;
    const batch = writeBatch(fb.db);
    nova.forEach((x) => batch.update(doc(fb.db, 'items', x.id), { ordem: x.ordem }));
    await batch.commit().catch(() => setMsg('Não consegui reordenar.'));
  }

  async function salvarNome() {
    if (await onRenomear(grupo.id, novoNome)) setEditando(false);
  }

  return (
    <div className="card">
      <div className="row spread">
        {editando ? (
          <div className="inline-form" style={{ flex: 1, marginTop: 0 }}>
            <input type="text" value={novoNome} onChange={(e) => setNovoNome(e.target.value)} />
            <button className="btn small" onClick={salvarNome}>Salvar</button>
            <button className="btn secondary small" onClick={() => { setNovoNome(grupo.nome); setEditando(false); }}>Cancelar</button>
          </div>
        ) : (
          <h2 style={{ margin: 0 }}>{grupo.nome}</h2>
        )}
        {!editando && (
          <div className="row">
            <button className="btn secondary small" disabled={posicao === 0} onClick={() => onMover(posicao, -1)} aria-label="Subir grupo">↑ Subir</button>
            <button className="btn secondary small" disabled={posicao === total - 1} onClick={() => onMover(posicao, 1)} aria-label="Descer grupo">↓ Descer</button>
            <button className="btn secondary small" onClick={() => setEditando(true)}>Editar grupo</button>
            {!grupo.fixo && <button className="btn danger small" onClick={() => onApagar(grupo)}>Apagar grupo</button>}
          </div>
        )}
      </div>
      <p className="small muted" style={{ margin: '4px 0 8px' }}>{TEXTO_TIPO[grupo.tipo]}</p>
      {lista.length === 0 && <p className="muted small">Nenhum item cadastrado.</p>}
      {lista.map((it, i) => (
        <ItemLinha key={it.id} fb={fb} it={it} i={i} total={lista.length} mover={mover} setMsg={setMsg} />
      ))}
      <form className="inline-form" onSubmit={adicionar}>
        <input type="text" placeholder="Nome do item" value={nome} onChange={(e) => setNome(e.target.value)} />
        {comPreco && (
          <>
            <input type="text" placeholder={grupo.tipo === 'bebida' ? 'Volume (ex.: 350 ml)' : 'Descrição (opcional)'} value={volume} onChange={(e) => setVolume(e.target.value)} style={{ maxWidth: 170 }} />
            <input type="text" inputMode="decimal" placeholder="Preço" value={preco} onChange={(e) => setPreco(e.target.value)} style={{ maxWidth: 110 }} />
          </>
        )}
        {ehPrato && (
          <>
            <input type="text" inputMode="decimal" placeholder="Preço Pequena" value={preco} onChange={(e) => setPreco(e.target.value)} style={{ maxWidth: 140 }} />
            <input type="text" inputMode="decimal" placeholder="Preço Grande" value={precoG} onChange={(e) => setPrecoG(e.target.value)} style={{ maxWidth: 140 }} />
          </>
        )}
        {comAcrescimo && (
          <input type="text" inputMode="decimal" placeholder="Acréscimo R$ (se tiver)" value={acrescimo} onChange={(e) => setAcrescimo(e.target.value)} style={{ maxWidth: 190 }} />
        )}
        <button className="btn small" type="submit">Adicionar</button>
      </form>
    </div>
  );
}

function ItemLinha({ fb, it, i, total, mover, setMsg }) {
  const [edit, setEdit] = useState(false);
  const [nome, setNome] = useState(it.nome);
  const [preco, setPreco] = useState(centavosParaCampo(it.preco));
  const [precoP, setPrecoP] = useState(centavosParaCampo(it.precoP));
  const [precoG, setPrecoG] = useState(centavosParaCampo(it.precoG));
  const [volume, setVolume] = useState(it.volume || '');
  const [acrescimo, setAcrescimo] = useState(centavosParaCampo(it.acrescimo));
  const comPreco = it.tipo === 'bebida' || it.tipo === 'avulso';
  const ehPrato = it.tipo === 'pf' || it.tipo === 'porcao';
  const comAcrescimo = it.tipo === 'acomp' || it.tipo === 'proteina';

  async function salvar() {
    const dado = { nome: nome.trim() };
    if (!dado.nome) return;
    if (comPreco) {
      const p = parseReais(preco);
      if (!p) {
        setMsg('Informe um preço válido.');
        return;
      }
      dado.preco = p;
      dado.volume = volume.trim();
    }
    if (ehPrato) {
      const pp = precoP.trim() ? parseReais(precoP) : null;
      const pg = precoG.trim() ? parseReais(precoG) : null;
      if (!pp && !pg) {
        setMsg('Informe pelo menos um preço: Pequena ou Grande.');
        return;
      }
      dado.precoP = pp || deleteField();
      dado.precoG = pg || deleteField();
    }
    if (comAcrescimo) {
      const a = acrescimo.trim() ? parseReais(acrescimo) : 0;
      if (a === null) {
        setMsg('Acréscimo inválido. Use um valor como 3,00 ou deixe vazio.');
        return;
      }
      dado.acrescimo = a > 0 ? a : deleteField();
    }
    try {
      await updateDoc(doc(fb.db, 'items', it.id), dado);
      setEdit(false);
    } catch (e) {
      setMsg('Não consegui salvar.');
    }
  }

  async function remover() {
    if (!window.confirm(`Apagar "${it.nome}" de vez? Para só esconder hoje, use "tem hoje".`)) return;
    await deleteDoc(doc(fb.db, 'items', it.id)).catch(() => setMsg('Não consegui apagar.'));
  }

  if (edit) {
    return (
      <div className="inline-form" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 10 }}>
        <input type="text" value={nome} onChange={(e) => setNome(e.target.value)} />
        {comPreco && (
          <>
            <input type="text" value={volume} placeholder="Volume / descrição" onChange={(e) => setVolume(e.target.value)} style={{ maxWidth: 140 }} />
            <input type="text" inputMode="decimal" value={preco} onChange={(e) => setPreco(e.target.value)} style={{ maxWidth: 100 }} />
          </>
        )}
        {ehPrato && (
          <>
            <input type="text" inputMode="decimal" placeholder="Pequena" value={precoP} onChange={(e) => setPrecoP(e.target.value)} style={{ maxWidth: 110 }} />
            <input type="text" inputMode="decimal" placeholder="Grande" value={precoG} onChange={(e) => setPrecoG(e.target.value)} style={{ maxWidth: 110 }} />
          </>
        )}
        {comAcrescimo && (
          <input type="text" inputMode="decimal" placeholder="Acréscimo R$" value={acrescimo} onChange={(e) => setAcrescimo(e.target.value)} style={{ maxWidth: 130 }} />
        )}
        <button className="btn small" onClick={salvar}>Salvar</button>
        <button className="btn secondary small" onClick={() => setEdit(false)}>Cancelar</button>
      </div>
    );
  }

  const detalhe = comPreco
    ? ` ${it.volume || ''} — ${formatBRL(it.preco)}`
    : ehPrato
      ? ` — P ${it.precoP ? formatBRL(it.precoP) : '—'} · G ${it.precoG ? formatBRL(it.precoG) : '—'}`
      : it.acrescimo > 0
        ? ` — acréscimo ${formatBRL(it.acrescimo)}`
        : '';

  return (
    <div className="item-line">
      <label className="switch">
        <input
          type="checkbox"
          checked={it.disponivel !== false}
          onChange={(e) => updateDoc(doc(fb.db, 'items', it.id), { disponivel: e.target.checked }).catch(() => setMsg('Não consegui atualizar.'))}
        />
        <span style={{ opacity: it.disponivel === false ? 0.5 : 1 }}>
          {it.nome}
          {detalhe}
        </span>
      </label>
      <div className="row">
        <span className="small muted">{it.disponivel === false ? 'esgotado' : 'tem hoje'}</span>
        <button className="btn secondary small" disabled={i === 0} onClick={() => mover(i, -1)} aria-label="Subir">↑</button>
        <button className="btn secondary small" disabled={i === total - 1} onClick={() => mover(i, 1)} aria-label="Descer">↓</button>
        <button className="btn secondary small" onClick={() => setEdit(true)}>Editar</button>
        <button className="btn danger small" onClick={remover}>Apagar</button>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- Configurações */

function Configuracoes({ fb, config, msg, setMsg }) {
  const [f, setF] = useState({
    nome: config.nome,
    whatsapp: config.whatsapp,
    larguraPapel: config.larguraPapel,
    aceitandoPedidos: config.aceitandoPedidos !== false,
    g1P: centavosParaCampo(config.precos.g1.P),
    g1G: centavosParaCampo(config.precos.g1.G),
    g2P: centavosParaCampo(config.precos.g2.P),
    g2G: centavosParaCampo(config.precos.g2.G),
    grupoSemProteina: config.grupoSemProteina,
    precoSemProteinaConfirmado: Boolean(config.precoSemProteinaConfirmado),
    bairros: config.bairros.map((b) => ({ nome: b.nome, taxa: centavosParaCampo(b.taxa) })),
    semArrozAtivo: config.semArrozAtivo !== false,
    precoSemArroz: centavosParaCampo(config.precoSemArroz),
    pixTipo: config.pix.tipoChave,
    pixChave: config.pix.chave,
    pixFavorecido: config.pix.favorecido,
    pixBanco: config.pix.banco,
  });
  const [erros, setErros] = useState([]);

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  async function salvar() {
    setMsg('');
    const e = [];
    const p = { g1P: parseReais(f.g1P), g1G: parseReais(f.g1G), g2P: parseReais(f.g2P), g2G: parseReais(f.g2G) };
    if (Object.values(p).some((v) => !v)) e.push('Preencha os quatro preços das marmitas.');
    const zap = numeroWhatsApp(f.whatsapp);
    if (zap.length < 12) e.push('Informe o WhatsApp do restaurante com DDD (ex.: 31 99999-8888).');
    if (!f.nome.trim()) e.push('Informe o nome do restaurante.');
    const bairros = [];
    for (const b of f.bairros) {
      if (!b.nome.trim() && !b.taxa.trim()) continue;
      const t = parseReais(b.taxa);
      if (!b.nome.trim() || t === null) {
        e.push('Cada bairro precisa de nome e taxa (pode ser 0).');
        break;
      }
      bairros.push({ nome: b.nome.trim(), taxa: t });
    }
    const semArroz = f.precoSemArroz.trim() ? parseReais(f.precoSemArroz) : 0;
    if (semArroz === null) e.push('O acréscimo do "Sem arroz" está inválido (use um valor como 1,00).');
    const nomes = bairros.map((b) => b.nome.toLowerCase());
    if (new Set(nomes).size !== nomes.length) e.push('Há bairros repetidos na tabela.');
    setErros(e);
    if (e.length) return;

    const dado = {
      nome: f.nome.trim(),
      whatsapp: zap,
      larguraPapel: Number(f.larguraPapel) === 58 ? 58 : 80,
      aceitandoPedidos: f.aceitandoPedidos,
      precos: { g1: { P: p.g1P, G: p.g1G }, g2: { P: p.g2P, G: p.g2G } },
      grupoSemProteina: f.grupoSemProteina,
      precoSemProteinaConfirmado: f.precoSemProteinaConfirmado,
      bairros,
      maxAcompanhamentos: 6,
      semArrozAtivo: f.semArrozAtivo,
      precoSemArroz: semArroz,
      pix: {
        tipoChave: f.pixTipo,
        chave: f.pixChave.trim(),
        favorecido: f.pixFavorecido.trim(),
        banco: f.pixBanco.trim(),
      },
    };
    try {
      // merge: mantém os grupos do cardápio salvos no mesmo documento
      await setDoc(doc(fb.db, 'config', 'restaurante'), dado, { merge: true });
      setMsg('Configurações salvas.');
    } catch (err) {
      setMsg('Não consegui salvar. Confira as regras do Firestore e o e-mail autorizado.');
    }
  }

  return (
    <>
      {erros.length > 0 && <div className="alert"><ul>{erros.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      {msg && <div className="info">{msg}</div>}

      <div className="card">
        <h2>Restaurante</h2>
        <label className="field" htmlFor="cn">Nome</label>
        <input id="cn" type="text" value={f.nome} onChange={(e) => set('nome', e.target.value)} />
        <label className="field" htmlFor="cw">WhatsApp que recebe os pedidos (com DDD)</label>
        <input id="cw" type="tel" value={f.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} placeholder="31 99999-8888" />
        <label className="field" htmlFor="cp">Largura do papel da impressora térmica</label>
        <select id="cp" value={f.larguraPapel} onChange={(e) => set('larguraPapel', e.target.value)}>
          <option value={80}>80 mm</option>
          <option value={58}>58 mm</option>
        </select>
        <p>
          <label className="switch">
            <input type="checkbox" checked={f.aceitandoPedidos} onChange={(e) => set('aceitandoPedidos', e.target.checked)} />
            Recebendo pedidos pelo link
          </label>
        </p>
      </div>

      <div className="card">
        <h2>Preço das marmitas</h2>
        <div className="grid2">
          <div><label className="field">Grupo 1 — Pequena (R$)</label><input type="text" inputMode="decimal" value={f.g1P} onChange={(e) => set('g1P', e.target.value)} /></div>
          <div><label className="field">Grupo 1 — Grande (R$)</label><input type="text" inputMode="decimal" value={f.g1G} onChange={(e) => set('g1G', e.target.value)} /></div>
          <div><label className="field">Grupo 2 — Pequena (R$)</label><input type="text" inputMode="decimal" value={f.g2P} onChange={(e) => set('g2P', e.target.value)} /></div>
          <div><label className="field">Grupo 2 — Grande (R$)</label><input type="text" inputMode="decimal" value={f.g2G} onChange={(e) => set('g2G', e.target.value)} /></div>
        </div>
        <h3>Marmita sem proteína</h3>
        <p className="small muted">Não há desconto: a marmita sem proteína cobra o preço do grupo abaixo.</p>
        <select value={f.grupoSemProteina} onChange={(e) => set('grupoSemProteina', e.target.value)}>
          <option value="g1">Preço do Grupo 1</option>
          <option value="g2">Preço do Grupo 2</option>
        </select>
        <p>
          <label className="switch">
            <input type="checkbox" checked={f.precoSemProteinaConfirmado} onChange={(e) => set('precoSemProteinaConfirmado', e.target.checked)} />
            Confirmo esse preço (só assim a opção “Sem proteína” aparece para o cliente)
          </label>
        </p>
      </div>

      <div className="card">
        <h2>Opção “Sem arroz”</h2>
        <p className="small muted">Aparece na montagem da marmita. O valor é somado ao preço da marmita.</p>
        <p>
          <label className="switch">
            <input type="checkbox" checked={f.semArrozAtivo} onChange={(e) => set('semArrozAtivo', e.target.checked)} />
            Oferecer “Sem arroz”
          </label>
        </p>
        <label className="field" htmlFor="sa">Acréscimo (R$)</label>
        <input id="sa" type="text" inputMode="decimal" value={f.precoSemArroz} onChange={(e) => set('precoSemArroz', e.target.value)} style={{ maxWidth: 160 }} />
        <p className="small muted">Para cobrar acréscimo em outros itens, use o campo “Acréscimo” ao cadastrar o item no Cardápio.</p>
      </div>

      <div className="card">
        <h2>Dados do Pix</h2>
        <p className="small muted">Aparecem para o cliente quando ele escolhe pagar com Pix, com o botão “Copiar chave Pix”. Se a chave ficar vazia, a caixa não aparece.</p>
        <label className="field" htmlFor="pf">Nome do favorecido (quem recebe)</label>
        <input id="pf" type="text" value={f.pixFavorecido} onChange={(e) => set('pixFavorecido', e.target.value)} />
        <div className="grid2">
          <div>
            <label className="field" htmlFor="pt">Tipo de chave</label>
            <select id="pt" value={f.pixTipo} onChange={(e) => set('pixTipo', e.target.value)}>
              {TIPOS_CHAVE_PIX.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className="field" htmlFor="pb">Banco</label>
            <input id="pb" type="text" value={f.pixBanco} onChange={(e) => set('pixBanco', e.target.value)} />
          </div>
        </div>
        <label className="field" htmlFor="pc">Chave Pix</label>
        <input id="pc" type="text" value={f.pixChave} onChange={(e) => set('pixChave', e.target.value)} />
      </div>

      <div className="card">
        <h2>Taxa de entrega por bairro</h2>
        <p className="small muted">O cliente escolhe o bairro e já vê a taxa. Bairro fora da lista fica “taxa a confirmar”.</p>
        {f.bairros.map((b, i) => (
          <div className="table-edit" key={i}>
            <input type="text" placeholder="Bairro" value={b.nome} onChange={(e) => set('bairros', f.bairros.map((x, j) => (j === i ? { ...x, nome: e.target.value } : x)))} />
            <input type="text" inputMode="decimal" placeholder="Taxa (R$)" value={b.taxa} onChange={(e) => set('bairros', f.bairros.map((x, j) => (j === i ? { ...x, taxa: e.target.value } : x)))} />
            <button className="btn danger small" onClick={() => set('bairros', f.bairros.filter((_, j) => j !== i))}>Remover</button>
          </div>
        ))}
        <button className="btn secondary small" onClick={() => set('bairros', [...f.bairros, { nome: '', taxa: '' }])}>+ Adicionar bairro</button>
      </div>

      <button className="btn full" onClick={salvar}>Salvar configurações</button>
    </>
  );
}
