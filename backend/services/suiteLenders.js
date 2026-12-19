/**
 * services/suiteLenders.js
 *
 * Reads the lender record from the Suite (the writer of core lender fields)
 * through the partner API: GET {SUITE_API_BASE_URL}/api/partner/v1/lenders
 * with a `lenders:read` key. The browser never calls the Suite; this server does.
 *
 * - 60 s in-memory cache, 5 s time-out.
 * - No fallback to the MySQL core columns: on any failure the caller gets a
 *   SuiteLendersError (status 502).
 * - toInvestorShape() maps a Suite lender back to the response shape the
 *   dashboard readers already use (snake_case, TINYINT 1/0/null toggles).
 */
const logger = require('../lib/logger');

// Warn once at load when the Suite client is not configured (never log values).
{
  const { baseUrl, apiKey } = (() => ({
    baseUrl: (process.env.SUITE_API_BASE_URL || '').trim(),
    apiKey: (process.env.SUITE_PARTNER_API_KEY || '').trim(),
  }))();
  if (!baseUrl || !apiKey) {
    logger.warn({ baseUrlSet: !!baseUrl, apiKeySet: !!apiKey },
      'SUITE_API_BASE_URL / SUITE_PARTNER_API_KEY not set: GET /api/investors will answer 502');
  }
}

const CACHE_TTL_MS = 60 * 1000;
const FAILURE_TTL_MS = 10 * 1000;
const TIMEOUT_MS = 5000;

/** Suite program code -> dashboard `investors` toggle column. */
const PROGRAM_COLUMNS = Object.freeze({
  SERVICING: 'servicing',
  MANUAL_UNDERWRITING: 'manual_underwriting',
  NON_QM: 'non_qm',
  JUMBO: 'jumbo',
  SUBORDINATE_FINANCING: 'subordinate_financing',
  REVIEW_WIRE_RELEASE: 'review_wire_release',
  USDA: 'usda',
  LAND_LOANS: 'land_loans',
  VA_LOANS: 'va_loans',
  BRIDGE_LOANS: 'bridge_loans',
  DSCR: 'dscr',
  VANTAGE_CREDIT: 'vantage_credit',
  CONVENTIONAL: 'conventional',
  FHA: 'fha',
  BANK_STATEMENT: 'bank_statement',
  ASSET_DEPLETION: 'asset_depletion',
  INTEREST_ONLY: 'interest_only',
  ITIN_FOREIGN_NATIONAL: 'itin_foreign_national',
  CONSTRUCTION: 'construction',
  RENOVATION: 'renovation',
  MANUFACTURED: 'manufactured',
  DOCTOR: 'doctor',
  CONDO_NON_WARRANTABLE: 'condo_non_warrantable',
  HELOC_SECOND: 'heloc_second',
  SCENARIO_DESK: 'scenario_desk',
  CONDO_REVIEW: 'condo_review',
  EXCEPTION_DESK: 'exception_desk',
});

class SuiteLendersError extends Error {
  constructor(message, { cause } = {}) {
    super(message);
    this.name = 'SuiteLendersError';
    this.status = 502;
    if (cause) this.cause = cause;
  }
}

let cache = null;     // { at: number, lenders: object[] }
let failure = null;   // { at: number, error: SuiteLendersError }
let inflight = null;  // Promise shared by concurrent cache misses

function clearCache() {
  cache = null;
  failure = null;
  inflight = null;
}

function config() {
  const baseUrl = (process.env.SUITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.SUITE_PARTNER_API_KEY || '').trim();
  return { baseUrl, apiKey };
}

