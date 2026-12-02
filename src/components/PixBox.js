'use client';

import { useState } from 'react';

// Caixa com os dados do Pix do restaurante (aparece quando o cliente escolhe pagar com Pix).
export default function PixBox({ pix }) {
  const [copiado, setCopiado] = useState(false);
  const chave = String(pix?.chave || '').trim();

  if (!chave) {
    return <p className="small muted">Você combina o Pix com o restaurante pelo WhatsApp.</p>;
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(chave);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 3000);
    } catch (e) {
      setCopiado(false);
    }
  }

  return (
    <div className="pixbox">
      <b>Dados para o Pix</b>
      {pix.favorecido && <div><span className="muted">Favorecido:</span> <b>{pix.favorecido}</b></div>}
      <div><span className="muted">Tipo de chave:</span> <b>{pix.tipoChave}</b></div>
      <div className="pixchave"><span className="muted">Chave:</span> <b>{chave}</b></div>
      {pix.banco && <div><span className="muted">Banco:</span> <b>{pix.banco}</b></div>}
      <div className="row" style={{ marginTop: 10 }}>
        <button type="button" className="btn small" onClick={copiar}>
          {copiado ? 'Chave copiada!' : 'Copiar chave Pix'}
        </button>
        <b className="pixaviso">Envie o comprovante no WhatsApp</b>
      </div>
    </div>
  );
}
