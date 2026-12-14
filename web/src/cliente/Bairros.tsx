import { useEffect, useState } from 'react';
import { exactBairro, matchBairros } from '../../../shared/bairros';
import { LocationPicker, type Point } from './LocationPicker';
import { Icon } from '../shared/brand';

export interface Bairro {
  id: string;
  name: string;
  city?: string;
  needs_point?: boolean;
}

export interface BairroPoint {
  bairro: Bairro;
  reference: string;
  point?: Point | null;
}

export function BairroField({ question, kind, placeholder, bairros, value, onChange, same, refresh }: {
  question: string;
  kind: 'pickup' | 'dropoff';
  placeholder: string;
  bairros: Bairro[] | null;
  value: BairroPoint | null;
  onChange: (p: BairroPoint | null) => void;
  same?: boolean;
  refresh: () => void;
}) {
  const [text, setText] = useState(value?.bairro.name ?? '');
  const [focused, setFocused] = useState(false);
  const results = bairros && !value && (text.trim() || focused) ? matchBairros(bairros, text) : [];
  const select = (bairro: Bairro) => onChange({ bairro, reference: '' });

  useEffect(() => {
    if (value && exactBairro([value.bairro], text) === undefined) setText(value.bairro.name);
  }, [value?.bairro.name]);

  // Uma pesquisa escrita antes de a lista chegar também escolhe o nome completo.
  useEffect(() => {
    if (value || !bairros || !text.trim()) return;
    const exact = exactBairro(bairros, text);
    if (exact) onChange({ bairro: exact, reference: '' });
  }, [bairros, text, value, onChange]);

  const type = (t: string) => {
    setText(t);
    const exact = bairros && exactBairro(bairros, t);
    if (!exact) onChange(null);
    else if (exact.id !== value?.bairro.id) select(exact);
  };
  const needPoint = !!value && (value.bairro.needs_point || same);
  return (
    <div className="stack-sm" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
      <h3 className="ad-q">{question}</h3>
      <div className={`ad-input ${value ? 'ad-filled' : ''}`}>
        <Icon name="pin" />
        <input value={text} onChange={e => type(e.target.value)} placeholder={placeholder}
          onFocus={() => setFocused(true)} autoComplete="off" aria-label={question} maxLength={80} />
        {text && <button type="button" className="ad-clear" aria-label="Limpar" onClick={() => type('')}>
          <Icon name="close" size={16} />
        </button>}
      </div>
      {results.length > 0 && (
        <ul className="ad-results bairro-results">
          {results.map(b => (
            <li key={b.id}>
              <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { setText(b.name); select(b); }}>
                <Icon name="pin" size={18} /> {b.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {bairros && text.trim().length >= 2 && !value && results.length === 0 && (
        <p className="field-error">Não encontrámos este bairro. Verifique o nome ou <button type="button" className="link" onClick={refresh}>actualize a lista</button>.</p>
      )}
      {needPoint && value && (
        <LocationPicker key={value.bairro.id} kind={kind} bairro={value.bairro} same={same}
          value={value.point ?? null} onChange={point => onChange({ ...value, point })} />
      )}
      {value && (
        <input className="ad-ref" value={value.reference} maxLength={200}
          placeholder="Rua, casa ou ponto de referência (opcional)" aria-label="Referência"
          onChange={e => onChange({ ...value, reference: e.target.value })} />
      )}
    </div>
  );
}
