const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const TEMPLATE_FORMAT = "gestura-q8-landmarks-v1";
const TEMPLATE_FRAMES = 28;
const TEMPLATE_FEATURES = 134;
const TEMPLATE_BASE64_LENGTH = Math.ceil((TEMPLATE_FRAMES * TEMPLATE_FEATURES) / 3) * 4;
const COMMUNITY_ID = /^community-[a-z0-9-]{6,64}$/;
const MIN_SHARED_SAMPLES = 9;
const MIN_SHARED_CONTRIBUTORS = 3;
const SAMPLES_PER_CONTRIBUTOR = 3;

function reply(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function requireDatabase(env) {
  if (!env.GESTURA_DB) throw new Error("GESTURA_DB binding is missing.");
  return env.GESTURA_DB;
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new Response(JSON.stringify({ error: "Expected a JSON request body." }), { status: 400, headers: JSON_HEADERS });
  }
}

function cleanText(value, limit = 96) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "";
}

function reviewer(request, env) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!token) return null;
  try {
    const roster = JSON.parse(env.GESTURA_REVIEWERS_JSON || "{}");
    const record = roster?.[token];
    const id = cleanText(typeof record === "string" ? record : record?.id, 60);
    const role = cleanText(typeof record === "object" ? record?.role : "international_sign_reviewer", 60);
    return id && role ? { id, role } : null;
  } catch {
    return null;
  }
}

function safeCapture(candidate) {
  if (!candidate || typeof candidate !== "object") return null;
  const totalFrames = Number(candidate.totalFrames);
  const visibleFrames = Number(candidate.visibleFrames);
  const durationMs = Number(candidate.durationMs);
  const maxNoHandGapMs = Number(candidate.maxNoHandGapMs);
  const meanHandScale = Number(candidate.meanHandScale);
  const contributorId = cleanText(candidate.contributorId, 40);
  if (![totalFrames, visibleFrames, durationMs, maxNoHandGapMs, meanHandScale].every(Number.isFinite) || !contributorId) return null;
  const coverage = totalFrames > 0 ? visibleFrames / totalFrames : 0;
  if (visibleFrames < 18 || coverage < 0.7 || durationMs < 1500 || durationMs > 6500
    || maxNoHandGapMs > 900 || meanHandScale < 0.25) return null;
  return {
    totalFrames: Math.round(totalFrames),
    visibleFrames: Math.round(visibleFrames),
    durationMs: Math.round(durationMs),
    maxNoHandGapMs: Math.round(maxNoHandGapMs),
    meanHandScale,
    contributorId
  };
}

function safeTemplate(candidate) {
  const packed = candidate?.packed;
  if (!packed || packed.format !== TEMPLATE_FORMAT || packed.frames !== TEMPLATE_FRAMES || packed.features !== TEMPLATE_FEATURES
    || typeof packed.data !== "string" || packed.data.length !== TEMPLATE_BASE64_LENGTH
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(packed.data)) return null;
  const capture = safeCapture(candidate.capture);
  if (!capture) return null;
  return {
    packed: { format: TEMPLATE_FORMAT, frames: TEMPLATE_FRAMES, features: TEMPLATE_FEATURES, data: packed.data },
    capturedAt: Number.isFinite(Number(candidate.capturedAt)) ? Math.round(Number(candidate.capturedAt)) : Date.now(),
    capture
  };
}

function candidateIsUsable(body) {
  const clientPhraseId = cleanText(body?.clientPhraseId, 80);
  const english = cleanText(body?.english);
  const rawTemplates = Array.isArray(body?.templates) ? body.templates : [];
  const templates = rawTemplates.map(safeTemplate);
  const qc = body?.technicalQC;
  const consent = body?.consent === true;
  if (!COMMUNITY_ID.test(clientPhraseId)) return { error: "A valid client phrase ID is required." };
  if (english.length < 2) return { error: "English sentence must contain at least two characters." };
  if (!consent) return { error: "Consent is required before submitting landmark templates." };
  if (!qc?.passed || !qc?.communityReady) return { error: "Technical QC and community-readiness must pass before review." };
  if (rawTemplates.length !== templates.length || templates.length < MIN_SHARED_SAMPLES || templates.length > 18) {
    return { error: "Provide 9–18 valid compact landmark templates." };
  }
  const contributorCounts = new Map();
  templates.forEach((template) => {
    const code = template.capture.contributorId;
    contributorCounts.set(code, (contributorCounts.get(code) || 0) + 1);
  });
  if (contributorCounts.size < MIN_SHARED_CONTRIBUTORS) {
    return { error: "Shared review needs samples from at least three independent contributor codes." };
  }
  if ([...contributorCounts.values()].some((count) => count < SAMPLES_PER_CONTRIBUTOR)) {
    return { error: "Each contributor code needs at least three samples before shared review." };
  }
  return { clientPhraseId, english, templates, qc, contributorCodes: [...contributorCounts.keys()] };
}

