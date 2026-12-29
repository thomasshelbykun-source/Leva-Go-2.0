// Formatação local: Moçambique (MZN, Africa/Maputo).
const TZ = 'Africa/Maputo';

export const mt = (cents: number | null | undefined) =>
  `${((cents ?? 0) / 100).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MT`;

export const km = (m: number | null | undefined) => m == null ? '—' : `${(m / 1000).toLocaleString('pt-PT', { maximumFractionDigits: 1 })} km`;

export const dateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('pt-PT', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

export const time = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString('pt-PT', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '';

export const minutes = (s: number | null | undefined) => `${Math.max(1, Math.round((s ?? 0) / 60))} min`;

/** Data de hoje (AAAA-MM-DD) em Maputo. */
export const todayMaputo = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString('en-CA', { timeZone: TZ });

export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export const STATUS_TONE: Record<string, string> = {
  AGUARDA_PAGAMENTO: 'warn',
  PENDENTE_ATRIBUICAO: 'info',
  ATRIBUIDO: 'info',
  ACEITE: 'info',
  RECOLHA_BLOQUEADA: 'warn',
  RECOLHIDO: 'info',
  EM_TRANSPORTE: 'info',
  ENTREGUE: 'ok',
  CANCELADO: 'muted',
  FALHA_ENTREGA: 'bad',
  DEVOLUCAO_PENDENTE: 'warn',
  DEVOLVIDO: 'muted',
};

export const STATUS_LABEL: Record<string, string> = {
  AGUARDA_PAGAMENTO: 'A aguardar pagamento',
  PENDENTE_ATRIBUICAO: 'À procura de estafeta',
  ATRIBUIDO: 'Estafeta atribuído',
  ACEITE: 'Estafeta a caminho da recolha',
  RECOLHA_BLOQUEADA: 'Recolha suspensa para verificação',
  RECOLHIDO: 'Encomenda recolhida',
  EM_TRANSPORTE: 'Em transporte',
  ENTREGUE: 'Entregue',
  CANCELADO: 'Cancelado',
  FALHA_ENTREGA: 'Falha na entrega',
  DEVOLUCAO_PENDENTE: 'Devolução pendente',
  DEVOLVIDO: 'Devolvido',
};

export const CATEGORIES: Record<string, string> = {
  documentos: 'Documentos',
  roupa: 'Roupa',
  comida: 'Comida',
  electronicos: 'Electrónicos',
  medicamentos: 'Medicamentos',
  compras: 'Compras',
  outro: 'Outro',
};

export const SERVICE: Record<string, string> = { normal: 'Normal', expressa: 'Expressa' };
export const PAY_METHOD: Record<string, string> = { paysuite: 'PaySuite', mpesa: 'M-Pesa', emola: 'e-Mola', na_entrega: 'Na entrega', sandbox: 'Teste (simulado)', subscricao: 'Subscrição' };

/** Rótulos em português para estados internos (candidaturas, planos, tarifas, documentos, perfis). */
const LABELS: Record<string, string> = {
  pending: 'Pendente', approved: 'Aprovado', rejected: 'Rejeitado', active: 'Activo', suspended: 'Suspenso',
  inactive: 'Inactivo', draft: 'Rascunho', published: 'Publicado', archived: 'Arquivado', cancelled: 'Cancelado',
  expired: 'Expirado', paid: 'Pago', failed: 'Falhou', open: 'Aberto', closed: 'Fechado', resolved: 'Resolvido',
  aberto: 'Aberto', em_curso: 'Em curso', fechado: 'Fechado', resolvido: 'Resolvido', accepted: 'Aceite', declined: 'Recusado',
  offered: 'Oferecido', completed: 'Concluído', done: 'Concluído', deleted: 'Eliminado', refunded: 'Reembolsado', requested: 'Pedido',
  retired: 'Retirado', revoked: 'Revogado', succeeded: 'Confirmado', void: 'Anulado', pending_payment: 'A aguardar pagamento',
  collect_on_delivery: 'Pagar na entrega', not_required: 'Não necessário', low: 'Baixa', normal: 'Normal', high: 'Alta', urgent: 'Urgente',
  codigo: 'Código', checklist: 'Lista de verificação', foto: 'Foto', assinatura: 'Assinatura',
  customer: 'Cliente', courier: 'Estafeta', admin: 'Admin', system: 'Sistema', baixa: 'Baixa', alta: 'Alta', urgente: 'Urgente',
  aberta: 'Aberta', aguarda_provas: 'Aguarda provas', em_analise: 'Em análise', resolvida: 'Resolvida', escalada: 'Escalada',
  recolha_confirmada: 'Recolha confirmada', recolha_suspensa: 'Recolha suspensa', entrega_confirmada: 'Entrega confirmada', entrega_falhada: 'Entrega falhada',
  devolucao_confirmada: 'Devolução confirmada', transferencia: 'Transferência', excepcao_autorizada: 'Excepção autorizada',
  aberto_violado: 'Aberta ou violada', danificado: 'Danificada', conteudo_divergente: 'Conteúdo diferente', nao_recebido: 'Não recebida', atraso: 'Atraso',
  embalagem_aberta: 'Embalagem aberta', embalagem_danificada: 'Embalagem danificada', embalagem_insegura: 'Embalagem insegura', descricao_divergente: 'Descrição diferente',
  lacre_divergente: 'Lacre divergente', anomalia_na_entrega: 'Anomalia na entrega', destinatario_ausente: 'Destinatário ausente', destinatario_recusa: 'Destinatário recusou',
  morada_errada: 'Morada errada', acidente: 'Acidente', seguranca: 'Segurança',
  independente: 'Independente', proprio: 'Próprio', interno: 'Interno · sem comissão', bicicleta: 'Bicicleta', motorizada: 'Motorizada',
};
export const lbl = (s: string | null | undefined) => (s ? LABELS[s] ?? s : '—');

/** Telemóvel de Moçambique (mesma regra da API): 8X XXX XXXX, com ou sem +258. */
export function isMzPhone(raw: string): boolean {
  let d = raw.replace(/[^\d]/g, '');
  if (d.startsWith('00258') && d.length === 14) d = d.slice(5);
  else if (d.startsWith('258') && d.length === 12) d = d.slice(3);
  return /^8[2-7]\d{7}$/.test(d);
}

export const DOCS: Record<string, string> = { bi: 'Bilhete de identidade', carta_conducao: 'Carta de condução', livrete: 'Livrete', seguro: 'Seguro', foto: 'Fotografia', outro: 'Outro' };
