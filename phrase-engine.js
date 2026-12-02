// Gestura's on-device, signer-trained phrase matcher.
//
// This is deliberately a compact template matcher, not a universal sign-language
// translator. A presenter records examples with the same signer and phone, and
// Gestura compares a completed live signing sequence to those local templates.

export const PHRASE_LIBRARY = Object.freeze([
  { id: "hello", english: "Hello", short: "Hello" },
  { id: "goodbye", english: "Goodbye", short: "Goodbye" },
  { id: "please", english: "Please", short: "Please" },
  { id: "thank-you", english: "Thank you", short: "Thank you" },
  { id: "sorry", english: "Sorry", short: "Sorry" },
  { id: "yes", english: "Yes", short: "Yes" },
  { id: "no", english: "No", short: "No" },
  { id: "i-understand", english: "I understand", short: "I understand" },
  { id: "i-do-not-understand", english: "I do not understand", short: "I do not understand" },
  { id: "please-repeat", english: "Please repeat", short: "Please repeat" },
  { id: "please-speak-slowly", english: "Please speak slowly", short: "Please speak slowly" },
  { id: "please-write-it-down", english: "Please write it down", short: "Please write it down" },
  { id: "my-name-is", english: "My name is …", short: "My name is" },
  { id: "what-is-your-name", english: "What is your name?", short: "What is your name?" },
  { id: "i-cannot-speak", english: "I cannot speak", short: "I cannot speak" },
  { id: "i-cannot-hear", english: "I cannot hear", short: "I cannot hear" },
  { id: "i-need-help", english: "I need help", short: "I need help" },
  { id: "i-need-water", english: "I need water", short: "I need water" },
  { id: "i-need-food", english: "I need food", short: "I need food" },
  { id: "where-is-the-bathroom", english: "Where is the bathroom?", short: "Where is the bathroom?" },
  { id: "i-want-this", english: "I want this", short: "I want this" },
  { id: "i-do-not-want-this", english: "I do not want this", short: "I do not want this" },
  { id: "this", english: "This", short: "This" },
  { id: "these", english: "These", short: "These" },
  { id: "that", english: "That", short: "That" },
  { id: "i-have-one", english: "I have one", short: "I have one" },
  { id: "i-have-two", english: "I have two", short: "I have two" },
  { id: "i-have-three", english: "I have three", short: "I have three" },
  { id: "i-will-go-there", english: "I will go there", short: "I will go there" },
  { id: "come-here", english: "Come here", short: "Come here" },
  { id: "i-work-here", english: "I work here", short: "I work here" },
  { id: "i-sell-it", english: "I sell it", short: "I sell it" },
  { id: "i-can-do-that", english: "I can do that", short: "I can do that" },
  { id: "please-wait", english: "Please wait", short: "Please wait" },
  { id: "call-my-family", english: "Call my family", short: "Call my family" },
  { id: "today", english: "Today", short: "Today" },
  { id: "tomorrow", english: "Tomorrow", short: "Tomorrow" },
  { id: "i-am-okay", english: "I am okay", short: "I am okay" },
  { id: "thank-you-very-much", english: "Thank you very much", short: "Thank you very much" },
  { id: "see-you-later", english: "See you later", short: "See you later" }
]);

// The recognizer bundled with this demo can distinguish only a small set of
// generic static hand poses. For a reliable presentation without training, two
// documented poses are combined as a *demo code*. They are not sign-language
// vocabulary and must never be presented as International Sign.
export const DEMO_CODEBOOK = Object.freeze([
  { steps: ["Thumb_Up", "Open_Palm"], english: "Hello" },
  { steps: ["Open_Palm", "Thumb_Up"], english: "Yes" },
  { steps: ["Thumb_Down", "Open_Palm"], english: "No" },
  { steps: ["Open_Palm", "Closed_Fist"], english: "Please" },
  { steps: ["Closed_Fist", "Open_Palm"], english: "Thank you" },
  { steps: ["Pointing_Up", "Closed_Fist"], english: "Please wait" },
  { steps: ["Pointing_Up", "Open_Palm"], english: "I do not understand" },
  { steps: ["Open_Palm", "Pointing_Up"], english: "Please speak slowly" },
  { steps: ["ILoveYou", "Pointing_Up"], english: "Can you help me?" },
  { steps: ["Pointing_Up", "ILoveYou"], english: "My name is …" },
  { steps: ["Closed_Fist", "ILoveYou"], english: "I cannot speak" },
  { steps: ["ILoveYou", "Closed_Fist"], english: "I need an interpreter" },
  { steps: ["Victory", "Open_Palm"], english: "I want this" },
  { steps: ["Open_Palm", "Victory"], english: "Where is the bathroom?" },
  { steps: ["Thumb_Up", "Victory"], english: "I am hungry" },
  { steps: ["Victory", "Thumb_Up"], english: "I am thirsty" },
  { steps: ["Thumb_Down", "Victory"], english: "I work here" },
  { steps: ["Victory", "Thumb_Down"], english: "I can do that" },
  { steps: ["Closed_Fist", "Thumb_Up"], english: "I will go there" },
  { steps: ["Thumb_Up", "Closed_Fist"], english: "Goodbye" }
].map((entry) => Object.freeze({ ...entry, steps: Object.freeze([...entry.steps]) })));

