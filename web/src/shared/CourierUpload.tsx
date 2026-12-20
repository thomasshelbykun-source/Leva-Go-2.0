import { useState } from 'react';
import { DOCS, lbl } from './format';
import { useSession } from './session';
import { Button, ErrorBox, Field, useAction } from './ui';

type Vehicle = { id: string; kind: string; plate?: string; capacity_kg?: number };
type Document = { kind: string; vehicle_id?: string; status: string };
export function requiredDocuments(vehicle?: Vehicle) {
  return vehicle?.kind === 'motorizada' ? ['bi', 'foto', 'carta_conducao', 'livrete'] : ['bi', 'foto'];
}

type Props = {
  path: string;
  vehicles: Vehicle[];
  vehicle?: Vehicle;
  documents: Document[];
  onSent: (kind: string) => Promise<void>;
};

export function CourierUpload({ path, vehicles, vehicle, documents, onSent }: Props) {
  const { api } = useSession();
  const [choice, setChoice] = useState('');
  const [selectedVehicle, setSelectedVehicle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [reset, setReset] = useState(0);
  const a = useAction();
  // Depois do BI, sugerir o próximo tipo em falta para não gravar a fotografia como outro BI.
  const suggested = requiredDocuments(vehicle).find(k => !documents.some(d =>
    d.kind === k && d.status !== 'rejected' && (k !== 'livrete' || d.vehicle_id === vehicle?.id)));
  const kind = choice || suggested || '';
  const forVehicle = kind === 'livrete' || kind === 'seguro';
  const options = vehicles.filter(v => v.kind === 'motorizada' || kind === 'seguro');
  const target = options.find(v => v.id === selectedVehicle) ?? options.find(v => v.id === vehicle?.id) ?? options[0];
  const clearFile = () => { setReset(n => n + 1); setFile(null); a.setError(null); };
  return <div className="stack">
    <Field label="Tipo de documento">
      <select disabled={a.busy} value={kind} onChange={e => { clearFile(); setChoice(e.target.value); setSelectedVehicle(''); }}>
        <option value="" disabled>Escolher documento</option>
        {Object.entries(DOCS).map(([k,l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </Field>
    {forVehicle && <Field label="Veículo do documento">
      <select disabled={a.busy} value={target?.id ?? ''} onChange={e => { clearFile(); setSelectedVehicle(e.target.value); }}>
        {!options.length && <option value="">Sem veículo deste tipo</option>}
        {options.map(v => <option key={v.id} value={v.id}>{lbl(v.kind)} · {v.plate || `Até ${v.capacity_kg} kg`}</option>)}
      </select>
    </Field>}
    <Field label="Ficheiro" hint="JPG, PNG, WEBP ou PDF até 4 MB.">
      <input type="file" key={reset} disabled={a.busy || !kind} accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={e => { setChoice(kind); setFile(e.target.files?.[0] ?? null); }} />
    </Field>
    <ErrorBox error={a.error} />
    <Button type="button" busy={a.busy} disabled={!kind || !file || (forVehicle && !target)}
      onClick={() => a.run(async () => {
        const form = new FormData();
        form.set('file', file!);
        form.set('kind', kind);
        if (forVehicle) form.set('vehicle_id', target.id);
        await api.upload(path, form);
        clearFile();
        setChoice('');
        setSelectedVehicle('');
        await onSent(kind);
      })}>
      {kind ? `Enviar ${DOCS[kind]}` : 'Enviar documento'}
    </Button>
  </div>;
}