async function createProposal(request, env) {
  const db = requireDatabase(env);
  const body = await readJson(request);
  const candidate = candidateIsUsable(body);
  if (candidate.error) return reply({ error: candidate.error }, 400);

  const existing = await db.prepare("SELECT p.id, p.status FROM proposals p WHERE p.phrase_id = ? LIMIT 1")
    .bind(candidate.clientPhraseId).first();
  if (existing) return reply({ error: "This candidate was already submitted.", id: existing.id, status: existing.status }, 409);

  const phraseId = candidate.clientPhraseId;
  const proposalId = `proposal-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO phrases (id, english_text, sign_language, status, created_at, updated_at) VALUES (?, ?, ?, 'pending_review', ?, ?)")
      .bind(phraseId, candidate.english, "International Sign candidate", now, now),
    db.prepare("INSERT INTO proposals (id, phrase_id, qc_json, template_json, contributor_codes_json, consent_version, status, submitted_at) VALUES (?, ?, ?, ?, ?, ?, 'pending_review', ?)")
      .bind(proposalId, phraseId, JSON.stringify(candidate.qc), JSON.stringify(candidate.templates), JSON.stringify(candidate.contributorCodes), "gestura-consent-v1", now)
  ]);
  return reply({ id: proposalId, phraseId, status: "pending_review", message: "Technical QC passed. A qualified International Sign reviewer must now review this proposal." }, 201);
}

async function proposalStatus(id, env) {
  const db = requireDatabase(env);
  const record = await db.prepare(
    "SELECT p.id, p.status, p.qc_json, p.contributor_codes_json, p.submitted_at, f.id AS phrase_id, f.english_text, f.sign_language, f.status AS phrase_status FROM proposals p JOIN phrases f ON f.id = p.phrase_id WHERE p.id = ?"
  ).bind(id).first();
  if (!record) return reply({ error: "Proposal not found." }, 404);
  const reviews = await db.prepare("SELECT reviewer_id, reviewer_role, verdict, rationale, created_at FROM reviews WHERE proposal_id = ? ORDER BY created_at ASC")
    .bind(id).all();
  return reply({
    id: record.id,
    status: record.status,
    phrase: { id: record.phrase_id, english: record.english_text, signLanguage: record.sign_language, status: record.phrase_status },
    technicalQC: JSON.parse(record.qc_json),
    contributors: JSON.parse(record.contributor_codes_json || "[]"),
    submittedAt: record.submitted_at,
    reviews: reviews.results || []
  });
}

async function submitReview(request, env, proposalId) {
  const reviewerIdentity = reviewer(request, env);
  if (!reviewerIdentity) return reply({ error: "Reviewer authorization is required." }, 401);
  if (reviewerIdentity.role !== "international_sign_reviewer") {
    return reply({ error: "An authorized International Sign reviewer role is required." }, 403);
  }
  const db = requireDatabase(env);
  const body = await readJson(request);
  const verdict = ["approve", "reject", "revision_needed"].includes(body?.verdict) ? body.verdict : "";
  if (!verdict) return reply({ error: "Verdict must be approve, reject, or revision_needed." }, 400);
  const proposal = await db.prepare("SELECT id, phrase_id, template_json, status FROM proposals WHERE id = ?").bind(proposalId).first();
  if (!proposal) return reply({ error: "Proposal not found." }, 404);
  if (["approved", "rejected", "withdrawn"].includes(proposal.status)) {
    return reply({ error: "This proposal is closed and cannot receive another review." }, 409);
  }

  const now = new Date().toISOString();
  const rationale = cleanText(body?.rationale, 600);
  await db.prepare(
    "INSERT INTO reviews (id, proposal_id, reviewer_id, reviewer_role, verdict, rationale, created_at) VALUES (?, ?, ?, 'international_sign_reviewer', ?, ?, ?) ON CONFLICT(proposal_id, reviewer_id) DO UPDATE SET verdict = excluded.verdict, rationale = excluded.rationale, created_at = excluded.created_at"
  ).bind(`review-${crypto.randomUUID()}`, proposalId, reviewerIdentity.id, verdict, rationale, now).run();

  if (verdict === "reject") {
    await db.batch([
      db.prepare("UPDATE proposals SET status = 'rejected' WHERE id = ?").bind(proposalId),
      db.prepare("UPDATE phrases SET status = 'rejected', updated_at = ? WHERE id = ?").bind(now, proposal.phrase_id),
      db.prepare("DELETE FROM approved_templates WHERE phrase_id = ?").bind(proposal.phrase_id)
    ]);
    return reply({ status: "rejected" });
  }
  if (verdict === "revision_needed") {
    await db.batch([
      db.prepare("UPDATE proposals SET status = 'revision_needed' WHERE id = ?").bind(proposalId),
      db.prepare("UPDATE phrases SET status = 'revision_needed', updated_at = ? WHERE id = ?").bind(now, proposal.phrase_id),
      db.prepare("DELETE FROM approved_templates WHERE phrase_id = ?").bind(proposal.phrase_id)
    ]);
    return reply({ status: "revision_needed" });
  }

  const approvals = await db.prepare("SELECT COUNT(DISTINCT reviewer_id) AS total FROM reviews WHERE proposal_id = ? AND verdict = 'approve'")
    .bind(proposalId).first();
  const approved = Number(approvals?.total || 0) >= 2;
  if (approved) {
    await db.batch([
      db.prepare("UPDATE proposals SET status = 'approved' WHERE id = ?").bind(proposalId),
      db.prepare("UPDATE phrases SET status = 'approved', approved_at = ?, updated_at = ? WHERE id = ?").bind(now, now, proposal.phrase_id),
      db.prepare("INSERT INTO approved_templates (phrase_id, template_json, published_at) VALUES (?, ?, ?) ON CONFLICT(phrase_id) DO UPDATE SET template_json = excluded.template_json, published_at = excluded.published_at")
        .bind(proposal.phrase_id, proposal.template_json, now)
    ]);
    return reply({ status: "approved", approvals: Number(approvals?.total || 0) });
  }
  await db.batch([
    db.prepare("UPDATE proposals SET status = 'awaiting_second_review' WHERE id = ?").bind(proposalId),
    db.prepare("UPDATE phrases SET status = 'awaiting_second_review', updated_at = ? WHERE id = ?").bind(now, proposal.phrase_id)
  ]);
  return reply({ status: "awaiting_second_review", approvals: Number(approvals?.total || 0) });
}

async function approvedLexicon(env) {
  const db = requireDatabase(env);
  const result = await db.prepare(
    "SELECT f.id, f.english_text, f.sign_language, f.approved_at, a.template_json, a.published_at, p.qc_json FROM phrases f JOIN approved_templates a ON a.phrase_id = f.id JOIN proposals p ON p.phrase_id = f.id WHERE f.status = 'approved' ORDER BY a.published_at DESC"
  ).all();
  const phrases = (result.results || []).map((row) => ({
    id: row.id,
    english: row.english_text,
    signLanguage: row.sign_language,
    internationalSignStatus: "reviewed",
    reviewState: "approved",
    approvedAt: row.approved_at,
    publishedAt: row.published_at,
    technicalQC: JSON.parse(row.qc_json || "{}"),
    templates: JSON.parse(row.template_json)
  }));
  return reply({ phrases });
}

async function withdrawPhrase(request, env, phraseId) {
  const reviewerIdentity = reviewer(request, env);
  if (!reviewerIdentity) return reply({ error: "Reviewer authorization is required." }, 401);
  if (reviewerIdentity.role !== "admin") return reply({ error: "Only an administrator can withdraw a published phrase." }, 403);
  const db = requireDatabase(env);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE phrases SET status = 'withdrawn', updated_at = ? WHERE id = ?").bind(now, phraseId),
    db.prepare("DELETE FROM approved_templates WHERE phrase_id = ?").bind(phraseId)
  ]);
  return reply({ status: "withdrawn" });
}

async function api(request, env, url) {
  const { pathname } = url;
  if (request.method === "GET" && pathname === "/api/health") return reply({ ok: true, service: "gestura-community-registry" });
  if (request.method === "GET" && pathname === "/api/v1/lexicon") return approvedLexicon(env);
  if (request.method === "POST" && pathname === "/api/v1/proposals") return createProposal(request, env);

  const proposalMatch = pathname.match(/^\/api\/v1\/proposals\/([^/]+)$/);
  if (proposalMatch && request.method === "GET") return proposalStatus(proposalMatch[1], env);
  const reviewMatch = pathname.match(/^\/api\/v1\/proposals\/([^/]+)\/reviews$/);
  if (reviewMatch && request.method === "POST") return submitReview(request, env, reviewMatch[1]);
  const withdrawMatch = pathname.match(/^\/api\/v1\/phrases\/([^/]+)\/withdraw$/);
  if (withdrawMatch && request.method === "POST") return withdrawPhrase(request, env, withdrawMatch[1]);
  return reply({ error: "API route not found." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/")) return await api(request, env, url);
      return env.ASSETS.fetch(request);
    } catch (error) {
      if (error instanceof Response) return error;
      return reply({ error: "Server error" }, 500);
    }
  }
};
