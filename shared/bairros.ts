/** A grafia original fica visível. Estas regras só servem para comparar nomes. */
export const cleanName = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ');
export const nameKey = (s: string) =>
  cleanName(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/(\d)\.?(?:º|°|o)(?=\s|$)/g, '$1').replace(/[-–]+/g, ' ').replace(/\s+/g, ' ').trim();

function aliases(s: string) {
  const key = nameKey(s);
  return [key, key.replace(/^bairro (?:d[aeo] )?/, '')];
}

export function exactBairro<T extends { name: string }>(list: T[], text: string): T | undefined {
  const key = nameKey(text);
  if (!key) return;
  const full = list.filter(b => nameKey(b.name) === key);
  if (full.length) return full.length === 1 ? full[0] : undefined;
  const short = aliases(text)[1]!;
  const matches = list.filter(b => aliases(b.name)[1] === short);
  if (matches.length === 1) return matches[0];
}

export function matchBairros<T extends { name: string }>(list: T[], text: string): T[] {
  if (!text.trim()) return list;
  const keys = aliases(text).filter(Boolean);
  const prefix: T[] = [], partial: T[] = [];
  for (const item of list) {
    const name = nameKey(item.name);
    if (keys.some(k => name.startsWith(k) || name.includes(' ' + k))) prefix.push(item);
    else if (keys.some(k => name.includes(k))) partial.push(item);
  }
  return [...prefix, ...partial];
}
