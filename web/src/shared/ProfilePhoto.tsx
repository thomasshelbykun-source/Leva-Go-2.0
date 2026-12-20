import { useEffect, useState } from 'react';
import { FilePicker } from './Attachments';
import { Avatar } from './brand';
import { useSession } from './session';
import { Button, Card, Confirm, ErrorBox, Notice, useAction } from './ui';
import { prepareUpload } from './uploads';

export function AccountAvatar({ name, preview }: { name: string; preview?: File | null }) {
  const { me, api } = useSession();
  const [photo, setPhoto] = useState<{ owner: string; url: string } | null>(null);
  const version = me?.photo_version;
  const id = me?.id;
  useEffect(() => {
    setPhoto(null);
    if (!id || (!preview && !version)) return;
    let active = true;
    let url = '';
    const show = (blob: Blob) => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setPhoto({ owner: id, url });
    };
    if (preview) show(preview);
    else api.raw('/profile/photo').then(r => r.blob()).then(show).catch(() => { /* manter as iniciais */ });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [id, version, api, preview]);
  return photo && photo.owner === id
    ? <img src={photo.url} alt="Fotografia de perfil" className="avatar" style={{objectFit:'cover'}} />
    : <Avatar name={name} />;
}

export function ProfilePhoto() {
  const { api, me, setPhotoVersion } = useSession();
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState('');
  const [remove, setRemove] = useState(false);
  const a = useAction();
  return <Card className="stack profile-photo">
    <div className="row-between"><h3>Fotografia de perfil</h3><AccountAvatar name={me!.name} preview={file} /></div>
    <FilePicker label="Escolher fotografia" allowPdf={false} disabled={a.busy}
      onPick={files => {
        setMessage('');
        setFile(null);
        void a.run(async () => setFile(await prepareUpload(files[0], false, true)));
      }} />
    <ErrorBox error={a.error} />
    {message && <div role="status"><Notice tone="ok">{message}</Notice></div>}
    {file ? <>
      <Button busy={a.busy} onClick={() => a.run(async () => {
        const form = new FormData();
        form.set('file', file);
        const saved = await api.upload<{photo_version: string}>('/profile/photo', form);
        if (!saved?.photo_version) throw new Error('Não foi possível confirmar a fotografia.');
        setPhotoVersion(saved.photo_version);
        setFile(null);
        setMessage('Fotografia guardada.');
      })}>Guardar fotografia</Button>
      <Button kind="ghost" disabled={a.busy} onClick={() => { setFile(null); a.setError(null); }}>Cancelar</Button>
    </> : me?.photo_version && <Button kind="ghost" disabled={a.busy} onClick={() => setRemove(true)}>Remover fotografia</Button>}
    {remove && <Confirm title="Remover fotografia de perfil?" danger confirmLabel="Remover" onClose={() => setRemove(false)}
      onConfirm={async () => {
        await api.del('/profile/photo');
        setPhotoVersion(null);
        a.setError(null);
        setMessage('Fotografia removida.');
        return true;
      }} />}
  </Card>;
}
