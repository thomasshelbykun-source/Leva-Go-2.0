import type { Db, Stmt } from './db.js';
import { bad, conflict, MAX_FILE_BYTES, need, notFound, one, uuid, v, type AuthUser } from './core.js';
import { actorRole, auditStmt, notifyStmt } from './services.js';

type Application = {
  link_type: 'proprio' | 'independente'; vehicle_kind: 'bicicleta' | 'motorizada'; plate?: string;
  ownership: 'empresa' | 'particular'; capacity_kg: number; consent: boolean;
};

export async function submitApplication(db: Db, userId: string, body: unknown, actor?: AuthUser, newAccount?: Stmt[]) {
  const b = need<Application>(body, {
    link_type: v.oneOf('proprio', 'independente'),
    vehicle_kind: v.oneOf('bicicleta', 'motorizada'),
    plate: v.optStr(20),
    ownership: v.oneOf('empresa', 'particular'),
    capacity_kg: v.num(0.5, 15),
    consent: x => x === true ? null : 'É preciso aceitar a verificação de documentos.',
  });
  if (b.vehicle_kind === 'motorizada' && !b.plate) throw bad('matricula', 'Indique a matrícula da motorizada.');
  const appId = uuid();
  const vehicleId = uuid();
  const profile = db.prepare("INSERT INTO courier_profiles (user_id, link_type, status) VALUES (?,?,'pending') ON CONFLICT DO NOTHING").bind(userId, b.link_type);
  const writes = [
    db.prepare('INSERT INTO vehicles (id, courier_id, kind, plate, ownership, capacity_kg) VALUES (?,?,?,?,?,?)')
      .bind(vehicleId, userId, b.vehicle_kind, b.plate || null, b.ownership, b.capacity_kg),
    db.prepare('INSERT INTO courier_applications (id, user_id, link_type, vehicle_id) VALUES (?,?,?,?)')
      .bind(appId, userId, b.link_type, vehicleId),
  ];
  if (actor) {
    writes.push(
      auditStmt(db, { id: actor.id, role: actorRole(actor) }, 'courier_application.register', 'courier_application', appId,
        null, null, { user_id: userId, new_account: !!newAccount, vehicle_id: vehicleId, consent: true }),
      notifyStmt(db, userId, `courier_app:${appId}:registered`, 'conta', 'Candidatura registada', 'Acompanha os documentos e a decisão na área de estafeta.'),
    );
  }
  if (newAccount) {
    await db.batch([...newAccount, profile, ...writes]);
  } else {
    // A criação do perfil ou a revisão da sua versão serializa submissões concorrentes.
    const prior = await one<{ updated_at: string | null; blocked: boolean }>(db,
      `SELECT p.updated_at, EXISTS(SELECT 1 FROM courier_applications a WHERE a.user_id=u.id AND a.status IN ('pending','approved')) AS blocked
         FROM users u LEFT JOIN courier_profiles p ON p.user_id=u.id WHERE u.id=? AND u.status='active'`, userId);
    if (!prior) throw notFound('Conta indisponível.');
    const guard = prior.updated_at ? db.prepare(`UPDATE courier_profiles SET link_type=?,updated_at=now_iso()
      WHERE user_id=? AND status='pending' AND updated_at=?
        AND NOT EXISTS(SELECT 1 FROM courier_applications WHERE user_id=? AND status IN ('pending','approved'))`)
      .bind(b.link_type, userId, prior.updated_at, userId) : profile;
    if (prior.blocked || !await db.guarded(guard, writes)) {
      throw conflict('candidatura_existe', 'Esta conta já tem uma candidatura ou um perfil de estafeta. Consulte a ficha.');
    }
  }
  return { user_id: userId, application_id: appId, vehicle_id: vehicleId, status: 'pending' };
}

export async function attachDocument(db: Db, userId: string, form: FormData, actor?: AuthUser) {
  const file = form.get('file');
  const kind = String(form.get('kind') ?? '');
  const vehicleId = form.get('vehicle_id') ? String(form.get('vehicle_id')) : null;
  if (!['bi', 'carta_conducao', 'livrete', 'seguro', 'foto', 'outro'].includes(kind)) throw bad('tipo', 'Tipo de documento inválido.');
  if (!file || typeof file === 'string' || !file.size) throw bad('ficheiro', 'Escolha um ficheiro válido.');
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) throw bad('ficheiro', 'Use JPG, PNG, WEBP ou PDF.');
  if (file.size > MAX_FILE_BYTES) throw bad('ficheiro', 'O ficheiro tem mais de 4 MB.');
  if (kind === 'livrete' && !vehicleId) throw bad('veiculo', 'Seleccione a motorizada deste livrete.');
  if (vehicleId && !(await one(db, "SELECT 1 FROM vehicles WHERE id=? AND courier_id=? AND (? <> 'livrete' OR kind='motorizada')", vehicleId, userId, kind))) throw notFound('Veículo não encontrado.');
  const id = uuid();
  const key = `couriers/${userId}/docs/${id}`;
  const writes = [
    db.prepare('INSERT INTO file_blobs (key, content_type, size_bytes, data) VALUES (?,?,?,?)').bind(key, file.type, file.size, Buffer.from(await file.arrayBuffer())),
    db.prepare('INSERT INTO courier_documents (id, courier_id, vehicle_id, kind, r2_key, content_type) VALUES (?,?,?,?,?,?)').bind(id, userId, vehicleId, kind, key, file.type),
  ];
  if (actor) writes.push(auditStmt(db, {id: actor.id, role: actorRole(actor)}, 'document.upload', 'courier_document', id, null, null, { kind, courier_id: userId, vehicle_id: vehicleId }));
  await db.batch(writes);
  return { id, kind, status: 'pending' };
}
