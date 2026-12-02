// Cadastro de clientes. O documento usa o telefone (só números, DDD + número) como identificador,
// assim o site do cliente consegue achar o cadastro sem listar os demais.

// "(31) 99999-8888" / "+55 31 99999-8888" -> "31999998888" (10 ou 11 dígitos) ou "" se inválido.
export function normalizarTelefone(bruto) {
  let d = String(bruto || '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? d : '';
}

export function formatarTelefone(bruto) {
  const d = normalizarTelefone(bruto);
  if (!d) return String(bruto || '');
  const ddd = d.slice(0, 2);
  const resto = d.slice(2);
  return resto.length === 9 ? `(${ddd}) ${resto.slice(0, 5)}-${resto.slice(5)}` : `(${ddd}) ${resto.slice(0, 4)}-${resto.slice(4)}`;
}

// "Rua X, 105 - Centro - AP201"
export function enderecoEmTexto(e) {
  if (!e || (!e.rua && !e.bairro)) return '';
  const rua = [e.rua, e.numero].filter(Boolean).join(', ');
  return [rua, e.bairro, e.complemento].filter(Boolean).join(' - ');
}

// "Carolina - Rua X, 105 - Centro - AP201"
export function rotuloCliente(c) {
  const end = enderecoEmTexto(c.endereco);
  return end ? `${c.nome} - ${end}` : c.nome;
}

export function buscarClientes(lista, texto) {
  const t = String(texto || '').trim().toLowerCase();
  const digitos = t.replace(/\D/g, '');
  const base = [...(lista || [])].sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  if (!t) return base;
  return base.filter((c) => {
    const alvo = `${c.nome} ${enderecoEmTexto(c.endereco)}`.toLowerCase();
    return alvo.includes(t) || (digitos.length >= 3 && String(c.telefone || '').includes(digitos));
  });
}

// Valida o formulário de cadastro e devolve o documento pronto para salvar.
export function validarCliente(f) {
  const erros = [];
  const nome = String(f.nome || '').trim();
  if (nome.length < 2) erros.push('Informe o nome do cliente.');
  if (nome.length > 80) erros.push('O nome está muito longo (máximo 80 letras).');
  const telefone = normalizarTelefone(f.telefone);
  if (!telefone) erros.push('Informe o telefone com DDD (ex.: 31 99999-8888).');
  const endereco = {
    rua: String(f.rua || '').trim(),
    numero: String(f.numero || '').trim(),
    bairro: String(f.bairro || '').trim(),
    complemento: String(f.complemento || '').trim(),
    referencia: String(f.referencia || '').trim(),
  };
  const algum = Object.values(endereco).some(Boolean);
  if (algum && (!endereco.rua || !endereco.numero || !endereco.bairro)) {
    erros.push('Para guardar o endereço, preencha rua, número e bairro (ou deixe tudo vazio).');
  }
  return { erros, cliente: erros.length ? null : { nome, telefone, endereco } };
}
