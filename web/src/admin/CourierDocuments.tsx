import { requiredDocuments } from '../shared/CourierUpload';
import { lazy, Suspense, useEffect, useState } from 'react';
import { DOCS, dateTime, lbl } from '../shared/format';
import { useSession } from '../shared/session';
import { Badge, Button, Card, ErrorBox, Loaded, useAction, useLoad } from '../shared/ui';

const PdfDocument = lazy(() => import('./PdfDocument'));

export type CourierDocument = { id: string; kind: string; vehicle_id?: string; status: string; created_at: string };
type Vehicle = { id: string; kind: string; plate?: string; missing_docs: string[] };
type Props = {
  documents: CourierDocument[]; vehicles: Vehicle[]; vehicle?: Vehicle;
  onReview: (doc: CourierDocument, status: 'approved' | 'rejected') => Promise<void>;
  onActivate?: (doc: CourierDocument) => void;
  own: boolean;
};

export function CourierDocuments({ documents, vehicles, vehicle, onReview, own, onActivate }: Props) {
  const [selected, setSelected] = useState<string>();
  const current = documents.find(doc => doc.id === selected);
  const needed = vehicle ? requiredDocuments(vehicle) : [];
  const relevant = needed.map(kind => {
    const matches = documents.filter(doc => doc.kind === kind && (kind !== 'livrete' || doc.vehicle_id === vehicle?.id));
    const latest = matches.at(-1);
    return latest?.status === 'rejected' ? [...matches].reverse().find(d => d.status === 'approved') ?? latest : latest;
  });
  const lastDoc = current?.status === 'pending' && vehicle?.missing_docs.length === 1 &&
    vehicle.missing_docs[0] === current.kind && (current.kind !== 'livrete' || current.vehicle_id === vehicle.id);
  const others = [...documents].reverse().filter(doc => !relevant.includes(doc));
  const row = (kind: string, doc?: CourierDocument) => {
    const name = DOCS[kind] ?? kind;
    const plate = doc?.vehicle_id && vehicles.find(v => v.id === doc.vehicle_id)?.plate;
    return <li key={doc?.id ?? kind} className="document-row">
      <div><strong>{name}</strong>{doc && <small>{[plate, dateTime(doc.created_at)].filter(Boolean).join(' · ')}</small>}</div>
      <Badge tone={doc?.status === 'approved' ? 'ok' : doc?.status === 'rejected' ? 'bad' : 'warn'}>
        {doc ? doc.status === 'pending' ? 'Por rever' : lbl(doc.status) : 'Por enviar'}
      </Badge>
      {doc && <button type="button" className="doc-open" aria-label={`Rever ${name}`} onClick={() => setSelected(doc.id)}>Rever</button>}
    </li>;
  };
  return <Card className="document-card">
    <div className="row-between"><h2>Documentos</h2>{vehicle && <Badge tone={vehicle.missing_docs.length ? 'warn' : 'ok'}>
      {needed.filter(kind => !vehicle.missing_docs.includes(kind)).length} de {needed.length} aprovados
    </Badge>}</div>
    <ul className="document-list">{needed.map((kind, i) => row(kind, relevant[i]))}</ul>
    {others.length > 0 && (vehicle ? <details open={others.some(doc => doc.status === 'pending')}><summary>Outros documentos e versões anteriores ({others.length})</summary>
      <ul className="document-list">{others.map(doc => row(doc.kind, doc))}</ul></details> : <ul className="document-list">{others.map(doc => row(doc.kind, doc))}</ul>)}
    {!vehicle && !documents.length && <p className="muted">Nenhum documento enviado.</p>}
    {own && <p className="small">Outro administrador precisa de rever os teus documentos e a tua candidatura.</p>}
    {current && <DocumentFile key={current.id} doc={current} own={own} onClose={() => setSelected(undefined)}
      activate={lastDoc && onActivate ? () => { setSelected(undefined); onActivate(current); } : undefined}
      onReview={async status => { await onReview(current, status); setSelected(undefined); }} />}
  </Card>;
}

function DocumentFile({ doc, own, onClose, onReview, activate }: {
  activate?: () => void;
  doc: CourierDocument; own: boolean; onClose: () => void; onReview: (status: 'approved' | 'rejected') => Promise<void>;
}) {
  const action = useAction();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const { api } = useSession();
  const q = useLoad(async () => (await api.raw(`/admin/documents/${doc.id}/file`)).blob(), [doc.id]);
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!q.data || !q.data.type.startsWith('image/')) return;
    const objectUrl = URL.createObjectURL(q.data);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [q.data]);
  return <div className="modal-back"><section className="modal document-viewer" role="dialog" aria-modal="true" aria-label={DOCS[doc.kind] ?? doc.kind}>
    <div className="row-between"><h2>{DOCS[doc.kind] ?? doc.kind}</h2><button type="button" className="doc-open" autoFocus disabled={action.busy} onClick={onClose}>Fechar</button></div>
    <Loaded q={q}>{blob => <>
      <div className="doc-preview">
      {blob.type === 'application/pdf' ? <Suspense fallback={<p>A abrir o PDF…</p>}><PdfDocument file={blob} onReady={setReady} /></Suspense> :
        url && <img src={url} onLoad={() => setReady(true)} onError={() => setFailed(true)} alt={DOCS[doc.kind] ?? doc.kind} />}
      </div>
      {failed && <p role="alert">Não foi possível abrir a imagem. Peça um novo ficheiro.</p>}
      <ErrorBox error={action.error} />
      {!own && <div className="doc-review">
        {doc.status !== 'rejected' && <Button kind="danger" disabled={action.busy} onClick={() => action.run(() => onReview('rejected'))}>Rejeitar documento</Button>}
        {doc.status !== 'approved' && <Button kind={activate ? 'secondary' : 'primary'} disabled={!ready || failed} busy={action.busy} onClick={() => action.run(() => onReview('approved'))}>Aprovar documento</Button>}
        {activate && <Button disabled={!ready || failed || action.busy} onClick={activate}>Aprovar e activar estafeta</Button>}
      </div>}
    </>}</Loaded>
  </section></div>;
}
