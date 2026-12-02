# Gestura Community Review Worker

This package upgrades the existing `square-hill-248a` Cloudflare Worker so the same clean public URL can serve both the Gestura PWA and a reviewer-gated community phrase registry.

## What it does

```text
Phone records compact hand-landmark templates
  -> technical quality/repeatability checks in Gestura
  -> 3+ non-personal contributor codes, 3+ samples each
  -> pending review in D1
  -> two distinct qualified International Sign reviewers approve
  -> approved templates sync to Gestura phones
```

The automated checks only assess data quality. They cannot decide that a sign is International Sign or that its English meaning is correct. That decision is deliberately kept with qualified human reviewers.

## Tomorrow's camera demonstration

The default **20 demo codes** mode works without training: the camera recognises two documented generic hand poses in sequence and maps the pair to one English project prompt. The in-app guide lists all 20 pairs, and the handoff folder contains `GESTURA-CAMERA-DEMO-CHEATSHEET.md` with the same sequence chart. These are deliberately labeled as *demo codes*, not International Sign vocabulary.

## Deploy to the existing QR address

You need the Cloudflare account that owns `square-hill-248a`. The public URL alone cannot grant deployment access.

1. Unzip this package and open a terminal in its folder.
2. Install the one deployment tool:

   ```bash
   npm install
   ```

3. Create the D1 database:

   ```bash
   npx wrangler d1 create gestura-community
   ```

4. Copy the returned `database_id` into `wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`.
5. Create the tables remotely:

   ```bash
   npx wrangler d1 execute gestura-community --remote --file=schema.sql
   ```

6. Deploy. The fixed Worker name keeps the same URL used by the QR code:

   ```bash
   npx wrangler deploy
   ```

7. Add distinct reviewer identities as a Cloudflare secret. Do not put real tokens in source code. The value is a JSON object mapping each private token to an identity and role:

   ```bash
   npx wrangler secret put GESTURA_REVIEWERS_JSON
   ```

   Example shape to paste at the secure prompt (replace every placeholder with a different long secret):

   ```json
   {
     "REVIEWER_A_LONG_SECRET": {"id":"is-reviewer-a","role":"international_sign_reviewer"},
     "REVIEWER_B_LONG_SECRET": {"id":"is-reviewer-b","role":"international_sign_reviewer"},
     "ADMIN_LONG_SECRET": {"id":"gestura-admin","role":"admin"}
   }
   ```

8. Verify the live service:

   ```bash
   curl https://square-hill-248a.sirajunnoorshuvo.workers.dev/api/health
   curl https://square-hill-248a.sirajunnoorshuvo.workers.dev/api/v1/lexicon
   ```

The expected first responses are a health JSON object and an empty `phrases` list.

## Reviewer operation

Gestura sends a technically-ready candidate to `POST /api/v1/proposals`. A reviewer first checks the real live/reference sign and intended English meaning, then submits a decision using their own token:

```bash
curl -X POST "https://square-hill-248a.sirajunnoorshuvo.workers.dev/api/v1/proposals/PROPOSAL_ID/reviews" \
  -H "Authorization: Bearer REVIEWER_A_LONG_SECRET" \
  -H "Content-Type: application/json" \
  --data '{"verdict":"approve","rationale":"Meaning and language use verified from the reference performance."}'
```

The phrase is not public after one approval. A second *different* reviewer token must also approve. The Worker maps tokens to reviewer IDs server-side, so a browser cannot invent a second reviewer identity. A reviewer can send `reject` or `revision_needed` instead.

Only the `admin` secret may withdraw a public phrase:

```bash
curl -X POST "https://square-hill-248a.sirajunnoorshuvo.workers.dev/api/v1/phrases/PHRASE_ID/withdraw" \
  -H "Authorization: Bearer ADMIN_LONG_SECRET"
```

## Before opening public submissions

- Configure a Cloudflare WAF/rate-limit rule for `POST /api/v1/proposals`.
- Add a Cloudflare Turnstile challenge to the submission screen if the project is opened beyond a supervised demo.
- Keep reviewer tokens private and rotate them if exposed.
- Test QR scan, install, camera permission, sample submission, two-reviewer approval, sync, and withdrawal on a real Android and iPhone.

## Privacy and accuracy

The browser sends compact hand-landmark templates only after the contributor accepts the consent checkbox; it does not upload camera video through this trainer. The review process should still show a real live/reference sign to qualified reviewers, because landmarks alone do not capture all language features. Gestura is a demonstration template matcher, not a universal sign-language translator; it should show `Not sure — please repeat` when confidence is weak.
