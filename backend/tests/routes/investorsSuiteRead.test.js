import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
import http from 'http';
import express from 'express';

const require = createRequire(import.meta.url);
const dbPath = require.resolve('../../db/connection');
const s3Path = require.resolve('../../services/s3');
const loggerPath = require.resolve('../../lib/logger');
const touched = [
  '../../routes/investors', '../../routes/investors/core', '../../routes/investors/details',
  '../../models/Investor', '../../services/suiteLenders',
].map((p) => require.resolve(p));
const originals = new Map([dbPath, s3Path, loggerPath].map((p) => [p, require.cache[p]]));

const db = { query: vi.fn() };
const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };

function stub(path, exports) {
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

function suiteLender(overrides = {}) {
  return {
    lenderKey: 'acme', name: 'Acme', active: true, websiteUrl: null, loginUrl: null, states: 'CO',
    bestPrograms: 'FHA', minimumFico: '620', inHouseDpa: null, epo: null, inHouseServicing: null,
    adverseActionNotice: null, creditProviders: null, maxComp: 2, underwritingFee: null,
    doc4506c: null, docMailingAddress: null, docSsa: null, docOther: null, notes: 'Suite note',
    logoKey: null, legacyDashboardId: 7,
    programs: [
      { code: 'FHA', customLabel: null, value: 'YES', sortOrder: 1 },
      { code: 'JUMBO', customLabel: null, value: 'NO', sortOrder: 2 },
      { code: null, customLabel: 'Foreign Borrowers', value: 'YES', sortOrder: 30 },
    ],
    ...overrides,
  };
}

const LENDERS = [
  suiteLender(),
  suiteLender({ lenderKey: 'zeta', name: 'zeta bank', legacyDashboardId: 9, programs: [] }),
  suiteLender({ lenderKey: 'old', name: 'Old Lender', active: false, legacyDashboardId: 3, programs: [] }),
  suiteLender({ lenderKey: 'suite-only', name: 'Beta Suite Only', legacyDashboardId: null, programs: [] }),
];

// MySQL rows by investors.id
const MYSQL_ROWS = {
  7: { id: 7, investor_key: 'acme', name: 'STALE NAME', account_executive_name: 'Ann AE', account_executive_email: 'ann@x.test', account_executive_mobile: '555', logo_url: 'logos/acme.png', is_active: 0, fha: 0 },
  9: { id: 9, account_executive_name: null, account_executive_email: null, account_executive_mobile: null, logo_url: null },
  3: { id: 3, account_executive_name: 'Old AE', account_executive_email: null, account_executive_mobile: null, logo_url: null },
};

function mockDb() {
  db.query.mockImplementation(async (sql, params) => {
    if (/FROM investors\s+WHERE id IN/.test(sql)) {
      return [params[0].map((id) => MYSQL_ROWS[id]).filter(Boolean)];
    }
    if (/SELECT \* FROM investors WHERE id = \?/.test(sql)) {
      const row = MYSQL_ROWS[params[0]];
      return [row ? [{ ...row, account_executive_photo_url: 'photos/ann.png', account_executive_address: 'addr' }] : []];
    }
    if (/FROM investor_team/.test(sql)) return [[{ id: 1, name: 'Tim', photo_url: 'photos/tim.png' }]];
    if (/FROM investor_lender_ids/.test(sql)) return [[{ fha_id: '123' }]];
    if (/FROM investor_documents/.test(sql)) return [[{ id: 5, file_key: 'docs/a.pdf' }]];
    if (/FROM investor_aes/.test(sql)) return [[{ id: 2, name: 'Bob', photo_url: 'photos/bob.png' }]];
    if (/FROM investor_(mortgagee_clauses|links|turn_times)/.test(sql)) return [[]];
    throw new Error('unexpected SQL: ' + sql);
  });
}

describe('investors routes: core fields from the Suite, child rows from MySQL', () => {
  const realFetch = globalThis.fetch;
  let app;
  let role;

  beforeEach(() => {
    db.query.mockReset();
    mockDb();
    role = 'employee';
    stub(dbPath, db);
    stub(s3Path, {
      BUCKETS: { media: 'media' },
      resolveUrl: async (_b, v) => (v ? `signed:${v}` : null),
    });
    logger.error.mockReset();
    stub(loggerPath, logger);
    touched.forEach((p) => delete require.cache[p]);

    process.env.SUITE_API_BASE_URL = 'https://suite.example';
    process.env.SUITE_PARTNER_API_KEY = 'test-key';
    setSuite(LENDERS);

    const routes = require('../../routes/investors');
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { db: { id: 10, role }, groups: [role] };
      next();
    });
    app.use('/api/investors', routes);
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.SUITE_API_BASE_URL;
    delete process.env.SUITE_PARTNER_API_KEY;
    touched.forEach((p) => delete require.cache[p]);
    originals.forEach((entry, p) => {
      if (entry) require.cache[p] = entry; else delete require.cache[p];
    });
  });

  function setSuite(data) {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, data }) });
  }

  describe('GET /api/investors', () => {
    it('lists only active lenders by default, sorted by name, with the Suite values', async () => {
      const res = await request(app, 'GET', '/api/investors');
      expect(res.status).toBe(200);
      expect(res.json.map((i) => i.investor_key)).toEqual(['acme', 'suite-only', 'zeta']);
      const acme = res.json[0];
      expect(acme).toMatchObject({
        id: 7, name: 'Acme', is_active: 1, notes: 'Suite note', max_comp: '2', fha: 1, jumbo: 0, conventional: null,
      });
      expect(acme.customToggles).toEqual([
        { investor_id: 7, id: null, label: 'Foreign Borrowers', enabled: 1, sort_order: 30 },
      ]);
    });

    it('joins MySQL by legacyDashboardId for the AE contact and the logo; core fields come from the Suite, not MySQL', async () => {
      const res = await request(app, 'GET', '/api/investors');
      const acme = res.json.find((i) => i.investor_key === 'acme');
      expect(acme).toMatchObject({
        account_executive_name: 'Ann AE', account_executive_email: 'ann@x.test',
        account_executive_mobile: '555', logo_url: 'signed:logos/acme.png',
      });
      expect(acme.name).toBe('Acme'); // not the stale MySQL name
      expect(acme.is_active).toBe(1); // not the stale MySQL value
      expect(acme.fha).toBe(1);       // not the stale MySQL value
      const [sql, params] = db.query.mock.calls[0];
      expect(sql).toMatch(/FROM investors\s+WHERE id IN/);
      expect(params[0].sort()).toEqual([7, 9]); // legacy ids of the visible lenders only
    });

    it('shows a Suite-only lender (no MySQL row) with empty child data', async () => {
      const res = await request(app, 'GET', '/api/investors');
      const only = res.json.find((i) => i.investor_key === 'suite-only');
      expect(only).toMatchObject({
        id: null, name: 'Beta Suite Only', account_executive_name: null,
        account_executive_email: null, account_executive_mobile: null, logo_url: null,
      });
    });

    it('includes inactive lenders for ?all=true only for admin or manager', async () => {
      role = 'employee';
      let res = await request(app, 'GET', '/api/investors?all=true');
      expect(res.json.map((i) => i.investor_key)).not.toContain('old');

      role = 'admin';
      res = await request(app, 'GET', '/api/investors?all=true');
      expect(res.json.map((i) => i.investor_key)).toContain('old');
      expect(res.json.find((i) => i.investor_key === 'old').is_active).toBe(0);

      role = 'manager';
      res = await request(app, 'GET', '/api/investors?all=true');
      expect(res.json).toHaveLength(4);
    });

    it('includes inactive lenders for ?directory=true for anyone', async () => {
      role = 'employee';
      const res = await request(app, 'GET', '/api/investors?directory=true');
      expect(res.json).toHaveLength(4);
    });

    it('answers 502 with a JSON error when the Suite call fails, with no MySQL fallback', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));
      const res = await request(app, 'GET', '/api/investors');
      expect(res.status).toBe(502);
      expect(res.json).toMatchObject({ code: 'SUITE_LENDERS_UNAVAILABLE' });
      expect(res.json.error).toMatch(/temporarily unavailable/);
      expect(db.query).not.toHaveBeenCalled();
    });

    it('answers 502 on a Suite time-out', async () => {
      const err = new Error('t');
      err.name = 'TimeoutError';
      globalThis.fetch = vi.fn().mockRejectedValue(err);
      const res = await request(app, 'GET', '/api/investors');
      expect(res.status).toBe(502);
      expect(res.json.detail).toBeUndefined();
      expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err: expect.stringMatching(/timed out/) }), expect.any(String));
    });

    it('answers 502 on a Suite 403 (key without scope)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({ error: { code: 'MISSING_SCOPE' } }) });
      const res = await request(app, 'GET', '/api/investors');
      expect(res.status).toBe(502);
      expect(res.json.detail).toBeUndefined();
      expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err: expect.stringMatching(/MISSING_SCOPE/) }), expect.any(String));
    });

    it('answers 502 when the Suite is not configured', async () => {
      delete process.env.SUITE_PARTNER_API_KEY;
      globalThis.fetch = vi.fn();
      const res = await request(app, 'GET', '/api/investors');
      expect(res.status).toBe(502);
      expect(res.json.detail).toBeUndefined();
      expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err: expect.stringMatching(/not configured/) }), expect.any(String));
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('serves the second request from the 60 s cache', async () => {
      await request(app, 'GET', '/api/investors');
      await request(app, 'GET', '/api/investors');
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('GET /api/investors/:key', () => {
    it('returns Suite core fields over the MySQL row, plus all child rows with resolved URLs', async () => {
      const res = await request(app, 'GET', '/api/investors/acme');
      expect(res.status).toBe(200);
      const inv = res.json;
      expect(inv).toMatchObject({
        id: 7, investor_key: 'acme', name: 'Acme', is_active: 1, notes: 'Suite note', fha: 1, jumbo: 0,
        logo_url: 'signed:logos/acme.png', account_executive_photo_url: 'signed:photos/ann.png',
        account_executive_name: 'Ann AE', lenderIds: { fha_id: '123' }, mortgageeClauses: [], links: [], turnTimes: [],
      });
      expect(inv.customToggles).toEqual([
        { investor_id: 7, id: null, label: 'Foreign Borrowers', enabled: 1, sort_order: 30 },
      ]);
      expect(inv.team).toEqual([{ id: 1, name: 'Tim', photo_url: 'signed:photos/tim.png', photo_key: 'photos/tim.png' }]);
      expect(inv.aes).toEqual([{ id: 2, name: 'Bob', photo_url: 'signed:photos/bob.png', photo_key: 'photos/bob.png' }]);
      expect(inv.documents).toEqual([{ id: 5, file_key: 'docs/a.pdf', download_url: 'signed:docs/a.pdf' }]);
    });

    it('returns a Suite-only lender with id null and empty child data, without a MySQL query', async () => {
      const res = await request(app, 'GET', '/api/investors/suite-only');
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({
        id: null, name: 'Beta Suite Only', team: [], aes: [], documents: [], links: [],
        mortgageeClauses: [], turnTimes: [], lenderIds: {}, logo_url: null, account_executive_photo_url: null,
      });
      expect(db.query).not.toHaveBeenCalled();
    });

    it('returns 404 for a key the Suite does not know', async () => {
      const res = await request(app, 'GET', '/api/investors/nope');
      expect(res.status).toBe(404);
    });

    it('answers 502 when the Suite call fails', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('down'));
      const res = await request(app, 'GET', '/api/investors/acme');
      expect(res.status).toBe(502);
      expect(res.json.code).toBe('SUITE_LENDERS_UNAVAILABLE');
    });
  });

  describe('removed routes (core writes live in the Suite)', () => {
    const removed = [
      ['POST', '/api/investors'],
      ['PUT', '/api/investors/acme'],
      ['PUT', '/api/investors/7'],
      ['PATCH', '/api/investors/7/toggle-active'],
      ['DELETE', '/api/investors/acme'],
      ['GET', '/api/investors/7/custom-toggles'],
      ['POST', '/api/investors/7/custom-toggles'],
      ['PUT', '/api/investors/7/custom-toggles/1'],
      ['DELETE', '/api/investors/7/custom-toggles/1'],
    ];

    it.each(removed)('%s %s answers 404 for an admin', async (method, path) => {
      role = 'admin';
      const res = await request(app, method, path, { name: 'x', label: 'x' });
      expect(res.status).toBe(404);
      expect(db.query).not.toHaveBeenCalled();
    });

    describe('PUT /:id/primary-ae (temporary until L2)', () => {
      function aeDb({ affected = 1 } = {}) {
        db.query.mockImplementation(async (sql) => {
          if (/^UPDATE investors SET/.test(sql)) return [{ affectedRows: affected }];
          if (/SELECT id, account_executive_name/.test(sql)) {
            return [[{ id: 7, account_executive_name: 'New AE', account_executive_email: 'n@x.test', account_executive_mobile: null, account_executive_address: null }]];
          }
          throw new Error('unexpected SQL: ' + sql);
        });
      }

      it('admin: 200 and the row is updated with only the AE columns', async () => {
        role = 'admin';
        aeDb();
        const res = await request(app, 'PUT', '/api/investors/7/primary-ae', {
          account_executive_name: 'New AE', account_executive_email: 'n@x.test',
        });
        expect(res.status).toBe(200);
        expect(res.json).toMatchObject({ id: 7, account_executive_name: 'New AE' });
        const [sql, params] = db.query.mock.calls[0];
        expect(sql).toMatch(/^UPDATE investors SET account_executive_name = \?, account_executive_email = \?, updated_at = NOW\(\) WHERE id = \?/);
        expect(params).toEqual(['New AE', 'n@x.test', 7]);
      });

      it('non-admin (manager, employee): 403', async () => {
        for (const r of ['manager', 'employee']) {
          role = r;
          aeDb();
          const res = await request(app, 'PUT', '/api/investors/7/primary-ae', { account_executive_name: 'x' });
          expect(res.status).toBe(403);
        }
        expect(db.query).not.toHaveBeenCalled();
      });

      it('400 for an unknown field, a core field (name, is_active), an empty body and a bad email', async () => {
        role = 'admin';
        aeDb();
        for (const body of [
          { account_executive_name: 'x', bogus: 1 },
          { name: 'Hacked' },
          { account_executive_name: 'x', is_active: 0 },
          {},
          { account_executive_email: 'not-an-email' },
        ]) {
          const res = await request(app, 'PUT', '/api/investors/7/primary-ae', body);
          expect(res.status, JSON.stringify(body)).toBe(400);
        }
        expect(db.query).not.toHaveBeenCalled();
      });

      it('404 for an unknown id', async () => {
        role = 'admin';
        aeDb({ affected: 0 });
        let res = await request(app, 'PUT', '/api/investors/999/primary-ae', { account_executive_name: 'x' });
        expect(res.status).toBe(404);
        res = await request(app, 'PUT', '/api/investors/abc/primary-ae', { account_executive_name: 'x' });
        expect(res.status).toBe(404);
      });

      it('accepts null to clear a field', async () => {
        role = 'admin';
        aeDb();
        const res = await request(app, 'PUT', '/api/investors/7/primary-ae', { account_executive_mobile: null });
        expect(res.status).toBe(200);
      });
    });

    it('notes routes: a non-numeric id (a Suite lender key) answers 404 and touches no row', async () => {
      role = 'admin';
      let res = await request(app, 'GET', '/api/investors/acme/notes');
      expect(res.status).toBe(404);
      res = await request(app, 'POST', '/api/investors/acme/notes', { content: 'hi' });
      expect(res.status).toBe(404);
      expect(db.query).not.toHaveBeenCalled();
    });

    it('keeps the child editors: PUT /:id/team still works against MySQL', async () => {
      role = 'admin';
      db.query.mockImplementation(async (sql) => {
        if (/SELECT id FROM investors WHERE id/.test(sql)) return [[{ id: 7 }]];
        if (/SELECT \* FROM investor_team/.test(sql)) return [[]];
        return [{}];
      });
      const res = await request(app, 'PUT', '/api/investors/7/team', { team: [] });
      expect(res.status).toBe(200);
    });
  });
});

function request(app, method, path, body) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      const payload = body === undefined ? null : JSON.stringify(body);
      const req = http.request({
        host: '127.0.0.1', port: server.address().port, path, method,
        headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
      }, (res) => {
        let text = '';
        res.on('data', (c) => { text += c; });
        res.on('end', () => {
          server.close();
          let json;
          try { json = JSON.parse(text); } catch { json = undefined; }
          resolve({ status: res.statusCode, text, json });
        });
      });
      req.on('error', (e) => { server.close(); reject(e); });
      if (payload) req.write(payload);
      req.end();
    });
  });
}