const DEMO_CODE_BY_STEPS = new Map(DEMO_CODEBOOK.map((entry) => [entry.steps.join(">"), entry]));

export function demoCodeForSteps(first, second) {
  return DEMO_CODE_BY_STEPS.get(`${first || ""}>${second || ""}`) || null;
}

export const REQUIRED_PHRASE_SAMPLES = 3;
export const MIN_SEQUENCE_FRAMES = 10;

const TARGET_SEQUENCE_FRAMES = 28;
const HAND_POINTS = 21;
const HAND_FEATURE_SIZE = 4 + HAND_POINTS * 3;
const FEATURE_SIZE = HAND_FEATURE_SIZE * 2;
const MAX_LOCAL_VALUE = 3.2;
const PACK_FORMAT = "gestura-q8-landmarks-v1";
const PACK_MIN_VALUE = -2;
const PACK_MAX_VALUE = 2;
const CUSTOM_PHRASE_ID = /^community-[a-z0-9-]{6,64}$/;
const REVIEW_STATES = new Set(["local_ready", "pending_review", "approved", "rejected"]);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function cleanEnglishPhrase(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, 96);
}

function shortPhrase(value) {
  return value.length > 44 ? `${value.slice(0, 41).trimEnd()}…` : value;
}

function safeCapture(candidate) {
  if (!candidate || typeof candidate !== "object") return null;
  const totalFrames = Number(candidate.totalFrames);
  const visibleFrames = Number(candidate.visibleFrames);
  const durationMs = Number(candidate.durationMs);
  const maxNoHandGapMs = Number(candidate.maxNoHandGapMs);
  const meanHandScale = Number(candidate.meanHandScale);
  const contributorId = typeof candidate.contributorId === "string"
    ? candidate.contributorId.trim().slice(0, 40)
    : "";
  return {
    totalFrames: Number.isFinite(totalFrames) ? Math.max(0, Math.round(totalFrames)) : 0,
    visibleFrames: Number.isFinite(visibleFrames) ? Math.max(0, Math.round(visibleFrames)) : 0,
    durationMs: Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
    maxNoHandGapMs: Number.isFinite(maxNoHandGapMs) ? Math.max(0, Math.round(maxNoHandGapMs)) : 0,
    meanHandScale: Number.isFinite(meanHandScale) ? clamp(meanHandScale, 0, 2) : 0,
    contributorId
  };
}

function communityPhrases(phraseStore) {
  const raw = Array.isArray(phraseStore?.communityPhrases) ? phraseStore.communityPhrases : [];
  const takenIds = new Set(PHRASE_LIBRARY.map((phrase) => phrase.id));
  const phrases = [];
  raw.slice(0, 80).forEach((candidate) => {
    if (!candidate || typeof candidate !== "object" || !CUSTOM_PHRASE_ID.test(candidate.id) || takenIds.has(candidate.id)) return;
    const english = cleanEnglishPhrase(candidate.english);
    if (english.length < 2) return;
    const reviewState = REVIEW_STATES.has(candidate.reviewState) ? candidate.reviewState : "pending_review";
    takenIds.add(candidate.id);
    phrases.push({
      id: candidate.id,
      english,
      short: shortPhrase(english),
      source: "community",
      reviewState,
      internationalSignStatus: candidate.internationalSignStatus === "reviewed"
        ? "reviewed"
        : "human_review_required",
      createdAt: Number(candidate.createdAt) || Date.now(),
      reviewer: typeof candidate.reviewer === "string" ? candidate.reviewer.trim().slice(0, 60) : "",
      technicalQC: candidate.technicalQC && typeof candidate.technicalQC === "object" ? candidate.technicalQC : null,
      consentVersion: typeof candidate.consentVersion === "string" ? candidate.consentVersion.slice(0, 80) : "",
      consentAt: Number(candidate.consentAt) || null,
      serverProposalId: typeof candidate.serverProposalId === "string" ? candidate.serverProposalId.slice(0, 96) : "",
      serverStatus: typeof candidate.serverStatus === "string" ? candidate.serverStatus.slice(0, 60) : "",
      submittedAt: typeof candidate.submittedAt === "string" ? candidate.submittedAt.slice(0, 40) : ""
    });
  });
  return phrases;
}

