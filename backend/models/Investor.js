/**
 * models/Investor.js
 *
 * Data-access layer for the investors table and its related sub-tables:
 *   investor_team, investor_lender_ids, investor_mortgagee_clauses,
 *   investor_links, investor_turn_times, investor_documents,
 *   investor_notes, investor_note_tags, investor_tags.
 *
 * Route handlers call these methods instead of writing raw SQL.
 */
const db = require('../db/connection');
const { buildUpdate } = require('../utils/queryBuilder');

// Core lender fields (name, toggles, notes, is_active ...) are owned by the
// Suite. The investors row here keeps only the id the child rows point to, the
// primary AE contact, and the logo / AE photo keys.

// ============================================================
// Read side (joined to the Suite lender by legacyDashboardId = investors.id)
// ============================================================

/** Check if an investor exists by numeric id. Returns boolean. */
async function exists(id) {
  const [rows] = await db.query('SELECT id FROM investors WHERE id = ?', [id]);
  return rows.length > 0;
}

/**
 * MySQL-only list fields for many investors at once.
 * @param {number[]} ids
 * @returns {Promise<Map<number, object>>} id -> { account_executive_*, logo_url }
 */
async function findListExtras(ids) {
  const byId = new Map();
  if (!ids.length) return byId;
  const [rows] = await db.query(
    `SELECT id, account_executive_name, account_executive_email, account_executive_mobile, logo_url
     FROM investors WHERE id IN (?)`,
    [ids]
  );
  rows.forEach(r => byId.set(r.id, r));
  return byId;
}

/**
 * The MySQL side of the detail view: the investors row plus every child row.
 * @param {number} id – investors.id
 * @returns {Promise<object|null>} null when there is no such row
 */
async function findDetailById(id) {
  const [investors] = await db.query('SELECT * FROM investors WHERE id = ?', [id]);
  if (investors.length === 0) return null;

  const investor = investors[0];

  const [teamResult, lenderIdsResult, clausesResult, linksResult, turnTimesResult, documentsResult, aesResult] = await Promise.all([
    db.query('SELECT * FROM investor_team WHERE investor_id = ? ORDER BY sort_order, name', [id]),
    db.query('SELECT * FROM investor_lender_ids WHERE investor_id = ?', [id]),
    db.query('SELECT * FROM investor_mortgagee_clauses WHERE investor_id = ?', [id]),
    db.query('SELECT * FROM investor_links WHERE investor_id = ? ORDER BY link_type', [id]),
    db.query('SELECT * FROM investor_turn_times WHERE investor_id = ? ORDER BY sort_order', [id]),
    db.query('SELECT * FROM investor_documents WHERE investor_id = ? ORDER BY created_at DESC', [id]),
    db.query('SELECT * FROM investor_aes WHERE investor_id = ? ORDER BY sort_order, name', [id]),
  ]);

  investor.team = teamResult[0];
  investor.lenderIds = lenderIdsResult[0]?.[0] || {};
  investor.mortgageeClauses = clausesResult[0];
  investor.links = linksResult[0];
  investor.turnTimes = turnTimesResult[0];
  investor.documents = documentsResult[0];
  investor.aes = aesResult[0];

  return investor;
}

// ============================================================
// Sub-resources — team, lender IDs, clauses, links, turn times
// ============================================================

const PRIMARY_AE_FIELDS = [
  'account_executive_name', 'account_executive_email',
  'account_executive_mobile', 'account_executive_address',
];

/**
 * Update the primary AE contact (MySQL-only, not in the Suite).
 * Temporary: L2 moves the AE to the Suite and removes this.
 * @returns {Promise<object|null>} the AE fields, or null when the id is unknown
 */
async function updatePrimaryAe(investorId, data) {
  const q = buildUpdate('investors', PRIMARY_AE_FIELDS, data, { clause: 'id = ?', values: [investorId] });
  if (!q) return null;
  const [result] = await db.query(q.sql, q.values);
  if (result && result.affectedRows === 0) return null;
  const [rows] = await db.query(`SELECT id, ${PRIMARY_AE_FIELDS.join(', ')} FROM investors WHERE id = ?`, [investorId]);
  return rows[0] || null;
}

