const express = require('express');
const { createWebsiteCmsRouter } = require('./index');
const { requireDbUser, requireActiveDbUser, requireAdmin } = require('../../middleware/userContext');

const REQUIRED_SERVICE_METHODS = [
  'listEntities', 'getEntity', 'saveRevision', 'publishSelection',
  'getPublication', 'rollbackPublication', 'listPublications',
];

/**
 * Production composition only: callers must supply the authorized CMS service.
 * No default storage, development actor, or authentication override is provided.
 * Without a service, the caller must leave the route unmounted.
 */
function createDashboardWebsiteCmsRouter({ service } = {}) {
  if (service === undefined || service === null) return null;
  if (!REQUIRED_SERVICE_METHODS.every(method => typeof service[method] === 'function')) {
    throw Error('website_dashboard_service_invalid');
  }

  // Loading existing auth initializes its dependencies; do so only when enabled.
  const { authenticate } = require('../../middleware/auth');
  const staffAuthentication = express.Router();
  // Owner ruling 2026-11-30: the admins get the editors. Every CMS route is admin-only, and the service
  // checks the same rule again (an active dashboard admin holds edit and publish, nobody else).
  staffAuthentication.use(authenticate, requireDbUser, requireActiveDbUser, requireAdmin);
  // Display names for the publication history (who published or rolled back).
  const describeUsers = async ids => {
    const db = require('../../db/connection');
    const [rows] = await db.query('SELECT id, name FROM users WHERE id IN (?)', [ids]);
    return Object.fromEntries(rows.map(row => [String(row.id), String(row.name ?? '')]));
  };
  return createWebsiteCmsRouter({ service, authenticate: staffAuthentication, describeUsers });
}

module.exports = { createDashboardWebsiteCmsRouter };
