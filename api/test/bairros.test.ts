import { describe, expect, it } from 'vitest';
import { exactBairro, matchBairros, nameKey } from '../../shared/bairros.js';
import { bairroCentre } from '../src/lib/domain.js';

describe('Bairros e referências', () => {
  const list = ['Aeroporto', 'Aeroporto de Quelimane', 'Icídua', '1º de Maio', 'Bairro Novo', 'Manga-A'].map(name => ({ name }));
  it('aceita grafias comuns de nomes e ordinais', () => {
    expect(exactBairro(list, ' Bairro   de Icidua ')?.name).toBe('Icídua');
    expect(exactBairro(list, '1 de Maio')?.name).toBe('1º de Maio');
    expect(exactBairro(list, 'bairro novo')?.name).toBe('Bairro Novo');
    expect(nameKey('Manga A')).toBe(nameKey('Manga-A'));
    expect(matchBairros(list, 'Bairro de Icí')).toHaveLength(1);
    expect(matchBairros(list, '')).toHaveLength(list.length);
  });
  it('não escolhe um nome incompleto ou ambíguo', () => {
    expect(exactBairro(list, 'Aero')).toBeUndefined();
    expect(exactBairro([...list, { name: 'Icidua' }], 'icidua')).toBeUndefined();
    expect(exactBairro(list, 'Aeroporto')?.name).toBe('Aeroporto');
  });
  it('só identifica automaticamente um bairro único na cidade correcta', () => {
    const area = { label: 'Icidua, Quelimane, Moçambique', addressType: 'suburb' };
    const centre = (options: typeof area[]) => bairroCentre(options, 'Icídua', 'Quelimane');
    expect(centre([area])).toBe(area);
    expect(centre([area, { ...area }])).toBeNull();
    expect(centre([{ ...area, label: 'Icídua, Maputo' }])).toBeNull();
    expect(centre([{ ...area, label: 'Icídua Velha, Quelimane' }])).toBeNull();
    expect(centre([{ ...area, addressType: 'shop' }])).toBeNull();
  });
});
