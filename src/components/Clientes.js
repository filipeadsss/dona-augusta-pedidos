'use client';

import { useMemo, useState } from 'react';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { buscarClientes, enderecoEmTexto, formatarTelefone, validarCliente } from '@/lib/clientes';
import { formatBRL } from '@/lib/money';

const VAZIO = { nome: '', telefone: '', rua: '', numero: '', bairroSel: '', bairroOutro: '', complemento: '', referencia: '' };

function formDoCliente(c, config) {
  const e = c.endereco || {};
  const naTabela = (config.bairros || []).some((b) => b.nome === e.bairro);
  return {
    nome: c.nome || '',
    telefone: formatarTelefone(c.telefone),
    rua: e.rua || '',
    numero: e.numero || '',
    bairroSel: e.bairro ? (naTabela ? e.bairro : '__outro') : '',
    bairroOutro: e.bairro && !naTabela ? e.bairro : '',
    complemento: e.complemento || '',
    referencia: e.referencia || '',
  };
}

// Cadastro de clientes (só o restaurante enxerga e edita).
export default function Clientes({ fb, config, clientes, onNovoPedido }) {
  const [busca, setBusca] = useState('');
  const [form, setForm] = useState(null); // null = lista; objeto = formulário
  const [original, setOriginal] = useState(null); // telefone do cadastro que está sendo editado
  const [erros, setErros] = useState([]);
  const [msg, setMsg] = useState('');
  const [salvando, setSalvando] = useState(false);

  const lista = useMemo(() => buscarClientes(clientes, busca), [clientes, busca]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  function novo() {
    setForm(VAZIO);
    setOriginal(null);
    setErros([]);
    setMsg('');
  }

  function editar(c) {
    setForm(formDoCliente(c, config));
    setOriginal(c.telefone);
    setErros([]);
    setMsg('');
  }

  async function salvar() {
    const bairro = form.bairroSel === '__outro' ? form.bairroOutro : form.bairroSel;
    const { erros: e, cliente } = validarCliente({ ...form, bairro });
    setErros(e);
    if (e.length) return;
    setSalvando(true);
    try {
      const ref = doc(fb.db, 'clientes', cliente.telefone);
      if (cliente.telefone !== original) {
        const ja = await getDoc(ref);
        if (ja.exists()) {
          setErros([`Já existe um cliente com esse telefone: ${ja.data().nome}.`]);
          return;
        }
      }
      await setDoc(ref, { ...cliente, atualizadoEm: serverTimestamp() });
      if (original && original !== cliente.telefone) await deleteDoc(doc(fb.db, 'clientes', original));
      setForm(null);
      setMsg(`Cliente "${cliente.nome}" salvo.`);
    } catch (err) {
      setErros(['Não consegui salvar. Confira a internet e as regras do Firestore (a coleção "clientes" precisa estar liberada).']);
    } finally {
      setSalvando(false);
    }
  }

  async function apagar(c) {
    if (!window.confirm(`Apagar o cadastro de "${c.nome}"? Os pedidos antigos dele não são afetados.`)) return;
    try {
      await deleteDoc(doc(fb.db, 'clientes', c.telefone));
      setMsg(`Cadastro de "${c.nome}" apagado.`);
    } catch (e) {
      setMsg('Não consegui apagar. Tente de novo.');
    }
  }

  if (form) {
    return (
      <div>
        <div className="row spread">
          <h2>{original ? 'Editar cliente' : 'Novo cliente'}</h2>
          <button className="btn secondary small" onClick={() => setForm(null)}>Cancelar</button>
        </div>
        {erros.length > 0 && (
          <div className="alert" role="alert"><ul>{erros.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
        )}
        <div className="card">
          <label className="field" htmlFor="cl-nome">Nome</label>
          <input id="cl-nome" type="text" value={form.nome} onChange={(e) => set('nome', e.target.value)} />
          <label className="field" htmlFor="cl-tel">Telefone com DDD</label>
          <input id="cl-tel" type="tel" inputMode="tel" placeholder="31 99999-8888" value={form.telefone} onChange={(e) => set('telefone', e.target.value)} />
          <p className="small muted">O cliente digita este telefone no site e os dados dele aparecem sozinhos.</p>

          <h3>Endereço de entrega (opcional)</h3>
          <div className="grid2">
            <div><label className="field">Rua</label><input type="text" value={form.rua} onChange={(e) => set('rua', e.target.value)} /></div>
            <div><label className="field">Número</label><input type="text" value={form.numero} onChange={(e) => set('numero', e.target.value)} /></div>
          </div>
          <label className="field">Bairro</label>
          <select value={form.bairroSel} onChange={(e) => set('bairroSel', e.target.value)}>
            <option value="">Escolha o bairro</option>
            {config.bairros.map((b) => <option key={b.nome} value={b.nome}>{b.nome} — {formatBRL(b.taxa)}</option>)}
            <option value="__outro">Outro bairro</option>
          </select>
          {form.bairroSel === '__outro' && (
            <>
              <label className="field">Qual bairro?</label>
              <input type="text" value={form.bairroOutro} onChange={(e) => set('bairroOutro', e.target.value)} />
            </>
          )}
          <div className="grid2">
            <div><label className="field">Complemento</label><input type="text" value={form.complemento} onChange={(e) => set('complemento', e.target.value)} /></div>
            <div><label className="field">Referência</label><input type="text" value={form.referencia} onChange={(e) => set('referencia', e.target.value)} /></div>
          </div>
        </div>
        <div className="row">
          <button className="btn ok" onClick={salvar} disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar cliente'}</button>
          <button className="btn secondary" onClick={() => setForm(null)}>Cancelar</button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="row spread" style={{ marginBottom: 8 }}>
        <input
          type="text"
          placeholder="Buscar por nome, telefone ou rua"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          style={{ flex: 1, minWidth: 220 }}
          aria-label="Buscar cliente"
        />
        <button className="btn ok" onClick={novo}>+ Novo cliente</button>
      </div>
      <p className="small muted">{clientes.length} cliente{clientes.length === 1 ? '' : 's'} cadastrado{clientes.length === 1 ? '' : 's'}.</p>
      {msg && <div className="info">{msg}</div>}
      {clientes.length === 0 && (
        <div className="card muted">
          Nenhum cliente cadastrado ainda. Cadastre aqui quem tem dificuldade para pedir: depois basta o cliente digitar o telefone no
          site, ou você escolher o nome ao criar um pedido.
        </div>
      )}
      {lista.map((c) => (
        <div className="card" key={c.telefone}>
          <div className="row spread">
            <div>
              <b style={{ fontSize: 20 }}>{c.nome}</b>
              <div className="small">{formatarTelefone(c.telefone)}</div>
              <div className="small muted">{enderecoEmTexto(c.endereco) || 'Sem endereço cadastrado'}</div>
            </div>
            <div className="row">
              <button className="btn small" onClick={() => onNovoPedido(c)}>Fazer pedido</button>
              <button className="btn secondary small" onClick={() => editar(c)}>Editar</button>
              <button className="btn danger small" onClick={() => apagar(c)}>Apagar</button>
            </div>
          </div>
        </div>
      ))}
      {clientes.length > 0 && lista.length === 0 && <div className="card muted">Nenhum cliente encontrado para “{busca}”.</div>}
    </>
  );
}
