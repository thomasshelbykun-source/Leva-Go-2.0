import { useRef, useState } from 'react';
import { useSession } from './session';
import { Button } from './ui';
import { prepareUpload } from './uploads';

export function FilePicker({ label, disabled, multiple, allowPdf, onPick }: {
  label: string; disabled: boolean; multiple?: boolean; allowPdf: boolean; onPick: (files: File[]) => void;
}) {
  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length) onPick(files);
  }
  return <div className="file-picker" role="group" aria-label={label}>
    <span className="field-label">{label}</span>
    <div className="file-options">
      <label className="btn btn-secondary file-choice">
        {allowPdf ? 'Escolher ficheiro' : 'Galeria'}
        <input type="file" accept={allowPdf ? 'image/*,application/pdf' : 'image/*'} multiple={multiple} disabled={disabled} onChange={pick} />
      </label>
      <label className="btn btn-secondary file-choice">
        Tirar fotografia
        <input type="file" accept="image/*" capture="environment" disabled={disabled} onChange={pick} />
      </label>
    </div>
    <span className="field-hint">{allowPdf ? 'JPG, PNG, WEBP ou PDF até 4 MB. Fotos maiores são reduzidas.' : 'JPG, PNG ou WEBP. Fotos maiores que 4 MB são reduzidas.'}</span>
  </div>;
}

// A ocorrência só segue depois de todos os anexos. Em caso de falha, repetir só os que faltam.
export function useAttachments(path: '/evidence/upload' | '/courier/proofs/upload', allowPdf: boolean) {
  const { api } = useSession();
  const [items, setItems] = useState<File[]>([]);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const uploaded = useRef(new WeakMap<File, string>());
  const clear = () => { setItems([]); setError(''); };
  const upload = async () => {
    const keys: string[] = [];
    try {
      for (const file of items) {
        const previous = uploaded.current.get(file);
        if (previous) { keys.push(previous); continue; }
        setProgress(`A enviar ${keys.length + 1} de ${items.length}…`);
        try {
          const form = new FormData();
          form.set('file', await prepareUpload(file, allowPdf));
          const result = await api.upload<{ photo_key: string }>(path, form);
          if (!result?.photo_key) throw new Error('O envio não foi confirmado.');
          uploaded.current.set(file, result.photo_key);
          keys.push(result.photo_key);
        } catch (e) {
          throw new Error(`${file.name} — ${e instanceof Error ? e.message : 'Tente enviar novamente.'}`);
        }
      }
      return keys;
    } finally {
      setProgress('');
    }
  };
  const picker = (label: string, busy: boolean) => <div className="stack">
    <FilePicker label={label} multiple allowPdf={allowPdf} disabled={busy || !!progress || items.length >= 6}
      onPick={files => {
        if (items.length + files.length > 6) {
          setError('Escolha até 6 ficheiros no total. A última selecção não foi adicionada.');
          return;
        }
        setError('');
        setItems([...items, ...files]);
      }} />
    {items.map((file, i) => <div className="file-row" key={i}>
      <span>{file.name}</span>
      <Button kind="ghost" type="button" disabled={busy || !!progress} aria-label={`Remover ${file.name}`}
        onClick={() => { setItems(items.filter((_, j) => j !== i)); setError(''); }}>Remover</Button>
    </div>)}
    {error && <div role="alert"><small>{error}</small>
      <Button kind="ghost" type="button" onClick={() => setError('')}>Fechar aviso</Button>
    </div>}
    {progress && <small role="status">{progress}</small>}
  </div>;
  return { count: items.length, upload, picker, clear, busy: !!progress, invalid: !!error };
}
