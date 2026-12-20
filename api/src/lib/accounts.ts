import type { Db } from './db.js';
import { nowIso, v } from './core.js';
import { passwordProblem } from './crypto.js';

export const legalVersion = '2026-12-07';
export const accountRules = {
  name: v.str(2, 80),
  phone: v.phone(),
  email: (x: unknown) =>
    x === undefined || x === null || (typeof x === 'string' && x.trim() === '') || (typeof x === 'string' && x.length <= 120 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.trim()))
      ? null
      : 'Indique um email válido ou deixe o campo vazio.',
  password: passwordProblem,
  consent_terms: (x: unknown) => (x === true ? null : 'É preciso aceitar os termos.'),
  consent_privacy: (x: unknown) => (x === true ? null : 'É preciso aceitar a política de privacidade.'),
  legal_version: (x: unknown) => x === legalVersion ? null : 'Actualiza a aplicação e consulta os documentos em vigor.',
};

// O registo assistido cria a conta sem emitir uma sessão em nome do candidato.
export function accountStatements(db: Db, userId: string, phone: string,
  p: {name: string; email: string | null; password_hash: string}, phoneVerified = false) {
  const now = nowIso();
  return [
    db.prepare('INSERT INTO users (id, phone, name, email, password_hash, phone_verified_at, consent_terms_at, consent_privacy_at, consent_terms_version, consent_privacy_version) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(
      userId, phone, p.name, p.email, p.password_hash, phoneVerified ? now : null, now, now, legalVersion, legalVersion,
    ),
    db.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, 'customer')").bind(userId),
  ];
}