export function phraseCatalog(phraseStore) {
  return [...PHRASE_LIBRARY, ...communityPhrases(phraseStore)];
}

export function findPhrase(phraseStore, id) {
  return phraseCatalog(phraseStore).find((phrase) => phrase.id === id) || null;
}

export function phraseIsEligibleForRecognition(phrase) {
  return phrase?.source !== "community"
    || (phrase.reviewState === "approved" && phrase.internationalSignStatus === "reviewed");
}

function encodeBytes(bytes) {
  if (typeof btoa === "function") {
    let binary = "";
    const chunkSize = 8192;
    for (let start = 0; start < bytes.length; start += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(start, start + chunkSize));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString("base64");
}

function decodeBytes(base64) {
  if (typeof atob === "function") {
    const binary = atob(base64);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }
  return Uint8Array.from(Buffer.from(base64, "base64"));
}

function byteFromValue(value) {
  const finite = Number.isFinite(value) ? value : 0;
  const unit = (clamp(finite, PACK_MIN_VALUE, PACK_MAX_VALUE) - PACK_MIN_VALUE)
    / (PACK_MAX_VALUE - PACK_MIN_VALUE);
  return Math.round(unit * 255);
}

function valueFromByte(byte) {
  return PACK_MIN_VALUE + (byte / 255) * (PACK_MAX_VALUE - PACK_MIN_VALUE);
}

/** Packs one fixed-length template into a small Base64 payload. */
export function packPhraseFrames(frames) {
  if (!Array.isArray(frames) || frames.length !== TARGET_SEQUENCE_FRAMES) {
    throw new Error(`Expected ${TARGET_SEQUENCE_FRAMES} landmark frames.`);
  }
  const bytes = new Uint8Array(TARGET_SEQUENCE_FRAMES * FEATURE_SIZE);
  let offset = 0;
  frames.forEach((frame) => {
    if (!Array.isArray(frame) || frame.length !== FEATURE_SIZE) {
      throw new Error(`Every frame must contain ${FEATURE_SIZE} values.`);
    }
    frame.forEach((value) => {
      bytes[offset] = byteFromValue(value);
      offset += 1;
    });
  });
  return {
    format: PACK_FORMAT,
    frames: TARGET_SEQUENCE_FRAMES,
    features: FEATURE_SIZE,
    data: encodeBytes(bytes)
  };
}

export function unpackPhraseFrames(packed) {
  if (!packed || packed.format !== PACK_FORMAT
    || packed.frames !== TARGET_SEQUENCE_FRAMES
    || packed.features !== FEATURE_SIZE
    || typeof packed.data !== "string") {
    throw new Error("Invalid Gestura phrase-template data.");
  }
  const bytes = decodeBytes(packed.data);
  const expected = TARGET_SEQUENCE_FRAMES * FEATURE_SIZE;
  if (bytes.length !== expected) throw new Error("Phrase-template data has the wrong length.");
  return Array.from({ length: TARGET_SEQUENCE_FRAMES }, (_, frameIndex) => {
    const start = frameIndex * FEATURE_SIZE;
    return Array.from(bytes.subarray(start, start + FEATURE_SIZE), valueFromByte);
  });
}

function handFeature(hand) {
  if (!hand?.length) return new Array(HAND_FEATURE_SIZE).fill(0);

  const wrist = hand[0];
  const middleMcp = hand[9] || hand[0];
  const scale = Math.max(
    0.045,
    Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y, (middleMcp.z || 0) - (wrist.z || 0))
  );
  const values = [
    1,
    clamp((wrist.x - 0.5) * 1.5, -1, 1),
    clamp((wrist.y - 0.5) * 1.5, -1, 1),
    clamp(scale / 0.28, 0, 1.5)
  ];

  hand.forEach((point) => {
    values.push(
      clamp((point.x - wrist.x) / scale, -MAX_LOCAL_VALUE, MAX_LOCAL_VALUE) / MAX_LOCAL_VALUE,
      clamp((point.y - wrist.y) / scale, -MAX_LOCAL_VALUE, MAX_LOCAL_VALUE) / MAX_LOCAL_VALUE,
      clamp(((point.z || 0) - (wrist.z || 0)) / scale, -MAX_LOCAL_VALUE, MAX_LOCAL_VALUE) / MAX_LOCAL_VALUE
    );
  });

  while (values.length < HAND_FEATURE_SIZE) values.push(0);
  return values;
}

