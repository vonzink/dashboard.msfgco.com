class CmsError extends Error {
  /** `details` is optional, public-safe text for the staff member (for example officer names). */
  constructor(status, code, details) { super(code); this.status = status; this.code = code; if (details !== undefined) this.details = details; }
}
const fail = (status, code, details) => { throw new CmsError(status, code, details); };
module.exports = { CmsError, fail };
