/**
 * routes/webhooks/monday.js
 *
 * Retired Monday.com webhook receiver. Every request gets 410 Gone.
 *
 * The receiver accepted any caller (no MONDAY_WEBHOOK_TOKEN was set) and could write
 * or delete pipeline rows. It was turned off on 2026-12-16 (platform consolidation A1):
 * all Monday boards were removed from the dashboard and the 12 Monday-side webhooks
 * were deleted. The pipeline pages will read the Suite instead (slice F1).
 *
 * The route stays mounted so that a caller gets a clear 410 instead of falling through
 * to the API-key webhook routes. Nothing here reads the body or touches the database.
 */
const router = require('express').Router();

router.all('*', (req, res) => {
  res.status(410).json({ error: 'The Monday webhook receiver is retired.' });
});

module.exports = router;