/** Converts MediaPipe hand landmarks to a normalised, non-image feature vector. */
export function makePhraseFrame(landmarks = []) {
  const visibleHands = landmarks
    .filter((hand) => Array.isArray(hand) && hand.length >= HAND_POINTS)
    .slice(0, 2)
    .sort((left, right) => left[0].x - right[0].x);
  return handFeature(visibleHands[0]).concat(handFeature(visibleHands[1]));
}

export function hasVisibleHands(frame) {
  return Array.isArray(frame) && (frame[0] === 1 || frame[HAND_FEATURE_SIZE] === 1);
}

export function phraseFrameDetails(frame) {
  if (!Array.isArray(frame) || frame.length !== FEATURE_SIZE) return { handCount: 0, meanHandScale: 0 };
  const scales = [];
  if (frame[0] === 1) scales.push(frame[3]);
  if (frame[HAND_FEATURE_SIZE] === 1) scales.push(frame[HAND_FEATURE_SIZE + 3]);
  return {
    handCount: scales.length,
    meanHandScale: scales.length ? scales.reduce((total, value) => total + value, 0) / scales.length : 0
  };
}

export function resampleSequence(sequence, targetLength = TARGET_SEQUENCE_FRAMES) {
  if (!Array.isArray(sequence) || sequence.length === 0) return [];
  const valid = sequence.filter((frame) => Array.isArray(frame) && frame.length === FEATURE_SIZE);
  if (!valid.length) return [];
  if (valid.length === 1) return Array.from({ length: targetLength }, () => [...valid[0]]);

  return Array.from({ length: targetLength }, (_, index) => {
    const position = (index * (valid.length - 1)) / (targetLength - 1);
    const lower = Math.floor(position);
    const upper = Math.min(valid.length - 1, Math.ceil(position));
    const mix = position - lower;
    return valid[lower].map((value, featureIndex) => value + (valid[upper][featureIndex] - value) * mix);
  });
}

function framesFromSample(sample) {
  try {
    if (sample?.packed) return unpackPhraseFrames(sample.packed);
    if (sample?.format === PACK_FORMAT) return unpackPhraseFrames(sample);
    if (Array.isArray(sample?.frames)) return resampleSequence(sample.frames);
  } catch {
    // Ignore corrupt local data rather than turning it into a phrase.
  }
  return [];
}

function singleHandDistance(first, second, offset) {
  const firstVisible = first[offset] > 0.5;
  const secondVisible = second[offset] > 0.5;
  if (!firstVisible && !secondVisible) return { total: 0, weight: 0 };
  if (firstVisible !== secondVisible) return { total: 1.35, weight: 1 };

  let total = 0;
  let weight = 0;
  for (let index = 1; index <= 3; index += 1) {
    total += Math.abs(first[offset + index] - second[offset + index]) * 0.7;
    weight += 0.7;
  }
  for (let index = 4; index < HAND_FEATURE_SIZE; index += 1) {
    total += Math.abs(first[offset + index] - second[offset + index]);
    weight += 1;
  }
  return { total, weight };
}

export function sequenceDistance(firstSequence, secondSequence) {
  const first = resampleSequence(firstSequence);
  const second = resampleSequence(secondSequence);
  if (!first.length || !second.length) return Number.POSITIVE_INFINITY;

  let total = 0;
  let weight = 0;
  for (let frameIndex = 0; frameIndex < first.length; frameIndex += 1) {
    const left = singleHandDistance(first[frameIndex], second[frameIndex], 0);
    const right = singleHandDistance(first[frameIndex], second[frameIndex], HAND_FEATURE_SIZE);
    total += left.total + right.total;
    weight += left.weight + right.weight;
  }
  return weight ? total / weight : Number.POSITIVE_INFINITY;
}

