// Investor Details — team, lender IDs, mortgagee clauses, links, turn times
const express = require('express');
const router = express.Router();
const { requireAdmin } = require('../../middleware/userContext');
const { investorPrimaryAe, validate } = require('../../validation/schemas');
const Investor = require('../../models/Investor');

// PUT /api/investors/:id/primary-ae — primary AE contact (MySQL-only).
// Temporary: L2 moves the AE to the Suite and removes this route.
router.put('/:id/primary-ae', requireAdmin, validate(investorPrimaryAe), async (req, res, next) => {
  try {
    if (!/^\d+$/.test(req.params.id)) {
      return res.status(404).json({ error: 'Investor not found' });
    }
    const row = await Investor.updatePrimaryAe(Number(req.params.id), req.body);
    if (!row) return res.status(404).json({ error: 'Investor not found' });
    res.json(row);
  } catch (error) { next(error); }
});

// PUT /api/investors/:id/aes — additional Account Executives (beyond the primary)
router.put('/:id/aes', requireAdmin, async (req, res, next) => {
  try {
    const { aes } = req.body;
    if (!Array.isArray(aes)) {
      return res.status(400).json({ error: 'aes must be an array' });
    }
    if (!await Investor.exists(req.params.id)) {
      return res.status(404).json({ error: 'Investor not found' });
    }
    const rows = await Investor.saveAes(req.params.id, aes);
    res.json(rows);
  } catch (error) { next(error); }
});

// PUT /api/investors/:id/team
router.put('/:id/team', requireAdmin, async (req, res, next) => {
  try {
    const { team } = req.body;
    if (!Array.isArray(team)) {
      return res.status(400).json({ error: 'team must be an array' });
    }
    if (!await Investor.exists(req.params.id)) {
      return res.status(404).json({ error: 'Investor not found' });
    }
    const rows = await Investor.saveTeam(req.params.id, team);
    res.json(rows);
  } catch (error) { next(error); }
});

// PUT /api/investors/:id/lender-ids
router.put('/:id/lender-ids', requireAdmin, async (req, res, next) => {
  try {
    if (!await Investor.exists(req.params.id)) {
      return res.status(404).json({ error: 'Investor not found' });
    }
    const result = await Investor.saveLenderIds(req.params.id, req.body);
    res.json(result);
  } catch (error) { next(error); }
});

// PUT /api/investors/:id/mortgagee-clauses
router.put('/:id/mortgagee-clauses', requireAdmin, async (req, res, next) => {
  try {
    const { clauses } = req.body;
    if (!Array.isArray(clauses)) {
      return res.status(400).json({ error: 'clauses must be an array' });
    }
    if (!await Investor.exists(req.params.id)) {
      return res.status(404).json({ error: 'Investor not found' });
    }
    const rows = await Investor.saveMortgageeClauses(req.params.id, clauses);
    res.json(rows);
  } catch (error) { next(error); }
});

// PUT /api/investors/:id/links
router.put('/:id/links', requireAdmin, async (req, res, next) => {
  try {
    const { links } = req.body;
    if (!Array.isArray(links)) {
      return res.status(400).json({ error: 'links must be an array' });
    }
    if (!await Investor.exists(req.params.id)) {
      return res.status(404).json({ error: 'Investor not found' });
    }
    const rows = await Investor.saveLinks(req.params.id, links);
    res.json(rows);
  } catch (error) { next(error); }
});

// PUT /api/investors/:id/turn-times
router.put('/:id/turn-times', requireAdmin, async (req, res, next) => {
  try {
    const { turnTimes } = req.body;
    if (!Array.isArray(turnTimes)) {
      return res.status(400).json({ error: 'turnTimes must be an array' });
    }
    if (!await Investor.exists(req.params.id)) {
      return res.status(404).json({ error: 'Investor not found' });
    }
    const rows = await Investor.saveTurnTimes(req.params.id, turnTimes);
    res.json(rows);
  } catch (error) { next(error); }
});

module.exports = router;