async function saveAes(investorId, aes) {
  await db.query('DELETE FROM investor_aes WHERE investor_id = ?', [investorId]);
  for (let i = 0; i < aes.length; i++) {
    const a = aes[i];
    if (!a.name && !a.email && !a.mobile) continue;
    await db.query(
      'INSERT INTO investor_aes (investor_id, name, email, mobile, photo_url, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
      [investorId, a.name || null, a.email || null, a.mobile || null, a.photo_url || null, a.sort_order ?? i]
    );
  }
  const [rows] = await db.query('SELECT * FROM investor_aes WHERE investor_id = ? ORDER BY sort_order, name', [investorId]);
  return rows;
}

async function saveTeam(investorId, team) {
  await db.query('DELETE FROM investor_team WHERE investor_id = ?', [investorId]);
  for (let i = 0; i < team.length; i++) {
    const m = team[i];
    if (!m.name && !m.role) continue;
    await db.query(
      'INSERT INTO investor_team (investor_id, role, name, phone, email, photo_url, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [investorId, m.role || null, m.name || null, m.phone || null, m.email || null, m.photo_url || null, m.sort_order ?? i]
    );
  }
  const [rows] = await db.query('SELECT * FROM investor_team WHERE investor_id = ? ORDER BY sort_order, name', [investorId]);
  return rows;
}

async function saveLenderIds(investorId, { fha_id, va_id, rd_id }) {
  await db.query(
    `INSERT INTO investor_lender_ids (investor_id, fha_id, va_id, rd_id)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE fha_id = ?, va_id = ?, rd_id = ?`,
    [investorId, fha_id || null, va_id || null, rd_id || null, fha_id || null, va_id || null, rd_id || null]
  );
  const [rows] = await db.query('SELECT * FROM investor_lender_ids WHERE investor_id = ?', [investorId]);
  return rows[0] || {};
}

async function saveMortgageeClauses(investorId, clauses) {
  await db.query('DELETE FROM investor_mortgagee_clauses WHERE investor_id = ?', [investorId]);
  for (const c of clauses) {
    if (!c.name) continue;
    await db.query(
      'INSERT INTO investor_mortgagee_clauses (investor_id, label, name, isaoa, address) VALUES (?, ?, ?, ?, ?)',
      [investorId, c.label || null, c.name, c.isaoa || null, c.address || null]
    );
  }
  const [rows] = await db.query('SELECT * FROM investor_mortgagee_clauses WHERE investor_id = ?', [investorId]);
  return rows;
}

async function saveLinks(investorId, links) {
  await db.query('DELETE FROM investor_links WHERE investor_id = ?', [investorId]);
  for (const l of links) {
    if (!l.url) continue;
    await db.query(
      'INSERT INTO investor_links (investor_id, link_type, url, label) VALUES (?, ?, ?, ?)',
      [investorId, l.link_type || 'other', l.url, l.label || null]
    );
  }
  const [rows] = await db.query('SELECT * FROM investor_links WHERE investor_id = ? ORDER BY link_type', [investorId]);
  return rows;
}

async function saveTurnTimes(investorId, turnTimes) {
  await db.query('DELETE FROM investor_turn_times WHERE investor_id = ?', [investorId]);
  for (let i = 0; i < turnTimes.length; i++) {
    const t = turnTimes[i];
    if (!t.label || t.value == null) continue;
    const unit = t.unit === 'hours' ? 'hours' : 'days';
    await db.query(
      'INSERT INTO investor_turn_times (investor_id, label, value, unit, sort_order) VALUES (?, ?, ?, ?, ?)',
      [investorId, t.label, t.value, unit, t.sort_order ?? i]
    );
  }
  const [rows] = await db.query('SELECT * FROM investor_turn_times WHERE investor_id = ? ORDER BY sort_order', [investorId]);
  return rows;
}