/**
 * Automated checks for capture quality. These checks can assess whether the
 * landmark data is usable and repeatable; they cannot decide whether a sign is
 * International Sign or whether its English meaning is linguistically correct.
 */
export function assessTrainingSamples(samples) {
  const usable = (Array.isArray(samples) ? samples : []).map((sample) => ({
    frames: framesFromSample(sample),
    capture: safeCapture(sample?.capture)
  })).filter((sample) => sample.frames.length === TARGET_SEQUENCE_FRAMES);

  const reasons = [];
  if (usable.length < REQUIRED_PHRASE_SAMPLES) reasons.push("Record at least three clear samples.");

  let capturePass = true;
  usable.forEach(({ capture }) => {
    if (!capture) {
      capturePass = false;
      reasons.push("Every community sample needs its capture-quality metadata.");
      return;
    }
    const coverage = capture.totalFrames ? capture.visibleFrames / capture.totalFrames : 0;
    if (capture.visibleFrames < 18 || coverage < 0.7) {
      capturePass = false;
      reasons.push("Keep at least one signing hand visible for most of every recording.");
    }
    if (capture.maxNoHandGapMs > 900) {
      capturePass = false;
      reasons.push("Avoid long gaps with no hands visible while recording.");
    }
    if (capture.durationMs < 1500 || capture.durationMs > 6500) {
      capturePass = false;
      reasons.push("Record one phrase between 1.5 and 6.5 seconds.");
    }
    if (capture.meanHandScale < 0.25) {
      capturePass = false;
      reasons.push("Move closer so the signing hand is clear in the guide frame.");
    }
    if (!capture.contributorId) {
      capturePass = false;
      reasons.push("Give each contributor a non-personal signer code before recording.");
    }
  });

  const distances = [];
  for (let first = 0; first < usable.length; first += 1) {
    for (let second = first + 1; second < usable.length; second += 1) {
      distances.push(sequenceDistance(usable[first].frames, usable[second].frames));
    }
  }
  const finiteDistances = distances.filter(Number.isFinite);
  const medianDistance = median(finiteDistances);
  const maxDistance = finiteDistances.length ? Math.max(...finiteDistances) : Number.POSITIVE_INFINITY;
  const minDistance = finiteDistances.length ? Math.min(...finiteDistances) : Number.POSITIVE_INFINITY;
  const repeatable = usable.length >= REQUIRED_PHRASE_SAMPLES
    && medianDistance <= 0.18
    && maxDistance <= 0.28
    && minDistance >= 0.012;
  if (usable.length >= REQUIRED_PHRASE_SAMPLES && !repeatable) {
    reasons.push(minDistance < 0.012
      ? "Record natural repeats rather than identical copied frames."
      : "The samples vary too much. Use the same sign, distance, and camera angle.");
  }

  const contributorCounts = new Map();
  usable.forEach((sample) => {
    const contributorId = sample.capture?.contributorId || "";
    if (contributorId) contributorCounts.set(contributorId, (contributorCounts.get(contributorId) || 0) + 1);
  });
  const contributorIds = [...contributorCounts.keys()];
  const score = usable.length < REQUIRED_PHRASE_SAMPLES ? 0 : Math.round(clamp(
    100 - medianDistance * 280 - Math.max(0, maxDistance - 0.18) * 160,
    0,
    100
  ));

  const passed = usable.length >= REQUIRED_PHRASE_SAMPLES && capturePass && repeatable;
  const hasCompleteCommunityPanel = contributorIds.length >= 3
    && [...contributorCounts.values()].every((count) => count >= 3);
  const communityReady = passed && usable.length >= 9 && hasCompleteCommunityPanel;
  if (passed && !communityReady) {
    reasons.push("For shared review, collect at least three samples from each of three non-personal contributor codes.");
  }

  return {
    passed,
    communityReady,
    score,
    reasons: [...new Set(reasons)],
    sampleCount: usable.length,
    contributorCount: contributorIds.length,
    contributorIds,
    contributorCounts: Object.fromEntries(contributorCounts),
    medianDistance: Number.isFinite(medianDistance) ? medianDistance : null,
    maxDistance: Number.isFinite(maxDistance) ? maxDistance : null,
    minDistance: Number.isFinite(minDistance) ? minDistance : null,
    internationalSignStatus: "human_review_required"
  };
}

