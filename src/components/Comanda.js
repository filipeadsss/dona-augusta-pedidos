import { formatBRL } from '@/lib/money';
import { TAMANHOS, TAMANHOS_PRATO, PAGAMENTOS } from '@/lib/defaults';
import { formatarTelefone } from '@/lib/clientes';
import { calcularTroco } from '@/lib/pricing';

// Folha de impressão para impressora térmica (aparece só na hora de imprimir).
const obsDe = (m, nome) => (m.obsItens || []).find((o) => o.item === nome)?.obs || '';

export default function Comanda({ pedido, restaurante, largura = 80, copia = false }) {
  const w = largura === 58 ? 58 : 80;
  const data = pedido.createdAt?.toDate ? pedido.createdAt.toDate() : null;
  const e = pedido.endereco || {};
  const troco = pedido.pagamento === 'dinheiro' && pedido.trocoPara ? calcularTroco(pedido.total, pedido.trocoPara) : null;

  return (
    <div className="comanda" style={{ width: `${w - 6}mm` }}>
      <style>{`@page { size: ${w}mm auto; margin: 2mm; }`}</style>
      <h1>{restaurante}</h1>
      {copia && <div className="copia">*** REIMPRESSÃO / CÓPIA ***</div>}
      <div className="center big">PEDIDO Nº {pedido.numero ?? '—'}</div>
      <div className="center">{data ? data.toLocaleString('pt-BR') : ''}</div>
      <div className="sep" />
      <div className="cliente">{pedido.nome}</div>
      {pedido.telefone ? <div>Tel.: {formatarTelefone(pedido.telefone)}</div> : null}
      <div className="big">{pedido.tipo === 'entrega' ? 'ENTREGA' : 'RETIRADA NO BALCÃO'}</div>
      {pedido.tipo === 'entrega' && (
        <div>
          {e.rua}, {e.numero} - {e.bairro}
          {e.complemento ? <div>Compl.: {e.complemento}</div> : null}
          {e.referencia ? <div>Ref.: {e.referencia}</div> : null}
          {pedido.taxaAConfirmar ? <div className="destaque">TAXA DE ENTREGA A CONFIRMAR</div> : null}
        </div>
      )}
      <div className="sep" />

      {pedido.marmitas.map((m, i) => (
        <div className="bloco" key={i}>
          <div className="big">MARMITA {i + 1} - {TAMANHOS[m.tamanho]}</div>
          {(m.acrescimos || []).filter((a) => a.ref === '__sem_arroz__').map((a) => (
            <div className="item destaque" key={a.ref}>• {a.nome.toUpperCase()}</div>
          ))}
          {m.acompanhamentos.length ? (
            m.acompanhamentos.map((a, j) => (
              <div className="item" key={j}>• {a}{obsDe(m, a) ? <span className="obs"> ({obsDe(m, a)})</span> : null}</div>
            ))
          ) : (
            <div className="item">Sem acompanhamentos</div>
          )}
          <div className="proteina">
            {m.proteina ? `PROTEÍNA: ${m.proteina.nome}` : 'SEM PROTEÍNA'}
            {m.proteina && obsDe(m, m.proteina.nome) ? <span className="obs"> ({obsDe(m, m.proteina.nome)})</span> : null}
          </div>
          {(m.acrescimos || []).filter((a) => a.ref !== '__sem_arroz__').map((a) => (
            <div className="item" key={a.ref}>+ {a.nome}: {formatBRL(a.valor)}</div>
          ))}
          <div className="linha"><span>valor</span><span>{formatBRL(m.preco)}</span></div>
        </div>
      ))}

      {(pedido.pratos || []).map((p, i) => (
        <div className="bloco" key={`p${i}`}>
          <div className="big">{p.tipo === 'porcao' ? 'PORÇÃO' : 'PRATO FECHADO'} - {TAMANHOS_PRATO[p.tamanho]}</div>
          <div className="proteina">{p.nome}</div>
          {p.obs ? <div className="item destaque">OBS: {p.obs}</div> : null}
          <div className="linha"><span>valor</span><span>{formatBRL(p.preco)}</span></div>
        </div>
      ))}

      {pedido.bebidas.length > 0 && (
        <>
          <div className="sep" />
          <div className="big">BEBIDAS</div>
          {pedido.bebidas.map((b, i) => (
            <div className="linha" key={i}>
              <span>{b.qtd}x {b.nome}{b.volume ? ` ${b.volume}` : ''}</span>
              <span>{formatBRL(b.precoUnit * b.qtd)}</span>
            </div>
          ))}
        </>
      )}

      {(pedido.avulsos || []).length > 0 && (
        <>
          <div className="sep" />
          <div className="big">OUTROS ITENS</div>
          {pedido.avulsos.map((a, i) => (
            <div className="linha" key={i}>
              <span>{a.qtd}x {a.nome}{a.volume ? ` ${a.volume}` : ''}</span>
              <span>{formatBRL(a.precoUnit * a.qtd)}</span>
            </div>
          ))}
        </>
      )}

      {pedido.observacoes ? (
        <>
          <div className="sep" />
          <div className="destaque">OBS: {pedido.observacoes}</div>
        </>
      ) : null}

      <div className="sep" />
      <div className="linha"><span>Subtotal</span><span>{formatBRL(pedido.subtotal)}</span></div>
      {pedido.tipo === 'entrega' && !pedido.taxaAConfirmar && (
        <div className="linha"><span>Entrega</span><span>{formatBRL(pedido.taxaEntrega)}</span></div>
      )}
      <div className="linha big"><span>TOTAL</span><span>{formatBRL(pedido.total)}</span></div>
      <div className="sep" />
      <div>Pagamento: {PAGAMENTOS[pedido.pagamento]}</div>
      {pedido.pagamento === 'dinheiro' && (
        pedido.trocoPara ? (
          <div>
            <span className="destaque">TROCO PARA {formatBRL(pedido.trocoPara)}</span>
            {troco?.ok ? <div className="big">Levar troco: {formatBRL(troco.troco)}</div> : null}
          </div>
        ) : (
          <div>Sem troco</div>
        )
      )}
      <div className="sep" />
    </div>
  );
}
