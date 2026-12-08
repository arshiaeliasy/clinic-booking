/**
 * اعضای خانواده و پیوست‌های پرونده.
 * یک حساب (شمارهٔ موبایل) می‌تواند چند بیمار وابسته داشته باشد تا رزرو برای فرزند/والد
 * در چند ثانیه انجام شود؛ پیوست‌ها هم به همان خانواده تعلق دارند.
 */
import { getDB, isoNow } from '../db.js';
import { cleanText } from './validate.js';

export function familyMembers(ownerPatientId) {
  const rows = getDB()
    .prepare(
      `SELECT p.id, p.first_name, p.last_name, p.mobile, p.age, p.national_code, l.relation
         FROM family_links l JOIN patients p ON p.id = l.member_patient_id
        WHERE l.owner_patient_id = ?
        ORDER BY l.id`
    )
    .all(Number(ownerPatientId));

  return rows.map((r) => ({
    id: r.id,
    firstName: r.first_name || '',
    lastName: r.last_name || '',
    fullName: `${r.first_name || ''} ${r.last_name || ''}`.trim() || 'بیمار',
    mobile: r.mobile,
    age: r.age ?? null,
    nationalCode: r.national_code || '',
    relation: r.relation || '',
  }));
}

export function addFamilyLink(ownerPatientId, memberPatientId, relation = '') {
  if (Number(ownerPatientId) === Number(memberPatientId)) return false;
  getDB()
    .prepare(
      `INSERT INTO family_links (owner_patient_id, member_patient_id, relation, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_patient_id, member_patient_id) DO UPDATE SET relation = excluded.relation`
    )
    .run(Number(ownerPatientId), Number(memberPatientId), cleanText(relation, 30), isoNow());
  return true;
}

export function removeFamilyLink(ownerPatientId, memberPatientId) {
  return (
    getDB()
      .prepare('DELETE FROM family_links WHERE owner_patient_id = ? AND member_patient_id = ?')
      .run(Number(ownerPatientId), Number(memberPatientId)).changes > 0
  );
}

/** پیوست‌های چند بیمار (خانواده) */
export function attachmentsFor(patientIds = []) {
  const ids = patientIds.map(Number).filter(Boolean);
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(',');
  const rows = getDB()
    .prepare(
      `SELECT a.*, p.first_name, p.last_name
         FROM attachments a LEFT JOIN patients p ON p.id = a.patient_id
        WHERE a.patient_id IN (${placeholders}) AND a.kind = 'document'
        ORDER BY a.id DESC LIMIT 100`
    )
    .all(...ids);

  return rows.map((a) => ({
    id: a.id,
    patientId: a.patient_id,
    patientName: `${a.first_name || ''} ${a.last_name || ''}`.trim(),
    title: a.title,
    mime: a.mime,
    size: a.size,
    createdAt: a.created_at,
    isImage: String(a.mime || '').startsWith('image/'),
    url: `/api/patient/attachments/${a.id}/file`,
  }));
}

/** تصاویر عمومی گالری مطب */
export function publishedGallery(limit = 24) {
  const rows = getDB()
    .prepare(
      `SELECT id, title, mime, original_name, created_at
         FROM attachments
        WHERE kind = 'gallery' AND published = 1 AND consent = 1 AND mime LIKE 'image/%'
        ORDER BY id DESC LIMIT ?`
    )
    .all(Math.min(60, Math.max(1, Number(limit) || 24)));

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    createdAt: r.created_at,
    url: `/api/gallery/${r.id}`,
  }));
}
