import { useEffect, useRef, useState } from 'react';
import { MapView } from '../shared/map';
import { IN_APP } from '../shared/inapp';
import { useSession } from '../shared/session';
import { Button, Field, Notice } from '../shared/ui';
import { Icon } from '../shared/brand';

export interface Point {
  lat: number;
  lon: number;
  text: string;
}

interface Address {
  id: string;
  label: string;
  description: string;
  lat: number;
  lon: number;
}

type Place = { label: string; lat: number; lon: number };
type LocalOptions = { centre: Place | null; options: Place[] };

/** Só abre a pesquisa quando falta o centro do bairro ou os dois locais coincidem. */
export function LocationPicker({ bairro, same, value, onChange, kind }: {
  bairro: { id: string; name: string; city?: string }; same?: boolean;
  value: Point | null; onChange: (p: Point | null) => void; kind: 'pickup' | 'dropoff';
}) {
  const { api } = useSession();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [saved, setSaved] = useState<Address[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [map, setMap] = useState(false);
  const current = useRef(0);
  const change = useRef(onChange);
  change.current = onChange;
  const endpoint = `/bairros/${encodeURIComponent(bairro.id)}/locais`;
  const label = kind === 'pickup' ? 'recolha' : 'entrega';
  const choose = (p: Place) => {
    ++current.current;
    setBusy(false);
    setMsg('');
    setQ('');
    setMap(false);
    change.current({ lat: p.lat, lon: p.lon, text: p.label });
  };

  useEffect(() => {
    api.get<Address[]>('/addresses').then(setSaved).catch(() => setSaved([]));
  }, [api]);

  // Uma resposta antiga nunca substitui um local que o cliente acabou de escolher.
  useEffect(() => {
    const request = ++current.current;
    setBusy(false);
    if (value || same) return () => { ++current.current; };
    setBusy(true);
    const timer = setTimeout(async () => {
      if (request !== current.current) return;
      try {
        const data = await api.get<LocalOptions>(endpoint);
        if (request !== current.current) return;
        setResults(data.options);
        if (data.centre) choose({ ...data.centre, label: bairro.name });
      } catch {
        if (request === current.current) setMsg('Não foi possível localizar o bairro automaticamente. Escolha a morada.');
      } finally {
        if (request === current.current) setBusy(false);
      }
    }, 300);
    return () => { ++current.current; clearTimeout(timer); };
  }, [api, endpoint, same, bairro.name]);

  const search = async () => {
    if (q.trim().length < 3) return;
    const request = ++current.current;
    setBusy(true);
    setMsg('');
    setResults([]);
    try {
      const data = await api.get<LocalOptions>(endpoint + '?q=' + encodeURIComponent(q.trim()));
      if (request !== current.current) return;
      setResults(data.options);
      if (!data.options.length) setMsg('Não encontrámos essa morada na área de serviço. Tente uma rua ou um local conhecido.');
    } catch {
      if (request === current.current) setMsg('A pesquisa não respondeu. Tente novamente ou use a sua localização.');
    } finally {
      if (request === current.current) setBusy(false);
    }
  };
  const locate = async (lat: number, lon: number, request: number) => {
    if (request !== current.current) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await api.get<{ label: string; coverage: { ok: boolean; reason?: string } }>(`/places/reverse?lat=${lat}&lon=${lon}`);
      if (request !== current.current) return;
      if (!r.coverage.ok) setMsg(r.coverage.reason ?? 'Fora da área de cobertura.');
      else choose({ lat, lon, label: /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(r.label) ? 'Local indicado no mapa' : r.label });
    } catch {
      if (request === current.current) setMsg('Não conseguimos confirmar a localização. Tente novamente.');
    } finally {
      if (request === current.current) setBusy(false);
    }
  };
  const here = () => {
    if (!navigator.geolocation) return setMsg('Este dispositivo não indica a localização.');
    const request = ++current.current;
    setBusy(true);
    setMsg('');
    navigator.geolocation.getCurrentPosition(
      p => void locate(p.coords.latitude, p.coords.longitude, request),
      () => { if (current.current === request) { setBusy(false); setMsg('Autorize a localização ou pesquise a morada.'); } },
      { enableHighAccuracy: true, timeout: 9000 },
    );
  };

  if (value) return (
    <div className="bairro-point">
      <span>{value.text === bairro.name ? `Centro de ${bairro.name}` : value.text}</span>
      <button type="button" className="link" onClick={() => onChange(null)}>Alterar local</button>
    </div>
  );
  return (
    <div className="stack-sm bairro-picker">
      <small>{same ? 'A entrega é no mesmo bairro. Escolha um local diferente para a entrega.' : `Escolha um local de ${label} em ${bairro.name}.`}</small>
      <form className="bairro-search" onSubmit={e => { e.preventDefault(); void search(); }}>
        <input className="ad-ref" type="search" aria-label={`Morada de ${label}`} value={q} maxLength={120}
          placeholder="Rua ou local conhecido" onChange={e => {
            ++current.current;
            setBusy(false);
            setMsg('');
            setQ(e.target.value);
            setResults([]);
          }} />
        <Button type="submit" kind="secondary" disabled={busy || q.trim().length < 3}>Procurar</Button>
      </form>
      {busy && <small role="status">A localizar…</small>}
      {results.length > 0 && <ul className="ad-results bairro-results">
        {results.map((r, i) => <li key={i}><button type="button" onClick={() => choose(r)}>
          <Icon name="pin" size={16} /> {r.label}
        </button></li>)}
      </ul>}
      {saved.length > 0 && <div className="chips">
        {saved.map(a => <button key={a.id} type="button" className="chip"
          onClick={() => choose({ lat: a.lat, lon: a.lon, label: a.description })}>{a.label}</button>)}
      </div>}
      <div className="row-between wrap">
        <button type="button" className="link" onClick={here}>Usar a minha localização</button>
        {!IN_APP && <button type="button" className="link" aria-expanded={map} onClick={() => setMap(!map)}>
          {map ? 'Fechar mapa' : 'Marcar no mapa'}
        </button>}
      </div>
      {map && <MapView height={220} onClick={(lat, lon) => void locate(lat, lon, ++current.current)} />}
      {msg && <Notice tone="warn">{msg}</Notice>}
    </div>
  );
}

