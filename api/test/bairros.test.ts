import { afterEach, describe, expect, it, vi } from 'vitest';
import { bairroRoute, roadRoute } from '../src/lib/adapters.js';
import type { Env } from '../src/lib/core.js';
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

describe('Rotas opcionais entre bairros activos', () => {
  const env = { ENVIRONMENT: 'production', ROUTING_OSRM_URL: 'https://routing.example.test' } as Env;
  const from = { lat: -17.87, lon: 36.88 };
  const to = { lat: -17.89, lon: 36.91 };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('dispensa o serviço de rotas apenas em viagens por bairro', async () => {
    const offline = { ...env, ROUTING_OSRM_URL: undefined };
    await expect(bairroRoute(offline, from, to)).resolves.toBeNull();
    await expect(roadRoute(offline, from, to)).rejects.toMatchObject({ code: 'rotas_indisponiveis' });
  });

  it.each(['indisponível', '{"code":"NoRoute"}', '{"code":"Ok","routes":[{}]}'])('dispensa resposta inválida ou sem percurso (%s)', async body => {
    vi.stubGlobal('fetch', async () => new Response(body));
    await expect(bairroRoute(env, from, to)).resolves.toBeNull();
  });

  it('mantém distâncias medidas para verificar os limites e o preço', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ code: 'Ok', routes: [{ distance: 26000, duration: 1800 }] }));
    await expect(bairroRoute(env, from, to)).resolves.toMatchObject({ distance_m: 26000, duration_s: 1800 });
  });
});
