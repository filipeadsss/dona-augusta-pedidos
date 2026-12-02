'use client';

import { useEffect, useMemo, useState } from 'react';
import { Timestamp, addDoc, arrayUnion, collection, doc, increment, runTransaction, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import PedidoEditor from './PedidoEditor';
import { PAGAMENTOS, TAMANHOS, TAMANHOS_PRATO, rotuloStatus } from '@/lib/defaults';
import { formatBRL } from '@/lib/money';
import { calcularTroco, verificarPedido } from '@/lib/pricing';
import { descreverMudancas, limparParaCriar, pedidoSalvavel } from '@/lib/order';
import { enderecoEmTexto, formatarTelefone } from '@/lib/clientes';

export const FILTROS = [
  ['ativos', 'Em andamento'],
  ['hoje', 'Hoje'],
  ['semana', 'Esta semana'],
  ['14dias', 'Últimos 14 dias'],
  ['mes', 'Este mês'],
  ['todos', 'Todos'],
];

const hora = (o) => (o.createdAt?.toDate ? o.createdAt.toDate() : null);
const quando = (t) => (t?.toDate ? t.toDate().toLocaleString('pt-BR') : '');

// "14:32" se for de hoje; "12/12 14:32" nos outros dias
function horario(d) {
  if (!d) return 'agora';
  const h = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? h : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${h}`;
}

const ATIVO = ['novo', 'confirmado', 'preparo', 'pronto', 'saiu'];

function enderecoCompleto(o) {
  const e = o.endereco || {};
  const base = enderecoEmTexto(e);
  return [base, e.referencia ? `ref.: ${e.referencia}` : ''].filter(Boolean).join(' · ');
}

function proximoStatus(o) {
  if (o.status === 'confirmado') return { para: 'preparo', texto: 'Começar a preparar' };
  if (o.status === 'preparo') return { para: 'pronto', texto: o.tipo === 'retirada' ? 'Pronto para retirada' : 'Pronto' };
  if (o.status === 'pronto') {
    return o.tipo === 'entrega' ? { para: 'saiu', texto: 'Saiu para entrega' } : { para: 'concluido', texto: 'Cliente retirou (concluir)' };
  }
  if (o.status === 'saiu') return { para: 'concluido', texto: 'Entregue (concluir)' };
  return null;
}

// Gera o número do pedido e marca como confirmado, tudo numa transação (sem número repetido).
async function numerar(fb, id, extra, entrada) {
  const contador = doc(fb.db, 'counters', 'pedidos');
  const ref = doc(fb.db, 'orders', id);
  return runTransaction(fb.db, async (tx) => {
    const [c, p] = await Promise.all([tx.get(contador), tx.get(ref)]);
    if (!p.exists() || p.data().status !== 'novo') throw new Error('ja-tratado');
    const prox = (c.exists() ? c.data().valor : 0) + 1;
    tx.set(contador, { valor: prox });
    tx.update(ref, { numero: prox, status: 'confirmado', ...extra, historico: arrayUnion(entrada) });
    return prox;
  });
}

export default function Pedidos({ fb, email, pedidos, config, items, clientes, novoPara, onNovoParaUsado, filtro, setFiltro, onPrint, silenciarAte }) {
  const [aberto, setAberto] = useState(null);
  const [historicoAberto, setHistoricoAberto] = useState(null);
  const [editor, setEditor] = useState(null); // { pedido, cliente }
  const [msg, setMsg] = useState('');

  // Veio da aba Clientes ("Fazer pedido"): abre o editor já com os dados do cliente.
  useEffect(() => {
    if (novoPara) {
      setEditor({ pedido: null, cliente: novoPara });
      if (onNovoParaUsado) onNovoParaUsado();
    }
  }, [novoPara]); // eslint-disable-line react-hooks/exhaustive-deps

  const validos = useMemo(() => pedidos.filter((p) => p.status !== 'cancelado'), [pedidos]);
  const somaPeriodo = useMemo(() => validos.reduce((s, p) => s + (Number.isInteger(p.total) ? p.total : 0), 0), [validos]);

  const entrada = (tipo, mudancas) => ({ tipo, por: email, em: Timestamp.now(), mudancas });

  async function mudarStatus(o, para) {
    setMsg('');
    try {
      await updateDoc(doc(fb.db, 'orders', o.id), {
        status: para,
        historico: arrayUnion(entrada('status', [`Status: ${rotuloStatus(o.status, o.tipo)} → ${rotuloStatus(para, o.tipo)}`])),
      });
    } catch (e) {
      setMsg('Não consegui atualizar o pedido. Tente de novo.');
    }
  }

  async function aceitar(o) {
    setMsg('');
    try {
      const numero = await numerar(fb, o.id, {}, entrada('status', ['Pedido aceito']));
      onPrint({ ...o, numero, status: 'confirmado' }, false);
    } catch (e) {
      setMsg(e.message === 'ja-tratado' ? 'Este pedido já foi aceito por outra pessoa.' : 'Não consegui aceitar o pedido. Tente de novo.');
    }
  }

  function cancelar(o) {
    if (!window.confirm('Cancelar este pedido?')) return;
    mudarStatus(o, 'cancelado');
  }

  // Guarda ou atualiza o cadastro do cliente (documento = telefone só com números).
  async function guardarCliente(pedido) {
    if (!pedido.telefone) return;
    const e = pedido.endereco || {};
    await setDoc(doc(fb.db, 'clientes', pedido.telefone), {
      nome: pedido.nome,
      telefone: pedido.telefone,
      endereco: pedido.tipo === 'entrega' ? e : {},
      atualizadoEm: serverTimestamp(),
    });
  }

  async function salvarEdicao(o, novo, opcoes) {
    setMsg('');
    const mudancas = descreverMudancas(pedidoSalvavel(o), novo);
    if (mudancas.length === 0) {
      if (opcoes?.salvarCliente) {
        try {
          await guardarCliente(novo);
          setEditor(null);
          setMsg('Cadastro do cliente salvo.');
        } catch (e) {
          setMsg('Não consegui salvar o cadastro do cliente.');
        }
        return;
      }
      setMsg('Nenhuma alteração para salvar.');
      return;
    }
    try {
      await updateDoc(doc(fb.db, 'orders', o.id), {
        ...novo,
        edicoes: increment(1),
        precisaReimprimir: Boolean(o.numero),
        historico: arrayUnion(entrada('edicao', mudancas)),
      });
      let aviso = '';
      if (opcoes?.salvarCliente) {
        try {
          await guardarCliente(novo);
        } catch (e) {
          aviso = ' (o cadastro do cliente não foi salvo)';
        }
      }
      setEditor(null);
      setAberto(o.id);
      setMsg(
        (o.numero
          ? 'Pedido atualizado. Reimprima a comanda e avise o cliente pelo WhatsApp sobre a mudança.'
          : 'Pedido atualizado.') + aviso
      );
    } catch (e) {
      setMsg('Não consegui salvar as alterações. Tente de novo.');
    }
  }

  async function criarPedido(novo, opcoes) {
    setMsg('');
    if (silenciarAte) silenciarAte.current = Date.now() + 10000;
    try {
      const ref = await addDoc(collection(fb.db, 'orders'), { ...limparParaCriar(novo), status: 'novo', createdAt: serverTimestamp() });
      const numero = await numerar(fb, ref.id, { origem: 'painel' }, entrada('criacao', [`Pedido criado pelo painel (${email})`]));
      if (opcoes?.salvarCliente) {
        try {
          await guardarCliente(novo);
        } catch (e) {
          setMsg('Pedido criado, mas não consegui salvar o cadastro do cliente.');
        }
      }
      setEditor(null);
      onPrint({ ...novo, id: ref.id, numero, status: 'confirmado', origem: 'painel', createdAt: Timestamp.now() }, false);
    } catch (e) {
      setMsg('Não consegui criar o pedido. Confira a internet e tente de novo.');
    }
  }

  if (editor) {
    return (
      <PedidoEditor
        pedido={editor.pedido}
        cliente={editor.cliente}
        config={config}
        items={items}
        clientes={clientes || []}
        onCancelar={() => setEditor(null)}
        onSalvar={(novo, opcoes) => (editor.pedido ? salvarEdicao(editor.pedido, novo, opcoes) : criarPedido(novo, opcoes))}
      />
    );
  }

  return (
    <>
      <div className="row spread" style={{ marginBottom: 8 }}>
        <div className="row">
          {FILTROS.map(([k, t]) => (
            <button key={k} className={`tab ${filtro === k ? 'on' : ''}`} onClick={() => setFiltro(k)}>{t}</button>
          ))}
        </div>
        <button className="btn ok" onClick={() => setEditor({ pedido: null })}>+ Novo pedido</button>
      </div>

      <p className="small muted">
        {validos.length} pedido{validos.length === 1 ? '' : 's'} (sem cancelados) · {formatBRL(somaPeriodo)}
        {filtro === 'todos' ? ' · mostrando os 500 mais recentes' : ''}
      </p>
      {msg && <div className="info">{msg}</div>}
      {pedidos.length === 0 && <div className="card muted">Nenhum pedido nesta lista.</div>}

      {pedidos.map((o) => {
        const d = hora(o);
        const avisos = verificarPedido(o, config);
        const prox = proximoStatus(o);
        const troco = o.pagamento === 'dinheiro' && o.trocoPara ? calcularTroco(o.total, o.trocoPara) : null;
        const expandido = aberto === o.id || ATIVO.includes(o.status);
        const historico = [...(o.historico || [])].sort((a, b) => (b.em?.toMillis?.() ?? 0) - (a.em?.toMillis?.() ?? 0));
        return (
          <div className={`card order ${o.status}`} key={o.id}>
            <div className="row spread" onClick={() => setAberto(aberto === o.id ? null : o.id)} style={{ cursor: 'pointer', alignItems: 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="small muted">
                  {o.numero ? `#${o.numero}` : `Código ${o.id.slice(0, 5).toUpperCase()}`}{' '}
                  <span className={`badge ${o.status}`}>{rotuloStatus(o.status, o.tipo)}</span>{' '}
                  {o.edicoes > 0 && <span className="badge">Editado</span>}{' '}
                  {o.origem === 'painel' && <span className="badge">Feito no painel</span>}{' '}
                  {o.precisaReimprimir && <span className="badge novo">Reimprimir comanda</span>}
                </div>
                <div className="order-nome">{o.nome}</div>
                <div className="order-meta">
                  <b>{o.tipo === 'entrega' ? 'Entrega' : 'Retirada'}</b> · {horario(d)}
                  {o.telefone ? <span className="muted small"> · {formatarTelefone(o.telefone)}</span> : null}
                </div>
                {o.tipo === 'entrega' && <div className="order-end">{enderecoCompleto(o)}</div>}
                <div className="order-pag">
                  Pagamento: <b>{PAGAMENTOS[o.pagamento]}</b>
                  {troco?.ok ? <> · troco para {formatBRL(o.trocoPara)} (levar {formatBRL(troco.troco)})</> : null}
                  {o.pagamento === 'dinheiro' && !o.trocoPara ? ' · sem troco' : ''}
                </div>
              </div>
              <b style={{ fontSize: 22 }}>{formatBRL(o.total)}</b>
            </div>

            {o.status === 'novo' && (
              <p className="small" style={{ margin: '8px 0 0' }}>
                Aguardando você conferir a mensagem do cliente no WhatsApp (código <b>{o.id.slice(0, 5).toUpperCase()}</b>).
              </p>
            )}

            {expandido && (
              <div style={{ marginTop: 10, borderTop: '1px solid var(--line)', paddingTop: 6 }}>
                {o.marmitas.map((m, i) => (
                  <div className="item-line" key={i} style={{ alignItems: 'flex-start' }}>
                    <div>
                      <b>Marmita {i + 1} — {TAMANHOS[m.tamanho]}</b>
                      <div className="small">{m.acompanhamentos.length ? m.acompanhamentos.join(', ') : 'Sem acompanhamentos'}</div>
                      <div className="small"><b>{m.proteina ? m.proteina.nome : 'SEM PROTEÍNA'}</b></div>
                      {(m.acrescimos || []).map((a) => (
                        <div className="small" key={a.ref}><b>{a.nome}</b> (+{formatBRL(a.valor)})</div>
                      ))}
                      {(m.obsItens || []).map((x) => (
                        <div className="small muted" key={x.item}>{x.item}: <b>{x.obs}</b></div>
                      ))}
                    </div>
                    <span>{formatBRL(m.preco)}</span>
                  </div>
                ))}
                {(o.pratos || []).map((p, i) => (
                  <div className="item-line" key={`p${i}`} style={{ alignItems: 'flex-start' }}>
                    <div>
                      <b>{p.tipo === 'porcao' ? 'Porção' : 'Prato fechado'} — {p.nome}</b> ({TAMANHOS_PRATO[p.tamanho]})
                      {p.obs ? <div className="small muted">Obs.: <b>{p.obs}</b></div> : null}
                    </div>
                    <span>{formatBRL(p.preco)}</span>
                  </div>
                ))}
                {o.bebidas.map((b, i) => (
                  <div className="item-line" key={`b${i}`}>
                    <span>{b.qtd}x {b.nome} {b.volume}</span>
                    <span>{formatBRL(b.precoUnit * b.qtd)}</span>
                  </div>
                ))}
                {(o.avulsos || []).map((a, i) => (
                  <div className="item-line" key={`a${i}`}>
                    <span>{a.qtd}x {a.nome} {a.volume}</span>
                    <span>{formatBRL(a.precoUnit * a.qtd)}</span>
                  </div>
                ))}
                {o.tipo === 'entrega' && (
                  <p className="small">
                    Entrega: {o.taxaAConfirmar ? <b>TAXA A CONFIRMAR com o cliente</b> : formatBRL(o.taxaEntrega)}
                  </p>
                )}
                {o.observacoes && <p className="small"><b>Observação:</b> {o.observacoes}</p>}
                {avisos.length > 0 && (
                  <div className="alert small"><b>Conferir valores:</b><ul>{avisos.map((a, i) => <li key={i}>{a}</li>)}</ul></div>
                )}
                {o.edicoes > 0 && !['concluido', 'cancelado'].includes(o.status) && (
                  <div className="info small">Este pedido foi editado. Se o cliente já tinha confirmado, avise a mudança pelo WhatsApp.</div>
                )}

                <div className="row" style={{ marginTop: 10 }}>
                  {o.status === 'novo' && (
                    <>
                      <button className="btn ok" onClick={() => aceitar(o)}>Aceitar e imprimir</button>
                      <button className="btn danger" onClick={() => cancelar(o)}>Recusar</button>
                    </>
                  )}
                  {prox && <button className="btn" onClick={() => mudarStatus(o, prox.para)}>{prox.texto}</button>}
                  {o.status !== 'cancelado' && (
                    <button className="btn secondary" onClick={() => setEditor({ pedido: o })}>Editar pedido</button>
                  )}
                  {o.numero && <button className="btn secondary" onClick={() => onPrint(o, true)}>Imprimir cópia</button>}
                  {!['novo', 'concluido', 'cancelado'].includes(o.status) && (
                    <button className="btn danger" onClick={() => cancelar(o)}>Cancelar</button>
                  )}
                  <button className="btn secondary small" onClick={() => setHistoricoAberto(historicoAberto === o.id ? null : o.id)}>
                    Histórico ({historico.length})
                  </button>
                </div>

                {historicoAberto === o.id && (
                  <div className="card" style={{ background: '#fafafa' }}>
                    <b>Histórico do pedido</b>
                    {historico.length === 0 && <p className="small muted">Sem registros.</p>}
                    {historico.map((h, i) => (
                      <div key={i} className="small" style={{ margin: '8px 0', borderTop: i ? '1px solid var(--line)' : 0, paddingTop: i ? 8 : 0 }}>
                        <b>{h.tipo === 'edicao' ? 'Editado' : h.tipo === 'criacao' ? 'Criado' : 'Status'}</b> · {quando(h.em)} · {h.por}
                        <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                          {(h.mudancas || []).map((m, j) => <li key={j}>{m}</li>)}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
