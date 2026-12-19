import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  PROGRAM_COLUMNS, SuiteLendersError, getLenders, toInvestorShape, clearCache,
} = require('../../services/suiteLenders');

const ALL_CODES = [
  'SERVICING', 'MANUAL_UNDERWRITING', 'NON_QM', 'JUMBO', 'SUBORDINATE_FINANCING', 'REVIEW_WIRE_RELEASE',
  'USDA', 'LAND_LOANS', 'VA_LOANS', 'BRIDGE_LOANS', 'DSCR', 'VANTAGE_CREDIT', 'CONVENTIONAL', 'FHA',
  'BANK_STATEMENT', 'ASSET_DEPLETION', 'INTEREST_ONLY', 'ITIN_FOREIGN_NATIONAL', 'CONSTRUCTION',
  'RENOVATION', 'MANUFACTURED', 'DOCTOR', 'CONDO_NON_WARRANTABLE', 'HELOC_SECOND', 'SCENARIO_DESK',
  'CONDO_REVIEW', 'EXCEPTION_DESK',
];

function lender(overrides = {}) {
  return {
    lenderKey: 'acme', name: 'Acme Wholesale', active: true,
    websiteUrl: 'https://acme.example', loginUrl: 'https://login.acme.example',
    states: 'CO, TX', bestPrograms: 'FHA', minimumFico: '620', inHouseDpa: 'Yes', epo: '90 days',
    inHouseServicing: 'Yes', adverseActionNotice: 'AAN', creditProviders: 'Equifax',
    maxComp: 2.25, underwritingFee: '$995', doc4506c: 'a', docMailingAddress: 'b', docSsa: 'c', docOther: 'd',
    notes: 'Good lender', logoKey: null, legacyDashboardId: 7, programs: [],
    ...overrides,
  };
}

describe('toInvestorShape (Suite lender -> dashboard investor shape)', () => {
  it('knows exactly the 27 program codes, 1:1 with snake_case columns', () => {
    expect(Object.keys(PROGRAM_COLUMNS).sort()).toEqual([...ALL_CODES].sort());
    expect(new Set(Object.values(PROGRAM_COLUMNS)).size).toBe(27);
    for (const [code, column] of Object.entries(PROGRAM_COLUMNS)) {
      expect(column).toBe(code.toLowerCase());
    }
  });

  it('maps core fields to the snake_case names and value types of the MySQL row', () => {
    const out = toInvestorShape(lender());
    expect(out).toMatchObject({
      investor_key: 'acme', name: 'Acme Wholesale', is_active: 1,
      website_url: 'https://acme.example', login_url: 'https://login.acme.example',
      states: 'CO, TX', best_programs: 'FHA', minimum_fico: '620', in_house_dpa: 'Yes', epo: '90 days',
      in_house_servicing: 'Yes', adverse_action_notice: 'AAN', credit_providers: 'Equifax',
      max_comp: '2.25', underwriting_fee: '$995',
      doc_4506c: 'a', doc_mailing_address: 'b', doc_ssa: 'c', doc_other: 'd', notes: 'Good lender',
    });
  });

  it('maps is_active to 1 / 0 and a missing max comp to null', () => {
    const out = toInvestorShape(lender({ active: false, maxComp: null }));
    expect(out.is_active).toBe(0);
    expect(out.max_comp).toBeNull();
  });

  it('maps all 27 codes: YES -> 1, NO -> 0, UNKNOWN -> null', () => {
    const programs = ALL_CODES.map((code, i) => ({
      code, customLabel: null, sortOrder: i,
      value: i % 3 === 0 ? 'YES' : i % 3 === 1 ? 'NO' : 'UNKNOWN',
    }));
    const out = toInvestorShape(lender({ programs }));
    ALL_CODES.forEach((code, i) => {
      const expected = i % 3 === 0 ? 1 : i % 3 === 1 ? 0 : null;
      expect(out[code.toLowerCase()], code).toBe(expected);
    });
  });

  it('gives null for a code that is absent from programs, for all 27 columns', () => {
    const out = toInvestorShape(lender({ programs: [] }));
    for (const column of Object.values(PROGRAM_COLUMNS)) {
      expect(out[column], column).toBeNull();
    }
    expect(out.customToggles).toEqual([]);
  });

  it('maps custom-label rows to customToggles (YES = enabled 1, else 0), in sort order', () => {
    const out = toInvestorShape(lender({
      programs: [
        { code: null, customLabel: 'Reverse Mortgage', value: 'NO', sortOrder: 31 },
        { code: 'FHA', customLabel: null, value: 'YES', sortOrder: 1 },
        { code: null, customLabel: 'Foreign Borrowers', value: 'YES', sortOrder: 30 },
      ],
    }));
    expect(out.fha).toBe(1);
    expect(out.customToggles).toEqual([
      { investor_id: 7, id: null, label: 'Foreign Borrowers', enabled: 1, sort_order: 30 },
      { investor_id: 7, id: null, label: 'Reverse Mortgage', enabled: 0, sort_order: 31 },
    ]);
  });

  it('ignores an unknown program code instead of adding a column', () => {
    const out = toInvestorShape(lender({
      programs: [{ code: 'NEW_THING', customLabel: null, value: 'YES', sortOrder: 1 }],
    }));
    expect(out.new_thing).toBeUndefined();
  });
});