/** Morada vinda de fora (moradas salvas). O número muda a cada escolha. */
export interface Preset {
  lat: number;
  lon: number;
  label: string;
  n: number;
}

/**
 * Campo de morada ao estilo dos mockups de 2026-11-05: pesquisa com pino,
 * "Usar a minha localização" (só na recolha) e "Selecionar no mapa" (só no site; o APK não tem mapa).
 */
export function AddressField({
  question, placeholder, kind, onChange, preset,
}: { question: string; placeholder: string; kind: 'pickup' | 'dropoff'; onChange: (p: Point | null) => void; preset?: Preset | null }) {
  const { api } = useSession();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ label: string; lat: number; lon: number }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [ref, setRef] = useState('');
  const [map, setMap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [base, setBase] = useState<{ lat: number; lon: number; label: string } | null>(null);

  useEffect(() => {
    if (preset) {
      setBase({ lat: preset.lat, lon: preset.lon, label: preset.label });
      setQ('');
      setResults([]);
      setMsg(null);
    }
  }, [preset]);

  useEffect(() => {
    if (base || q.trim().length < 3) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      api.get(`/places?q=${encodeURIComponent(q.trim())}`).then(setResults).catch((e) => setMsg(e.message));
    }, 450);
    return () => clearTimeout(t);
  }, [q, api, base]);

  useEffect(() => {
    if (!base) return onChange(null);
    const text = ref.trim() ? `${ref.trim()}, ${base.label}` : base.label;
    onChange({ lat: base.lat, lon: base.lon, text });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, ref]);

  const choose = async (lat: number, lon: number, lbl?: string) => {
    setMsg(null);
    setResults([]);
    if (lbl) return setBase({ lat, lon, label: lbl });
    setBusy(true);
    try {
      const r = await api.get<{ label: string; coverage: { ok: boolean; reason?: string } }>(`/places/reverse?lat=${lat}&lon=${lon}`);
      if (!r.coverage.ok) setMsg(r.coverage.reason ?? 'Fora da zona de cobertura.');
      setBase({ lat, lon, label: r.label });
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const here = () => {
    if (!navigator.geolocation) return setMsg('Este dispositivo não indica a localização.');
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => void choose(p.coords.latitude, p.coords.longitude),
      () => {
        setBusy(false);
        setMsg('Não foi possível obter a localização. Autorize o acesso ou escreva o endereço.');
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const clear = () => {
    setBase(null);
    setRef('');
    setQ('');
  };

  return (
    <section className="ad">
      <h3 className="ad-q">{question}</h3>
      <div className={`ad-input ${base ? 'ad-filled' : ''}`}>
        <Icon name="pin" size={24} />
        {base ? (
          <span className="ad-value">{base.label}</span>
        ) : (
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={question} />
        )}
        {base && (
          <button type="button" className="ad-clear" aria-label="Limpar morada" onClick={clear}>
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      {results.length > 0 && (
        <ul className="ad-results">
          {results.map((r, i) => (
            <li key={i}>
              <button type="button" onClick={() => choose(r.lat, r.lon, r.label)}>
                <Icon name="pin" size={18} /> {r.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(kind === 'pickup' || !IN_APP) && (
        <div className={`ad-actions ${kind === 'pickup' && !IN_APP ? 'ad-two' : ''}`}>
          {kind === 'pickup' && (
            <button type="button" className="ad-btn ad-btn-soft" onClick={here} disabled={busy}>
              <Icon name="crosshair" size={28} />
              <span>{busy ? 'A localizar…' : 'Usar a minha localização'}</span>
            </button>
          )}
          {!IN_APP && (
            <button type="button" className={`ad-btn ${map ? 'ad-btn-on' : ''}`} onClick={() => setMap(!map)}>
              <Icon name="mapFold" size={28} />
              <span>Selecionar no mapa</span>
            </button>
          )}
        </div>
      )}
      {map && !IN_APP && (
        <div className="ad-map">
          <MapView height={220} markers={base ? [{ lat: base.lat, lon: base.lon, kind }] : []} onClick={(lat, lon) => void choose(lat, lon)} />
          <small>Toque no mapa para marcar o ponto exacto.</small>
        </div>
      )}
      {msg && <Notice tone="warn">{msg}</Notice>}
      {base && (
        <input className="ad-ref" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} placeholder="Referência (casa, cor do portão, ponto conhecido)" />
      )}
    </section>
  );
}

/** "Moradas salvas": escolhe uma morada guardada para a recolha ou para a entrega. */
export function SavedAddresses({ onPick }: { onPick: (kind: 'pickup' | 'dropoff', a: { lat: number; lon: number; label: string }) => void }) {
  const { api } = useSession();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<Address[] | null>(null);
  useEffect(() => {
    if (open && !saved) api.get<Address[]>('/addresses').then(setSaved).catch(() => setSaved([]));
  }, [open, saved, api]);
  return (
    <div className="ad-saved">
      <button type="button" className="ad-saved-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name="bookmark" size={26} />
        <span>Moradas salvas</span>
        <span className={`ad-chev ${open ? 'ad-chev-open' : ''}`}><Icon name="chevronRight" size={20} /></span>
      </button>
      {open && (
        <ul className="ad-saved-list">
          {saved === null && <li className="small">A carregar…</li>}
          {saved?.length === 0 && <li className="small">Ainda não tens moradas guardadas. Podes guardá-las no Perfil.</li>}
          {saved?.map((a) => (
            <li key={a.id}>
              <span>
                <strong>{a.label}</strong>
                <small>{a.description}</small>
              </span>
              <span className="ad-saved-use">
                <button type="button" onClick={() => onPick('pickup', { lat: a.lat, lon: a.lon, label: a.description })}>Recolha</button>
                <button type="button" onClick={() => onPick('dropoff', { lat: a.lat, lon: a.lon, label: a.description })}>Entrega</button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