async function fetchLenders() {
  const { baseUrl, apiKey } = config();
  if (!baseUrl || !apiKey) {
    throw new SuiteLendersError('Suite lender service is not configured (SUITE_API_BASE_URL / SUITE_PARTNER_API_KEY)');
  }

  let res;
  try {
    res = await fetch(`${baseUrl}/api/partner/v1/lenders`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new SuiteLendersError(
      timedOut ? 'Suite lender service timed out' : 'Suite lender service is unreachable',
      { cause: err }
    );
  }

  if (!res.ok) {
    let code = '';
    try { code = (await res.json())?.error?.code || ''; } catch { /* body not JSON */ }
    throw new SuiteLendersError(
      `Suite lender service answered ${res.status}${code ? ` (${code})` : ''}`
    );
  }

  let body;
  try {
    body = await res.json();
  } catch (err) {
    throw new SuiteLendersError('Suite lender service sent an invalid response', { cause: err });
  }
  if (!body || body.success !== true || !Array.isArray(body.data)) {
    throw new SuiteLendersError('Suite lender service sent an unexpected response');
  }
  return body.data;
}

/**
 * All lenders of the MSFG org (active and inactive), cached 60 s.
 * Concurrent cache misses share one fetch. A failure is remembered for 10 s so
 * a Suite outage does not make every request wait for the 5 s time-out.
 */
async function getLenders() {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.lenders;
  if (failure && now - failure.at < FAILURE_TTL_MS) throw failure.error;
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const lenders = await fetchLenders();
      cache = { at: Date.now(), lenders };
      failure = null;
      return lenders;
    } catch (err) {
      logger.error({ err: err.message }, 'Suite lenders read failed');
      failure = { at: Date.now(), error: err };
      throw err;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/**
 * Map one Suite lender to the dashboard investor shape (core fields,
 * the 27 toggle columns and customToggles). Child rows are not touched here.
 *
 * Toggle value format (as the MySQL TINYINT(1) columns return it):
 *   YES -> 1, NO -> 0, UNKNOWN or program absent -> null.
 * is_active: 1 / 0. max_comp: string of the number the Suite sends (the MySQL
 * column is DECIMAL(10,2), so the old value looked like "2750.00"; the Suite gives
 * "2750"; readers use Number()), null when unset.
 * customToggles: [{ investor_id, id, label, enabled (1/0), sort_order }]
 * (YES = enabled; `id` is null because the Suite rows are not dashboard rows).
 */
function toInvestorShape(lender) {
  const out = {
    investor_key: lender.lenderKey,
    name: lender.name,
    is_active: lender.active ? 1 : 0,
    website_url: lender.websiteUrl ?? null,
    login_url: lender.loginUrl ?? null,
    states: lender.states ?? null,
    best_programs: lender.bestPrograms ?? null,
    minimum_fico: lender.minimumFico ?? null,
    in_house_dpa: lender.inHouseDpa ?? null,
    epo: lender.epo ?? null,
    in_house_servicing: lender.inHouseServicing ?? null,
    adverse_action_notice: lender.adverseActionNotice ?? null,
    credit_providers: lender.creditProviders ?? null,
    max_comp: lender.maxComp == null ? null : String(lender.maxComp),
    underwriting_fee: lender.underwritingFee ?? null,
    doc_4506c: lender.doc4506c ?? null,
    doc_mailing_address: lender.docMailingAddress ?? null,
    doc_ssa: lender.docSsa ?? null,
    doc_other: lender.docOther ?? null,
    notes: lender.notes ?? null,
  };

  for (const column of Object.values(PROGRAM_COLUMNS)) out[column] = null;

  const customToggles = [];
  const legacyId = lender.legacyDashboardId ?? null;
  const programs = Array.isArray(lender.programs) ? [...lender.programs] : [];
  programs.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  for (const p of programs) {
    if (p.code) {
      const column = PROGRAM_COLUMNS[p.code];
      if (column) out[column] = p.value === 'YES' ? 1 : p.value === 'NO' ? 0 : null;
    } else if (p.customLabel) {
      customToggles.push({
        investor_id: legacyId,
        id: null,
        label: p.customLabel,
        enabled: p.value === 'YES' ? 1 : 0,
        sort_order: p.sortOrder ?? 0,
      });
    }
  }
  out.customToggles = customToggles;
  return out;
}

module.exports = {
  PROGRAM_COLUMNS,
  SuiteLendersError,
  getLenders,
  toInvestorShape,
  clearCache,
};