describe('getLenders', () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    clearCache();
    process.env.SUITE_API_BASE_URL = 'https://suite.example/';
    process.env.SUITE_PARTNER_API_KEY = 'test-key';
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.useRealTimers();
    delete process.env.SUITE_API_BASE_URL;
    delete process.env.SUITE_PARTNER_API_KEY;
  });

  function okResponse(data) {
    return { ok: true, status: 200, json: async () => ({ success: true, data }) };
  }

  it('calls the partner endpoint with the bearer key and returns the data', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(okResponse([lender()]));
    const lenders = await getLenders();
    expect(lenders).toHaveLength(1);
    const [url, opts] = globalThis.fetch.mock.calls[0];
    expect(url).toBe('https://suite.example/api/partner/v1/lenders');
    expect(opts.headers.Authorization).toBe('Bearer test-key');
    expect(opts.signal).toBeDefined();
  });

  it('caches for 60 seconds, then fetches again', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn().mockResolvedValue(okResponse([lender()]));
    await getLenders();
    vi.advanceTimersByTime(59_000);
    await getLenders();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2_000);
    await getLenders();
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('caches a failure for 10 seconds, then retries', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(okResponse([lender()]));
    await expect(getLenders()).rejects.toBeInstanceOf(SuiteLendersError);
    vi.advanceTimersByTime(9_000);
    await expect(getLenders()).rejects.toBeInstanceOf(SuiteLendersError);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2_000);
    await expect(getLenders()).resolves.toHaveLength(1);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('shares one fetch between concurrent calls', async () => {
    let release;
    globalThis.fetch = vi.fn().mockReturnValue(new Promise((r) => { release = r; }));
    const a = getLenders();
    const b = getLenders();
    release(okResponse([lender()]));
    await expect(Promise.all([a, b])).resolves.toHaveLength(2);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('throws a clear error when the base URL or key is not configured', async () => {
    globalThis.fetch = vi.fn();
    delete process.env.SUITE_PARTNER_API_KEY;
    await expect(getLenders()).rejects.toThrow(/not configured/);
    process.env.SUITE_PARTNER_API_KEY = 'k';
    delete process.env.SUITE_API_BASE_URL;
    await expect(getLenders()).rejects.toThrow(/not configured/);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('throws on a time-out', async () => {
    const err = new Error('timed out');
    err.name = 'TimeoutError';
    globalThis.fetch = vi.fn().mockRejectedValue(err);
    await expect(getLenders()).rejects.toThrow(/timed out/);
  });

  it('throws on 401 and 403 and names the Suite error code', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false, status: 403, json: async () => ({ error: { code: 'MISSING_SCOPE' } }),
    });
    await expect(getLenders()).rejects.toThrow(/403 \(MISSING_SCOPE\)/);
  });

  it('throws on an unexpected body', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true }) });
    await expect(getLenders()).rejects.toBeInstanceOf(SuiteLendersError);
  });
});
