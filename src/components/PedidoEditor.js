'use client';

import { useMemo, useState } from 'react';
import { PAGAMENTOS, TAMANHOS, TAMANHOS_PRATO, gruposDoTipo } from '@/lib/defaults';
import { centavosParaCampo, formatBRL } from '@/lib/money';
import { precoMarmita, precoPrato } from '@/lib/pricing';
import { buscarClientes, formatarTelefone, normalizarTelefone, rotuloCliente } from '@/lib/clientes';
import {
  descreverMudancas,
  finalizarRascunho,
  marmitaVazia,
  pedidoSalvavel,
  rascunhoDePedido,
  rascunhoVazio,
  reprecificar,
} from '@/lib/order';

const porOrdem = (a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || String(a.nome).localeCompare(String(b.nome), 'pt-BR');

function Chip({ on, onClick, children, disabled }) {
  return (
    <button type="button" className={`chip ${on ? 'on' : ''}`} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

// Preenche o rascunho com os dados de um cliente cadastrado.
function comCliente(r, c, config) {
  const e = c.endereco || {};
  const temEndereco = Boolean(e.rua);
  const naTabela = (config.bairros || []).some((b) => b.nome === e.bairro);
  const tabela = (config.bairros || []).find((b) => b.nome === e.bairro);
  return {
    ...r,
    nome: c.nome || r.nome,
    telefone: formatarTelefone(c.telefone),
    tipo: r.tipo || (temEndereco ? 'entrega' : r.tipo),
    rua: e.rua || '',
    numero: e.numero || '',
    bairroSel: e.bairro ? (naTabela ? e.bairro : '__outro') : '',
    bairroOutro: e.bairro && !naTabela ? e.bairro : '',
    complemento: e.complemento || '',
    referencia: e.referencia || '',
    taxaTexto: tabela ? centavosParaCampo(tabela.taxa) : r.taxaTexto,
  };
}

// Editor usado para EDITAR um pedido existente (pedido) ou CRIAR um pedido novo (pedido = null).
export default function PedidoEditor({ pedido, cliente, config, items, clientes = [], onSalvar, onCancelar }) {
  const editando = Boolean(pedido);
  const [r, setR] = useState(() => {
    if (pedido) return rascunhoDePedido(pedido, config);
    return cliente ? comCliente(rascunhoVazio(), cliente, config) : rascunhoVazio();
  });
  const [erros, setErros] = useState([]);
  const [salvando, setSalvando] = useState(false);
  const [busca, setBusca] = useState('');
  const [salvarCliente, setSalvarCliente] = useState(false);
  const [novoPrato, setNovoPrato] = useState({ tipo: 'pf', itemId: '', tamanho: 'G', obs: '' });
  const [addBebida, setAddBebida] = useState('');
  const [addAvulso, setAddAvulso] = useState('');
  const max = config.maxAcompanhamentos || 6;

  const itensPorNome = useMemo(
    () => new Map((items || []).filter((i) => i.tipo === 'acomp' || i.tipo === 'proteina').map((i) => [i.nome, i])),
    [items]
  );
  const set = (k, v) => setR((x) => ({ ...x, [k]: v }));
  const setMarmita = (i, fn) =>
    setR((x) => ({ ...x, marmitas: x.marmitas.map((m, j) => (j === i ? reprecificar(fn(m), config, itensPorNome) : m)) }));

  const res = useMemo(() => finalizarRascunho(r, config, itensPorNome), [r, config, itensPorNome]);
  const mudancas = useMemo(
    () => (editando && res.pedido ? descreverMudancas(pedidoSalvavel(pedido), res.pedido) : []),
    [editando, pedido, res.pedido]
  );

  const acompItens = useMemo(() => (items || []).filter((i) => i.tipo === 'acomp'), [items]);
  const gruposAcomp = useMemo(() => gruposDoTipo(config, 'acomp'), [config]);
  const indiceGrupo = useMemo(() => new Map(config.grupos.map((g, i) => [g.id, i])), [config.grupos]);
  const proteinas = useMemo(
    () => (items || []).filter((i) => i.tipo === 'proteina').sort((a, b) => (indiceGrupo.get(a.grupo) ?? 99) - (indiceGrupo.get(b.grupo) ?? 99) || porOrdem(a, b)),
    [items, indiceGrupo]
  );
  const pratosItens = useMemo(
    () => ({
      pf: (items || []).filter((i) => i.tipo === 'pf' && (precoPrato(i, 'P') || precoPrato(i, 'G'))).sort(porOrdem),
      porcao: (items || []).filter((i) => i.tipo === 'porcao' && (precoPrato(i, 'P') || precoPrato(i, 'G'))).sort(porOrdem),
    }),
    [items]
  );
  const comPreco = (tipo) =>
    (items || []).filter((i) => i.tipo === tipo && Number.isInteger(i.preco) && i.preco > 0).sort(porOrdem);
  const bebidasItens = useMemo(() => comPreco('bebida'), [items]); // eslint-disable-line react-hooks/exhaustive-deps
  const avulsosItens = useMemo(() => comPreco('avulso'), [items]); // eslint-disable-line react-hooks/exhaustive-deps

  const resultadosBusca = useMemo(() => (busca.trim() ? buscarClientes(clientes, busca).slice(0, 8) : []), [clientes, busca]);
  const telDigitos = normalizarTelefone(r.telefone);
  const clienteExistente = clientes.find((c) => c.telefone === telDigitos) || null;

  function mudarBairro(valor) {
    setR((x) => {
      const b = config.bairros.find((y) => y.nome === valor);
      return { ...x, bairroSel: valor, taxaTexto: b ? centavosParaCampo(b.taxa) : '' };
    });
  }

  function escolherCliente(c) {
    setR((x) => comCliente(x, c, config));
    setBusca('');
  }

  function toggleAcomp(i, nome) {
    setMarmita(i, (m) => {
      if (m.acompanhamentos.includes(nome)) {
        const obsItens = { ...m.obsItens };
        delete obsItens[nome];
        return { ...m, acompanhamentos: m.acompanhamentos.filter((x) => x !== nome), obsItens };
      }
      if (m.acompanhamentos.length >= max) return m;
      return { ...m, acompanhamentos: [...m.acompanhamentos, nome] };
    });
  }

  const setObsItem = (i, nome, texto) =>
    setMarmita(i, (m) => ({ ...m, obsItens: { ...m.obsItens, [nome]: texto.slice(0, 100) } }));

  function mudarQtd(campo, idx, delta) {
    setR((x) => ({
      ...x,
      [campo]: x[campo].map((b, j) => (j === idx ? { ...b, qtd: Math.max(0, Math.min(30, b.qtd + delta)) } : b)).filter((b) => b.qtd > 0),
    }));
  }

  function incluir(campo, lista, id, grupoNome) {
    const it = lista.find((b) => b.id === id);
    if (!it) return;
    setR((x) => {
      const g = campo === 'avulsos' ? grupoNome(it) : undefined;
      const i = x[campo].findIndex((b) => b.nome === it.nome && (b.volume || '') === (it.volume || '') && (campo !== 'avulsos' || (b.grupo || '') === g));
      if (i >= 0) return { ...x, [campo]: x[campo].map((b, j) => (j === i ? { ...b, qtd: Math.min(30, b.qtd + 1) } : b)) };
      const novo = { nome: it.nome, volume: it.volume || '', qtd: 1, precoUnit: it.preco };
      if (campo === 'avulsos') novo.grupo = g;
      return { ...x, [campo]: [...x[campo], novo] };
    });
  }

  function incluirPrato() {
    const it = pratosItens[novoPrato.tipo].find((p) => p.id === novoPrato.itemId);
    const preco = it ? precoPrato(it, novoPrato.tamanho) : null;
    if (!it || !preco) {
      setErros(['Escolha o item e um tamanho que tenha preço cadastrado.']);
      return;
    }
    setErros([]);
    setR((x) => ({
      ...x,
      pratos: [...x.pratos, { tipo: novoPrato.tipo, nome: it.nome, tamanho: novoPrato.tamanho, preco, obs: novoPrato.obs.trim() }],
    }));
    setNovoPrato((p) => ({ ...p, itemId: '', obs: '' }));
  }

  const nomeGrupoAvulso = (it) => config.grupos.find((g) => g.id === it.categoria)?.nome || '';

  async function salvar() {
    if (!res.pedido) {
      setErros(res.erros);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setErros([]);
    setSalvando(true);
    try {
      await onSalvar(res.pedido, { salvarCliente: salvarCliente && Boolean(res.pedido.telefone) });
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <div className="row spread">
        <h2>{editando ? `Editar pedido ${pedido.numero ? `#${pedido.numero}` : `(${pedido.id.slice(0, 5).toUpperCase()})`}` : 'Novo pedido (feito pelo restaurante)'}</h2>
        <button className="btn secondary small" onClick={onCancelar}>Cancelar</button>
      </div>
      {editando ? (
        <div className="info small">As alterações ficam registradas no histórico do pedido, com a data e o e-mail de quem editou.</div>
      ) : (
        <div className="info small">O pedido sai já aceito, com número, e a comanda abre para impressão.</div>
      )}

      {erros.length > 0 && (
        <div className="alert" role="alert">
          <b>Confira antes de salvar:</b>
          <ul>{erros.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Cliente</h3>
        {clientes.length > 0 && (
          <div className="busca-cliente">
            <label className="field" htmlFor="ed-busca" style={{ marginTop: 0 }}>Buscar cliente cadastrado</label>
            <input id="ed-busca" type="text" placeholder="Digite o nome, telefone ou rua" value={busca} onChange={(e) => setBusca(e.target.value)} autoComplete="off" />
            {resultadosBusca.length > 0 && (
              <div className="sugestoes" role="listbox">
                {resultadosBusca.map((c) => (
                  <button type="button" key={c.telefone} role="option" onClick={() => escolherCliente(c)}>
                    {rotuloCliente(c)} <span className="muted small">· {formatarTelefone(c.telefone)}</span>
                  </button>
                ))}
              </div>
            )}
            {busca.trim() && resultadosBusca.length === 0 && <p className="small muted">Nenhum cliente encontrado.</p>}
          </div>
        )}
        <div className="grid2">
          <div>
            <label className="field" htmlFor="ed-nome">Nome</label>
            <input id="ed-nome" type="text" value={r.nome} onChange={(e) => set('nome', e.target.value)} />
          </div>
          <div>
            <label className="field" htmlFor="ed-tel">Telefone (opcional)</label>
            <input id="ed-tel" type="tel" inputMode="tel" placeholder="31 99999-8888" value={r.telefone} onChange={(e) => set('telefone', e.target.value)} />
          </div>
        </div>
        <label className="field">Atendimento</label>
        <div className="chips">
          <Chip on={r.tipo === 'entrega'} onClick={() => set('tipo', 'entrega')}>Entrega</Chip>
          <Chip on={r.tipo === 'retirada'} onClick={() => set('tipo', 'retirada')}>Retirada no balcão</Chip>
        </div>
        {r.tipo === 'entrega' && (
          <>
            <div className="grid2">
              <div><label className="field">Rua</label><input type="text" value={r.rua} onChange={(e) => set('rua', e.target.value)} /></div>
              <div><label className="field">Número</label><input type="text" value={r.numero} onChange={(e) => set('numero', e.target.value)} /></div>
            </div>
            <label className="field">Bairro</label>
            <select value={r.bairroSel} onChange={(e) => mudarBairro(e.target.value)}>
              <option value="">Escolha o bairro</option>
              {config.bairros.map((b) => <option key={b.nome} value={b.nome}>{b.nome} — {formatBRL(b.taxa)}</option>)}
              <option value="__outro">Outro bairro</option>
            </select>
            {r.bairroSel === '__outro' && (
              <>
                <label className="field">Qual bairro?</label>
                <input type="text" value={r.bairroOutro} onChange={(e) => set('bairroOutro', e.target.value)} />
              </>
            )}
            <div className="grid2">
              <div><label className="field">Complemento</label><input type="text" value={r.complemento} onChange={(e) => set('complemento', e.target.value)} /></div>
              <div><label className="field">Referência</label><input type="text" value={r.referencia} onChange={(e) => set('referencia', e.target.value)} /></div>
            </div>
            <label className="field">Taxa de entrega (R$)</label>
            <input type="text" inputMode="decimal" value={r.taxaTexto} onChange={(e) => set('taxaTexto', e.target.value)} placeholder="Vazio = a confirmar com o cliente" />
            <p className="small muted">Ao escolher o bairro, a taxa da tabela é preenchida. Você pode alterar o valor manualmente.</p>
          </>
        )}
        {telDigitos && r.nome.trim() && (
          <p style={{ marginTop: 12 }}>
            <label className="switch">
              <input type="checkbox" checked={salvarCliente} onChange={(e) => setSalvarCliente(e.target.checked)} />
              {clienteExistente ? `Atualizar o cadastro de ${clienteExistente.nome}` : 'Salvar este cliente no cadastro'}
            </label>
            <span className="small muted" style={{ display: 'block' }}>Assim ele acha os dados dele só digitando o telefone.</span>
          </p>
        )}
      </div>

      {r.marmitas.map((m, i) => {
        const nomesNoCardapio = new Set(acompItens.map((a) => a.nome));
        const foraDoCardapio = m.acompanhamentos.filter((n) => !nomesNoCardapio.has(n));
        const protFora = m.proteina && !proteinas.some((p) => p.nome === m.proteina.nome) ? m.proteina : null;
        const selecionados = (grupoId) => acompItens.filter((a) => a.categoria === grupoId && m.acompanhamentos.includes(a.nome));
        return (
          <div className="card" key={i}>
            <div className="row spread">
              <h3 style={{ margin: 0 }}>Marmita {i + 1}</h3>
              <div className="row">
                <b>{m.proteinaEscolhida && m.preco !== null ? formatBRL(m.preco) : '—'}</b>
                <button className="btn danger small" onClick={() => set('marmitas', r.marmitas.filter((_, j) => j !== i))}>Remover</button>
              </div>
            </div>

            <label className="field">Tamanho</label>
            <div className="chips">
              {Object.entries(TAMANHOS).map(([k, nome]) => (
                <Chip key={k} on={m.tamanho === k} onClick={() => setMarmita(i, (x) => ({ ...x, tamanho: k }))}>{nome}</Chip>
              ))}
            </div>

            <label className="field">Acompanhamentos <span className="counter">{m.acompanhamentos.length} de {max}</span></label>
            {config.semArrozAtivo !== false && (
              <div className="chips" style={{ marginBottom: 6 }}>
                <Chip on={m.semArroz} onClick={() => setMarmita(i, (x) => ({ ...x, semArroz: !x.semArroz }))}>
                  Sem arroz
                  <span className="price">+ {formatBRL(config.precoSemArroz || 0)}</span>
                </Chip>
              </div>
            )}
            {gruposAcomp.map((g) => {
              const lista = acompItens
                .filter((a) => a.categoria === g.id && (a.disponivel !== false || m.acompanhamentos.includes(a.nome)))
                .sort(porOrdem);
              if (!lista.length) return null;
              return (
                <div key={g.id}>
                  <p className="small muted" style={{ margin: '8px 0 4px' }}>{g.nome}</p>
                  <div className="chips">
                    {lista.map((a) => {
                      const on = m.acompanhamentos.includes(a.nome);
                      return (
                        <Chip key={a.id} on={on} disabled={!on && m.acompanhamentos.length >= max} onClick={() => toggleAcomp(i, a.nome)}>
                          {a.nome}{a.disponivel === false ? ' (esgotado)' : ''}
                          {a.acrescimo > 0 && <span className="price">+ {formatBRL(a.acrescimo)}</span>}
                        </Chip>
                      );
                    })}
                  </div>
                  {selecionados(g.id).map((a) => (
                    <div className="obs-item" key={a.id}>
                      <label>{a.nome}:</label>
                      <input type="text" maxLength={100} placeholder="Observação (ex.: pouco)" value={m.obsItens[a.nome] || ''} onChange={(e) => setObsItem(i, a.nome, e.target.value)} />
                    </div>
                  ))}
                </div>
              );
            })}
            {foraDoCardapio.length > 0 && (
              <>
                <p className="small muted" style={{ margin: '8px 0 4px' }}>Do pedido original (fora do cardápio atual)</p>
                <div className="chips">
                  {foraDoCardapio.map((n) => <Chip key={n} on onClick={() => toggleAcomp(i, n)}>{n}</Chip>)}
                </div>
                {foraDoCardapio.map((n) => (
                  <div className="obs-item" key={n}>
                    <label>{n}:</label>
                    <input type="text" maxLength={100} placeholder="Observação" value={m.obsItens[n] || ''} onChange={(e) => setObsItem(i, n, e.target.value)} />
                  </div>
                ))}
              </>
            )}

            <label className="field">Proteína</label>
            <div className="chips">
              <Chip on={m.proteinaEscolhida && !m.proteina} onClick={() => setMarmita(i, (x) => ({ ...x, proteina: null, proteinaEscolhida: true }))}>
                Sem proteína
              </Chip>
              {protFora && <Chip on onClick={() => {}}>{protFora.nome} (fora do cardápio)</Chip>}
              {proteinas
                .filter((p) => p.disponivel !== false || m.proteina?.nome === p.nome)
                .map((p) => (
                  <Chip
                    key={p.id}
                    on={m.proteina?.nome === p.nome}
                    onClick={() => setMarmita(i, (x) => ({ ...x, proteina: { nome: p.nome, grupo: p.grupo }, proteinaEscolhida: true }))}
                  >
                    {p.nome}
                    <span className="price">
                      {formatBRL(precoMarmita(config, m.tamanho, p.grupo))}
                      {p.acrescimo > 0 ? ` + ${formatBRL(p.acrescimo)}` : ''}
                      {p.disponivel === false ? ' · esgotado' : ''}
                    </span>
                  </Chip>
                ))}
            </div>
            {m.proteina && (
              <div className="obs-item">
                <label>{m.proteina.nome}:</label>
                <input type="text" maxLength={100} placeholder="Observação (ex.: bem passado)" value={m.obsItens[m.proteina.nome] || ''} onChange={(e) => setObsItem(i, m.proteina.nome, e.target.value)} />
              </div>
            )}
            {m.acrescimos.length > 0 && (
              <p className="small muted">Acréscimos: {m.acrescimos.map((a) => `${a.nome} (+${formatBRL(a.valor)})`).join(', ')}</p>
            )}
          </div>
        );
      })}
      <p><button className="btn secondary" onClick={() => set('marmitas', [...r.marmitas, marmitaVazia()])}>+ Adicionar marmita</button></p>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Prato fechado e porções</h3>
        {r.pratos.length === 0 && <p className="muted small">Nenhum prato ou porção.</p>}
        {r.pratos.map((p, i) => (
          <div className="item-line" key={i} style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: 1 }}>
              <b>{p.tipo === 'porcao' ? 'Porção' : 'Prato fechado'} — {p.nome}</b> ({TAMANHOS_PRATO[p.tamanho]}) · {formatBRL(p.preco)}
              <input
                type="text"
                maxLength={200}
                placeholder="Observação (ex.: sem salada)"
                value={p.obs || ''}
                onChange={(e) => set('pratos', r.pratos.map((x, j) => (j === i ? { ...x, obs: e.target.value } : x)))}
                style={{ marginTop: 6 }}
              />
            </div>
            <button className="btn danger small" onClick={() => set('pratos', r.pratos.filter((_, j) => j !== i))}>Remover</button>
          </div>
        ))}
        <div className="inline-form">
          <select value={novoPrato.tipo} onChange={(e) => setNovoPrato({ tipo: e.target.value, itemId: '', tamanho: novoPrato.tamanho, obs: '' })} style={{ maxWidth: 170 }}>
            <option value="pf">Prato fechado</option>
            <option value="porcao">Porção</option>
          </select>
          <select value={novoPrato.itemId} onChange={(e) => setNovoPrato((p) => ({ ...p, itemId: e.target.value }))}>
            <option value="">Escolha o item</option>
            {pratosItens[novoPrato.tipo].map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome} — P {p.precoP ? formatBRL(p.precoP) : '—'} · G {p.precoG ? formatBRL(p.precoG) : '—'}
              </option>
            ))}
          </select>
          <select value={novoPrato.tamanho} onChange={(e) => setNovoPrato((p) => ({ ...p, tamanho: e.target.value }))} style={{ maxWidth: 140 }}>
            {Object.entries(TAMANHOS_PRATO).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
          </select>
        </div>
        <div className="inline-form">
          <input type="text" maxLength={200} placeholder="Observação (se quiser)" value={novoPrato.obs} onChange={(e) => setNovoPrato((p) => ({ ...p, obs: e.target.value }))} />
          <button className="btn small" type="button" onClick={incluirPrato}>+ Adicionar</button>
        </div>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Bebidas</h3>
        {r.bebidas.length === 0 && <p className="muted small">Nenhuma bebida.</p>}
        {r.bebidas.map((b, i) => (
          <div className="item-line" key={`${b.nome}${b.volume}`}>
            <div><b>{b.nome}</b> {b.volume} <span className="muted small">{formatBRL(b.precoUnit)} cada</span></div>
            <div className="qty">
              <button onClick={() => mudarQtd('bebidas', i, -1)} aria-label="Menos um">−</button>
              <span className="n">{b.qtd}</span>
              <button onClick={() => mudarQtd('bebidas', i, 1)} aria-label="Mais um">+</button>
            </div>
          </div>
        ))}
        <select value={addBebida} onChange={(e) => { incluir('bebidas', bebidasItens, e.target.value); setAddBebida(''); }} style={{ marginTop: 10 }}>
          <option value="">+ Adicionar bebida</option>
          {bebidasItens.map((b) => <option key={b.id} value={b.id}>{b.nome} {b.volume} — {formatBRL(b.preco)}</option>)}
        </select>
      </div>

      {avulsosItens.length > 0 || r.avulsos.length > 0 ? (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Bomboniere e outros itens</h3>
          {r.avulsos.length === 0 && <p className="muted small">Nenhum item.</p>}
          {r.avulsos.map((a, i) => (
            <div className="item-line" key={`${a.grupo}${a.nome}${a.volume}`}>
              <div><b>{a.nome}</b> {a.volume} <span className="muted small">{formatBRL(a.precoUnit)} cada</span></div>
              <div className="qty">
                <button onClick={() => mudarQtd('avulsos', i, -1)} aria-label="Menos um">−</button>
                <span className="n">{a.qtd}</span>
                <button onClick={() => mudarQtd('avulsos', i, 1)} aria-label="Mais um">+</button>
              </div>
            </div>
          ))}
          <select value={addAvulso} onChange={(e) => { incluir('avulsos', avulsosItens, e.target.value, nomeGrupoAvulso); setAddAvulso(''); }} style={{ marginTop: 10 }}>
            <option value="">+ Adicionar item</option>
            {avulsosItens.map((b) => <option key={b.id} value={b.id}>{nomeGrupoAvulso(b)}: {b.nome} {b.volume} — {formatBRL(b.preco)}</option>)}
          </select>
        </div>
      ) : null}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Pagamento</h3>
        <div className="chips">
          {Object.entries(PAGAMENTOS).map(([k, nome]) => <Chip key={k} on={r.pagamento === k} onClick={() => set('pagamento', k)}>{nome}</Chip>)}
        </div>
        {r.pagamento === 'dinheiro' && (
          <>
            <label className="field">Precisa de troco?</label>
            <div className="chips">
              <Chip on={r.precisaTroco === false} onClick={() => set('precisaTroco', false)}>Não</Chip>
              <Chip on={r.precisaTroco === true} onClick={() => set('precisaTroco', true)}>Sim</Chip>
            </div>
            {r.precisaTroco === true && (
              <>
                <label className="field">Troco para quanto? (R$)</label>
                <input type="text" inputMode="decimal" value={r.trocoTexto} onChange={(e) => set('trocoTexto', e.target.value)} />
              </>
            )}
          </>
        )}
        <label className="field">Observação do pedido</label>
        <textarea maxLength={300} value={r.observacoes} onChange={(e) => set('observacoes', e.target.value)} />
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Resumo</h3>
        <div className="item-line"><span>Subtotal</span><b>{formatBRL(res.calc.subtotal)}</b></div>
        {r.tipo === 'entrega' && (
          <div className="item-line"><span>Entrega</span><b>{res.calc.taxaAConfirmar ? 'a confirmar' : formatBRL(res.calc.taxa)}</b></div>
        )}
        <div className="item-line" style={{ fontSize: 22 }}><b>Total</b><b>{formatBRL(res.calc.total)}</b></div>
      </div>

      {editando && (
        <div className={mudancas.length ? 'info' : 'card muted'}>
          <b>O que vai mudar</b>
          {mudancas.length ? <ul>{mudancas.map((m, i) => <li key={i}>{m}</li>)}</ul> : <p className="small">Nenhuma alteração até agora.</p>}
        </div>
      )}

      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn ok" onClick={salvar} disabled={salvando || (editando && mudancas.length === 0 && Boolean(res.pedido) && !salvarCliente)}>
          {salvando ? 'Salvando...' : editando ? 'Salvar alterações' : 'Criar pedido e imprimir'}
        </button>
        <button className="btn secondary" onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  );
}