function median(values) {
  if (!values.length) return 0;
  const ordered = [...values].sort((first, second) => first - second);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function calibratedThreshold(samples) {
  if (samples.length < 2) return 0.3;
  const frames = samples.map(framesFromSample).filter((sample) => sample.length);
  const distances = [];
  for (let outer = 0; outer < frames.length; outer += 1) {
    for (let inner = outer + 1; inner < frames.length; inner += 1) {
      distances.push(sequenceDistance(frames[outer], frames[inner]));
    }
  }
  const typicalDistance = median(distances.filter(Number.isFinite));
  return clamp(typicalDistance * 1.45 + 0.045, 0.08, 0.34);
}

export function readyPhraseEntries(phraseStore) {
  const samplesByPhrase = phraseStore?.samples || {};
  return phraseCatalog(phraseStore)
    .filter(phraseIsEligibleForRecognition)
    .map((phrase) => ({ phrase, samples: Array.isArray(samplesByPhrase[phrase.id]) ? samplesByPhrase[phrase.id] : [] }))
    .filter((entry) => entry.samples.filter((sample) => framesFromSample(sample).length).length >= REQUIRED_PHRASE_SAMPLES);
}

/** Returns a phrase only for a confident, non-ambiguous local template match. */
export function matchPhraseSequence(sequence, phraseStore) {
  const normalized = resampleSequence(sequence);
  if (!normalized.length) return { accepted: false, reason: "empty" };

  const candidates = readyPhraseEntries(phraseStore).map(({ phrase, samples }) => {
    const distances = samples
      .map((sample) => sequenceDistance(normalized, framesFromSample(sample)))
      .filter(Number.isFinite);
    const distance = Math.min(...distances);
    return { phrase, distance, threshold: calibratedThreshold(samples) };
  }).filter((candidate) => Number.isFinite(candidate.distance));

  if (!candidates.length) return { accepted: false, reason: "no-trained-phrases" };
  candidates.sort((first, second) => first.distance - second.distance);
  const best = candidates[0];
  const next = candidates[1];
  const hasMargin = !next || next.distance - best.distance >= Math.max(0.025, best.threshold * 0.12);
  const accepted = best.distance <= best.threshold && hasMargin;
  const confidence = clamp(1 - best.distance / (best.threshold * 1.12), 0, 0.99);

  return {
    accepted,
    reason: accepted ? "matched" : hasMargin ? "low-confidence" : "ambiguous",
    phrase: best.phrase,
    distance: best.distance,
    threshold: best.threshold,
    confidence,
    candidates
  };
}

export function sanitisePhraseStore(candidate) {
  const clean = { version: 3, profile: { speakerName: "", contributorId: "" }, samples: {}, communityPhrases: [] };
  if (!candidate || typeof candidate !== "object") return clean;
  if (typeof candidate.profile?.speakerName === "string") {
    clean.profile.speakerName = candidate.profile.speakerName.trim().slice(0, 40);
  }
  if (typeof candidate.profile?.contributorId === "string") {
    clean.profile.contributorId = candidate.profile.contributorId.trim().slice(0, 40);
  }

  clean.communityPhrases = communityPhrases(candidate);

  phraseCatalog(clean).forEach((phrase) => {
    const rawSamples = Array.isArray(candidate.samples?.[phrase.id]) ? candidate.samples[phrase.id] : [];
    const sampleLimit = phrase.source === "community" ? 18 : 6;
    const samples = rawSamples.slice(0, sampleLimit).map((sample) => {
      const frames = framesFromSample(sample);
      if (frames.length !== TARGET_SEQUENCE_FRAMES) return null;
      try {
        return {
          packed: packPhraseFrames(frames),
          capturedAt: Number(sample?.capturedAt) || Date.now(),
          capture: safeCapture(sample?.capture)
        };
      } catch {
        return null;
      }
    }).filter(Boolean);
    if (samples.length) clean.samples[phrase.id] = samples;
  });
  return clean;
}

export function makeStoredPhraseSample(frames, capturedAt = Date.now(), capture = null) {
  return { packed: packPhraseFrames(resampleSequence(frames)), capturedAt, capture: safeCapture(capture) };
}

export function phraseOutput(phrase, phraseStore) {
  if (phrase?.id === "my-name-is" && phraseStore?.profile?.speakerName) {
    return `My name is ${phraseStore.profile.speakerName}`;
  }
  return phrase?.english || "";
}
