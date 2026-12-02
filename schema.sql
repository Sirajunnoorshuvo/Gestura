PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS phrases (
  id TEXT PRIMARY KEY,
  english_text TEXT NOT NULL,
  sign_language TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending_review', 'awaiting_second_review', 'approved', 'revision_needed', 'rejected', 'withdrawn')),
  created_at TEXT NOT NULL,
  approved_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  phrase_id TEXT NOT NULL,
  qc_json TEXT NOT NULL,
  template_json TEXT NOT NULL,
  contributor_codes_json TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending_review', 'awaiting_second_review', 'approved', 'revision_needed', 'rejected')),
  submitted_at TEXT NOT NULL,
  FOREIGN KEY (phrase_id) REFERENCES phrases(id)
);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  reviewer_id TEXT NOT NULL,
  reviewer_role TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK(verdict IN ('approve', 'reject', 'revision_needed')),
  rationale TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(proposal_id, reviewer_id),
  FOREIGN KEY (proposal_id) REFERENCES proposals(id)
);

CREATE TABLE IF NOT EXISTS approved_templates (
  phrase_id TEXT PRIMARY KEY,
  template_json TEXT NOT NULL,
  published_at TEXT NOT NULL,
  FOREIGN KEY (phrase_id) REFERENCES phrases(id)
);

CREATE INDEX IF NOT EXISTS idx_phrases_status ON phrases(status);
CREATE INDEX IF NOT EXISTS idx_proposals_phrase ON proposals(phrase_id);
CREATE INDEX IF NOT EXISTS idx_reviews_proposal ON reviews(proposal_id);
