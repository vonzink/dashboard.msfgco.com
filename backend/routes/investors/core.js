// Investor Core — list and detail (read only).
// Core lender fields come from the Suite (services/suiteLenders.js); child rows
// (AEs, team, lender ids, clauses, links, documents, logo, AE photo) come from
// MySQL, joined by the Suite lender's legacyDashboardId = investors.id.
// Core writes (create, edit, active switch, delete) live in the Suite.
const express = require('express');
const router = express.Router();
const { hasRole } = require('../../middleware/userContext');
const { BUCKETS, resolveUrl } = require('../../services/s3');
const { getLenders, toInvestorShape, SuiteLendersError } = require('../../services/suiteLenders');
const Investor = require('../../models/Investor');

/** MySQL-side fields a lender has no row for (Suite-only lender). */
const EMPTY_LIST_EXTRAS = Object.freeze({
  account_executive_name: null,
  account_executive_email: null,
  account_executive_mobile: null,
  logo_url: null,
});

function suiteUnavailable(res, err) {
  return res.status(502).json({
    error: 'Lender data is temporarily unavailable. Please try again in a minute.',
    code: 'SUITE_LENDERS_UNAVAILABLE',
    detail: err.message,
  });
}

function byName(a, b) {
  return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
}

// GET /api/investors — lightweight list
router.get('/', async (req, res, next) => {
  try {
    const showAll = (req.query.all === 'true' && hasRole(req, 'admin', 'manager'))
                 || req.query.directory === 'true';

    const lenders = await getLenders();
    const visible = lenders.filter(l => showAll || l.active);

    const ids = visible.map(l => l.legacyDashboardId).filter(id => id != null);
    const extras = await Investor.findListExtras(ids);

    const investors = visible.map((lender) => {
      const legacyId = lender.legacyDashboardId ?? null;
      const mysql = (legacyId != null && extras.get(legacyId)) || EMPTY_LIST_EXTRAS;
      return {
        id: legacyId,
        account_executive_name: mysql.account_executive_name,
        account_executive_email: mysql.account_executive_email,
        account_executive_mobile: mysql.account_executive_mobile,
        logo_url: mysql.logo_url,
        ...toInvestorShape(lender),
      };
    }).sort(byName);

    await Promise.all(investors.map(async (inv) => {
      inv.logo_url = await resolveUrl(BUCKETS.media, inv.logo_url);
    }));

    res.json(investors);
  } catch (error) {
    if (error instanceof SuiteLendersError) return suiteUnavailable(res, error);
    next(error);
  }
});

// GET /api/investors/:key — full detail
router.get('/:key', async (req, res, next) => {
  try {
    const lenders = await getLenders();
    const lender = lenders.find(l => l.lenderKey === req.params.key);
    if (!lender) {
      return res.status(404).json({ error: 'Investor not found' });
    }

    const legacyId = lender.legacyDashboardId ?? null;
    const row = legacyId != null ? await Investor.findDetailById(legacyId) : null;

    const investor = {
      // Suite-only lender: no MySQL row, so no id and empty child data.
      id: null,
      ...EMPTY_LIST_EXTRAS,
      account_executive_address: null,
      account_executive_photo_url: null,
      team: [],
      lenderIds: {},
      mortgageeClauses: [],
      links: [],
      turnTimes: [],
      documents: [],
      aes: [],
      ...(row || {}),
      ...toInvestorShape(lender),
    };

    await Promise.all(investor.documents.map(async (doc) => {
      doc.download_url = await resolveUrl(BUCKETS.media, doc.file_key);
    }));

    investor.logo_url = await resolveUrl(BUCKETS.media, investor.logo_url);
    investor.account_executive_photo_url = await resolveUrl(BUCKETS.media, investor.account_executive_photo_url);

    await Promise.all(investor.team.map(async (m) => {
      if (m.photo_url) {
        m.photo_key = m.photo_url;
        m.photo_url = await resolveUrl(BUCKETS.media, m.photo_url);
      }
    }));

    if (Array.isArray(investor.aes)) {
      await Promise.all(investor.aes.map(async (a) => {
        if (a.photo_url) {
          a.photo_key = a.photo_url;
          a.photo_url = await resolveUrl(BUCKETS.media, a.photo_url);
        }
      }));
    }

    res.json(investor);
  } catch (error) {
    if (error instanceof SuiteLendersError) return suiteUnavailable(res, error);
    next(error);
  }
});

module.exports = router;