// ============================================================
// Documents
// ============================================================

async function getDocuments(investorId) {
  const [docs] = await db.query(
    'SELECT * FROM investor_documents WHERE investor_id = ? ORDER BY created_at DESC',
    [investorId]
  );
  return docs;
}

async function createDocument(investorId, { fileName, fileKey, fileSize, fileType, docType, uploadedBy }) {
  const [result] = await db.query(
    `INSERT INTO investor_documents (investor_id, file_name, file_key, file_size, file_type, doc_type, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [investorId, fileName, fileKey, fileSize || null, fileType || null, docType || null, uploadedBy || null]
  );
  return result.insertId;
}

async function findDocument(investorId, docId) {
  const [rows] = await db.query(
    'SELECT * FROM investor_documents WHERE id = ? AND investor_id = ?',
    [docId, investorId]
  );
  return rows[0] || null;
}

async function updateDocumentType(docId, docType) {
  // docType is a short whitelist string (validated in the route handler).
  // null/empty clears the classification.
  await db.query(
    'UPDATE investor_documents SET doc_type = ? WHERE id = ?',
    [docType || null, docId]
  );
}

async function deleteDocument(docId) {
  await db.query('DELETE FROM investor_documents WHERE id = ?', [docId]);
}

// ============================================================
// Logo & photo helpers (DB operations only — S3 calls stay in routes)
// ============================================================

async function getLogoUrl(investorId) {
  const [rows] = await db.query('SELECT logo_url FROM investors WHERE id = ?', [investorId]);
  return rows[0]?.logo_url || null;
}

async function setLogoUrl(investorId, fileKey) {
  await db.query('UPDATE investors SET logo_url = ?, updated_at = NOW() WHERE id = ?', [fileKey, investorId]);
}

async function clearLogoUrl(investorId) {
  await db.query('UPDATE investors SET logo_url = NULL, updated_at = NOW() WHERE id = ?', [investorId]);
}

async function getAePhotoUrl(investorId) {
  const [rows] = await db.query('SELECT account_executive_photo_url FROM investors WHERE id = ?', [investorId]);
  return rows[0]?.account_executive_photo_url || null;
}

async function setAePhotoUrl(investorId, fileKey) {
  await db.query('UPDATE investors SET account_executive_photo_url = ?, updated_at = NOW() WHERE id = ?', [fileKey, investorId]);
}

async function clearAePhotoUrl(investorId) {
  await db.query('UPDATE investors SET account_executive_photo_url = NULL, updated_at = NOW() WHERE id = ?', [investorId]);
}

// ============================================================
// Notes
// ============================================================

/** Attach tag objects to an array of note rows. */
async function attachNoteTags(notes) {
  if (!notes.length) return notes;
  const noteIds = notes.map(n => n.id);
  const [rows] = await db.query(
    `SELECT nt.note_id, t.id, t.name, t.color
     FROM investor_note_tags nt
     JOIN investor_tags t ON nt.tag_id = t.id
     WHERE nt.note_id IN (?)`,
    [noteIds]
  );
  const byNote = {};
  rows.forEach(r => {
    (byNote[r.note_id] = byNote[r.note_id] || []).push({ id: r.id, name: r.name, color: r.color });
  });
  notes.forEach(n => { n.tags = byNote[n.id] || []; });
  return notes;
}

/** Replace all tags for a note. */
async function syncNoteTags(noteId, tagIds) {
  await db.query('DELETE FROM investor_note_tags WHERE note_id = ?', [noteId]);
  if (tagIds && tagIds.length > 0) {
    const values = tagIds.map(tid => [noteId, parseInt(tid)]);
    await db.query('INSERT IGNORE INTO investor_note_tags (note_id, tag_id) VALUES ?', [values]);
  }
}

async function getNotes(investorId) {
  const [notes] = await db.query(
    'SELECT * FROM investor_notes WHERE investor_id = ? ORDER BY created_at DESC',
    [investorId]
  );
  await attachNoteTags(notes);
  return notes;
}

async function createNote(investorId, { userId, authorName, content, tagIds }) {
  const [result] = await db.query(
    'INSERT INTO investor_notes (investor_id, author_id, author_name, content) VALUES (?, ?, ?, ?)',
    [investorId, userId, authorName, content.trim()]
  );
  if (Array.isArray(tagIds) && tagIds.length > 0) {
    await syncNoteTags(result.insertId, tagIds);
  }
  const [note] = await db.query('SELECT * FROM investor_notes WHERE id = ?', [result.insertId]);
  await attachNoteTags(note);
  return note[0];
}

async function findNote(investorId, noteId) {
  const [rows] = await db.query(
    'SELECT * FROM investor_notes WHERE id = ? AND investor_id = ?',
    [noteId, investorId]
  );
  return rows[0] || null;
}

async function updateNote(noteId, { content, tagIds }) {
  await db.query('UPDATE investor_notes SET content = ? WHERE id = ?', [content.trim(), noteId]);
  if (Array.isArray(tagIds)) {
    await syncNoteTags(parseInt(noteId), tagIds);
  }
  const [updated] = await db.query('SELECT * FROM investor_notes WHERE id = ?', [noteId]);
  await attachNoteTags(updated);
  return updated[0];
}

async function deleteNote(noteId) {
  await db.query('DELETE FROM investor_notes WHERE id = ?', [noteId]);
}

// ============================================================
// Tags
// ============================================================

async function getTags() {
  const [tags] = await db.query(
    `SELECT t.*, (SELECT COUNT(*) FROM investor_note_tags nt WHERE nt.tag_id = t.id) AS usage_count
     FROM investor_tags t ORDER BY t.name`
  );
  return tags;
}

async function createTag(name, color, userId) {
  await db.query(
    'INSERT INTO investor_tags (name, color, created_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE id=id',
    [name.trim(), color || '#8cc63e', userId]
  );
  const [tags] = await db.query('SELECT * FROM investor_tags WHERE name = ?', [name.trim()]);
  return tags[0];
}

/**
 * Delete a tag. Returns { success, error? }.
 * Blocks deletion if the tag is in use on notes.
 */
async function deleteTag(tagId) {
  const [usage] = await db.query('SELECT COUNT(*) AS cnt FROM investor_note_tags WHERE tag_id = ?', [tagId]);
  if (usage[0].cnt > 0) {
    return { success: false, inUseCount: usage[0].cnt };
  }
  await db.query('DELETE FROM investor_tags WHERE id = ?', [tagId]);
  return { success: true };
}

/** Tag names grouped by investor_id (for frontend search). */
async function getNoteTagsMap() {
  const [rows] = await db.query(
    `SELECT n.investor_id, t.name
     FROM investor_note_tags nt
     JOIN investor_notes n ON nt.note_id = n.id
     JOIN investor_tags t ON nt.tag_id = t.id
     GROUP BY n.investor_id, t.name
     ORDER BY n.investor_id`
  );
  const map = {};
  rows.forEach(r => {
    if (!map[r.investor_id]) map[r.investor_id] = [];
    map[r.investor_id].push(r.name);
  });
  return map;
}

// ============================================================
// Exports
// ============================================================
module.exports = {
  // Read side
  exists,
  findListExtras,
  findDetailById,
  // Sub-resources
  updatePrimaryAe,
  saveAes,
  saveTeam,
  saveLenderIds,
  saveMortgageeClauses,
  saveLinks,
  saveTurnTimes,
  // Documents
  getDocuments,
  createDocument,
  findDocument,
  updateDocumentType,
  deleteDocument,
  // Logos & photos
  getLogoUrl,
  setLogoUrl,
  clearLogoUrl,
  getAePhotoUrl,
  setAePhotoUrl,
  clearAePhotoUrl,
  // Notes
  getNotes,
  createNote,
  findNote,
  updateNote,
  deleteNote,
  // Tags
  getTags,
  createTag,
  deleteTag,
  getNoteTagsMap,
};
