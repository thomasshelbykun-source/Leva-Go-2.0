import { useRef, useState } from 'react';
import { useSession } from './session';
import { Button } from './ui';
import { prepareUpload } from './uploads';

export function FilePicker({ label, disabled, multiple, allowPdf, onPick }: {
  label: string; disabled: boolean; multiple?: boolean; allowPdf: boolean; onPick: (files: File[]) => void;
}) {
  // Na app antiga, image/* e capture abrem ambos o mesmo selector. Pedir o
  // selector de ficheiros do sistema nesse caso, sem precisar de actualizar o APK.
  const legacy = navigator.userAgent.includes('LevaGoApp') && !navigator.userAgent.includes('NativePhotoPicker');
  const input = {
    type: 'file',
    disabled,
    // Limpar apenas no toque seguinte. Alguns WebViews perdem o acesso ao
    // ficheiro da galeria se o campo for esvaziado antes de terminar a leitura.
    onClick: (e: React.MouseEvent<HTMLInputElement>) => { e.currentTarget.value = ''; },
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.currentTarget.files ?? []);
      if (files.length) onPick(files);
    },
  };
  return <div className="file-picker" role="group" aria-label={label}>
    <span className="field-label">{label}</span>
    <div className="file-options">
      <label className="btn btn-secondary file-choice">
        Galeria
        <input {...input} aria-label="Galeria" accept={legacy ? undefined : 'image/*'} multiple={multiple} />
      </label>
      <label className="btn btn-secondary file-choice">
        Tirar fotografia
        <input {...input} aria-label="Tirar fotografia" accept="image/*" capture="environment" />
      </label>
      <label className="btn btn-secondary file-choice">
        {allowPdf ? 'Ficheiros ou PDF' : 'Ficheiros'}
        <input {...input} aria-label={allowPdf ? 'Ficheiros ou PDF' : 'Ficheiros'}
          accept={allowPdf ? 'image/*,application/pdf' : undefined} multiple={multiple} />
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
          form.set('file', file);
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
      onPick={async files => {
        if (items.length + files.length > 6) {
          setError('Escolha até 6 ficheiros no total. A última selecção não foi adicionada.');
          return;
        }
        setError('');
        setProgress('A abrir ficheiros…');
        try {
          const ready: File[] = [];
          for (const file of files) ready.push(await prepareUpload(file, allowPdf));
          setItems(prev => [...prev, ...ready]);
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Não foi possível abrir os ficheiros.');
        } finally {
          setProgress('');
        }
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
  return { count: items.length, upload, picker, clear, busy: !!progress, invalid: !!error || !!progress };
}
