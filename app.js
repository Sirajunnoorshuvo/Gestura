import {
  DEMO_CODEBOOK,
  MIN_SEQUENCE_FRAMES,
  PHRASE_LIBRARY,
  REQUIRED_PHRASE_SAMPLES,
  assessTrainingSamples,
  demoCodeForSteps,
  findPhrase,
  hasVisibleHands,
  makeStoredPhraseSample,
  makePhraseFrame,
  matchPhraseSequence,
  phraseCatalog,
  phraseFrameDetails,
  phraseOutput,
  readyPhraseEntries,
  resampleSequence,
  sanitisePhraseStore
} from "./phrase-engine.js";

const MODEL_URL = "./models/gesture_recognizer.task";
const VISION_BUNDLE_URL = "./mediapipe/vision_bundle.mjs";
const WASM_ROOT = "./mediapipe/wasm";
const INFERENCE_INTERVAL_MS = 100;
const REQUIRED_MATCHES = 5;
const MIN_CONFIDENCE = 0.7;
const REPEAT_COOLDOWN_MS = 1500;
const PHRASE_STORE_KEY = "gestura.phrase-templates.v2";
const LEGACY_PHRASE_STORE_KEY = "signbridge.phrase-templates.v1";
const PHRASE_SAMPLE_DURATION_MS = 4200;
const PHRASE_COUNTDOWN_MS = 3000;
const PHRASE_FINISH_DELAY_MS = 700;
const PHRASE_MAX_SESSION_MS = 6500;
const PHRASE_REPEAT_COOLDOWN_MS = 1200;
const COMMUNITY_API_ROOT = "./api/v1";
const COMMUNITY_REVIEW_MIN_SAMPLES = 9;
const COMMUNITY_REVIEW_MIN_CONTRIBUTORS = 3;
const DEMO_CODE_WINDOW_MS = 6500;

const LEXICON = Object.freeze({
  Thumb_Up: { label: "Thumbs up", symbol: "👍" },
  Thumb_Down: { label: "Thumbs down", symbol: "👎" },
  Pointing_Up: { label: "Pointing up", symbol: "☝️" },
  Victory: { label: "V sign", symbol: "✌️" },
  Open_Palm: { label: "Open palm", symbol: "🖐️" },
  Closed_Fist: { label: "Closed fist", symbol: "✊" },
  ILoveYou: { label: "I-love-you handshape", symbol: "🤟" }
});

const ESSENTIAL_PHRASES = Object.freeze([
  "Hello",
  "Good morning",
  "Goodbye",
  "Yes",
  "No",
  "Please",
  "Thank you",
  "Please wait",
  "I do not understand",
  "Please speak slowly",
  "Can you help me?",
  "My name is …",
  "I cannot speak",
  "I need an interpreter",
  "I want this",
  "Where is the bathroom?",
  "I am hungry",
  "I am thirsty",
  "I work here",
  "Nice to meet you"
]);

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20], [5, 9], [9, 13], [13, 17]
];

const $ = (selector) => document.querySelector(selector);
const dom = {
  camera: $("#camera"),
  canvas: $("#landmarks"),
  cameraStage: $("#camera-stage"),
  cameraState: $("#camera-state"),
  cameraStateText: $("#camera-state-text"),
  cameraTip: $("#camera-tip"),
  start: $("#start-camera"),
  pause: $("#pause-camera"),
  flip: $("#flip-camera"),
  speak: $("#speak-result"),
  copy: $("#copy-result"),
  clear: $("#clear-result"),
  result: $("#translation-result"),
  source: $("#source-label"),
  confidence: $("#confidence"),
  progress: $("#progress-fill"),
  readingStatus: $("#reading-status"),
  browserNote: $("#browser-note"),
  installTop: $("#install-button"),
  installBottom: $("#install-button-bottom"),
  guideDialog: $("#guide-dialog"),
  demoCodeList: $("#demo-code-list"),
  essentialsDialog: $("#essentials-dialog"),
  installDialog: $("#install-dialog"),
  phraseDialog: $("#phrase-dialog"),
  communityDialog: $("#community-dialog"),
  guideOpeners: [$("#open-guide"), $("#open-guide-footer")],
  essentialOpeners: [$("#open-essentials"), $("#open-essentials-footer")],
  essentialPhraseList: $("#essential-phrase-list"),
  phraseOpeners: [$("#open-phrase-trainer"), $("#open-phrase-trainer-footer")],
  communityOpeners: [$("#open-community-trainer"), $("#open-community-trainer-footer")],
  guideStart: $("#guide-start"),
  modeGestures: $("#mode-gestures"),
  modePhrases: $("#mode-phrases"),
  modeNote: $("#mode-note"),
  phraseLibraryStatus: $("#phrase-library-status"),
  cameraModeLabel: $("#camera-mode-label"),
  cameraHeading: $("#camera-heading"),
  recognitionBadge: $("#recognition-badge"),
  trainingOverlay: $("#training-overlay"),
  trainerPhraseName: $("#trainer-phrase-name"),
  trainerStatus: $("#trainer-status"),
  startPhraseSample: $("#start-phrase-sample"),
  cancelPhraseTraining: $("#cancel-phrase-training"),
  phraseTrainingList: $("#phrase-training-list"),
  speakerName: $("#speaker-name"),
  saveSpeakerName: $("#save-speaker-name"),
  exportPhrases: $("#export-phrases"),
  importPhrases: $("#import-phrases"),
  resetPhrases: $("#reset-phrases"),
  communitySentence: $("#community-sentence"),
  communityContributor: $("#community-contributor"),
  saveCommunityContributor: $("#save-community-contributor"),
  communityConsent: $("#community-consent"),
  addCommunityPhrase: $("#add-community-phrase"),
  syncCommunityPhrases: $("#sync-community-phrases"),
  communityPhraseList: $("#community-phrase-list"),
  communityStatus: $("#community-status")
};

class StableRecognitionGate {
  constructor() {
    this.candidate = null;
    this.matches = 0;
    this.confidenceTotal = 0;
    this.lastCommitted = null;
    this.lastCommitAt = 0;
  }

  offer(label, confidence, now) {
    if (confidence < MIN_CONFIDENCE) {
      this.resetCandidate();
      return { accepted: false, progress: 0, required: REQUIRED_MATCHES, confidence: 0 };
    }

    if (label !== this.candidate) {
      this.candidate = label;
      this.matches = 0;
      this.confidenceTotal = 0;
    }

    this.matches += 1;
    this.confidenceTotal += confidence;
    const average = this.confidenceTotal / this.matches;

    if (this.matches < REQUIRED_MATCHES) {
      return { accepted: false, progress: this.matches, required: REQUIRED_MATCHES, confidence: average };
    }

    const isCoolingDown = label === this.lastCommitted && now - this.lastCommitAt < REPEAT_COOLDOWN_MS;
    if (isCoolingDown) {
      return { accepted: false, progress: REQUIRED_MATCHES, required: REQUIRED_MATCHES, confidence: average };
    }

    this.lastCommitted = label;
    this.lastCommitAt = now;
    this.resetCandidate();
    return { accepted: true, progress: REQUIRED_MATCHES, required: REQUIRED_MATCHES, confidence: average };
  }

  clear() {
    this.resetCandidate();
  }

  resetCandidate() {
    this.candidate = null;
    this.matches = 0;
    this.confidenceTotal = 0;
  }
}

const gate = new StableRecognitionGate();
let recognizer = null;
let visionModule = null;
let stream = null;
let animationFrame = null;
let cameraActive = false;
let inferenceBusy = false;
let lastInferenceAt = 0;
let currentPhrase = "";
let facingMode = "environment";
let deferredInstallPrompt = null;
let recognitionMode = "gestures";
let phraseStore = loadPhraseStore();
let activeTrainingPhraseId = null;
let phraseTrainingPhase = "idle";
let phraseTrainingFrames = [];
let phraseCapture = null;
let phraseCountdownEndsAt = 0;
let phraseRecordingEndsAt = 0;
let phraseTrainingTimer = null;
let phraseSession = null;
let phraseIgnoreUntil = 0;
let demoCodeFirstLabel = "";
let demoCodeFirstAt = 0;
let demoCodeIgnoreUntil = 0;

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/i.test(ua);
const isSafari = isIOS && /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

function setCameraState(text, mode = "idle") {
  dom.cameraStateText.textContent = text;
  dom.cameraState.classList.toggle("live", mode === "live");
  dom.cameraState.classList.toggle("error", mode === "error");
}

function setProgress(progress, required = REQUIRED_MATCHES) {
  dom.progress.style.width = `${Math.min(100, (progress / required) * 100)}%`;
}

function setConfidence(text, confirmed = false) {
  dom.confidence.textContent = text;
  dom.confidence.classList.toggle("confirmed", confirmed);
}

function setControls(enabled) {
  dom.pause.disabled = !enabled;
  dom.flip.disabled = !enabled;
  dom.speak.disabled = !currentPhrase;
  dom.copy.disabled = !currentPhrase;
  dom.clear.disabled = !enabled && !currentPhrase;
}

function resetDemoCode() {
  demoCodeFirstLabel = "";
  demoCodeFirstAt = 0;
  gate.clear();
}

function gestureLabel(label) {
  return LEXICON[label]?.label || "supported pose";
}

function renderDemoCodeGuide() {
  if (!dom.demoCodeList) return;
  dom.demoCodeList.replaceChildren();
  DEMO_CODEBOOK.forEach((entry, index) => {
    const article = document.createElement("article");
    const code = document.createElement("span");
    code.className = "demo-code-symbols";
    code.textContent = entry.steps.map((step) => LEXICON[step]?.symbol || "✦").join(" → ");
    const copy = document.createElement("div");
    const phrase = document.createElement("strong");
    phrase.textContent = entry.english;
    const directions = document.createElement("small");
    directions.textContent = `${String(index + 1).padStart(2, "0")} · ${entry.steps.map(gestureLabel).join(" → ")}`;
    copy.append(phrase, directions);
    article.append(code, copy);
    dom.demoCodeList.append(article);
  });
}

function selectEssentialPhrase(phrase) {
  currentPhrase = phrase;
  dom.result.textContent = phrase;
  dom.result.classList.add("committed");
  dom.source.textContent = "Selected from the 20 default quick phrases · not camera recognition.";
  dom.readingStatus.textContent = "Phrase card ready. You can speak, copy, or show this English message.";
  setConfidence("PHRASE CARD", true);
  setProgress(0);
  setControls(cameraActive);
  dom.speak.disabled = false;
  dom.copy.disabled = false;
  dom.clear.disabled = false;
  dom.essentialsDialog?.close();
  document.querySelector("#camera-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderEssentialPhrases() {
  if (!dom.essentialPhraseList) return;
  dom.essentialPhraseList.replaceChildren();
  ESSENTIAL_PHRASES.forEach((phrase, index) => {
    const button = document.createElement("button");
    button.className = "essential-phrase";
    button.type = "button";
    button.innerHTML = `<span class="essential-phrase-number">${String(index + 1).padStart(2, "0")}</span><strong></strong>`;
    button.querySelector("strong").textContent = phrase;
    button.addEventListener("click", () => selectEssentialPhrase(phrase));
    dom.essentialPhraseList.append(button);
  });
}

function emptyPhraseStore() {
  return { version: 3, profile: { speakerName: "", contributorId: "" }, samples: {}, communityPhrases: [] };
}

function loadPhraseStore() {
  try {
    const raw = window.localStorage.getItem(PHRASE_STORE_KEY)
      || window.localStorage.getItem(LEGACY_PHRASE_STORE_KEY);
    const store = sanitisePhraseStore(raw ? JSON.parse(raw) : emptyPhraseStore());
    if (raw) window.localStorage.setItem(PHRASE_STORE_KEY, JSON.stringify(store));
    return store;
  } catch {
    return emptyPhraseStore();
  }
}

function persistPhraseStore() {
  try {
    window.localStorage.setItem(PHRASE_STORE_KEY, JSON.stringify(phraseStore));
    return true;
  } catch {
    return false;
  }
}

function phraseById(id) {
  return findPhrase(phraseStore, id);
}

function phraseSampleCount(id) {
  return Array.isArray(phraseStore.samples?.[id]) ? phraseStore.samples[id].length : 0;
}

function readyPhraseCount() {
  return readyPhraseEntries(phraseStore).length;
}

function setTrainerStatus(text) {
  dom.trainerStatus.textContent = text;
}

function updateModeInterface() {
  const phraseMode = recognitionMode === "phrases";
  const readyCount = readyPhraseCount();
  dom.modeGestures.classList.toggle("active", !phraseMode);
  dom.modePhrases.classList.toggle("active", phraseMode);
  dom.modeGestures.setAttribute("aria-pressed", String(!phraseMode));
  dom.modePhrases.setAttribute("aria-pressed", String(phraseMode));
  dom.cameraModeLabel.textContent = phraseMode ? "LIVE CAMERA · TRAINED PHRASES" : "LIVE CAMERA · 20 DEMO CODES";
  dom.cameraHeading.textContent = phraseMode ? "Sign one trained phrase, then lower your hands" : "Show a two-pose demo code";
  dom.recognitionBadge.textContent = phraseMode ? "TRAINED PHRASE" : "20 DEMO CODES";
  dom.modeNote.textContent = phraseMode
    ? "Phrase mode compares a finished sign with phrases trained on this phone and any human-reviewed community phrases. Lower your hands after signing so it knows the phrase is finished."
    : "Demo Codes maps two generic hand poses to one of 20 documented project prompts. It is not International Sign. Phrase mode learns samples recorded by the signer on this phone.";
  dom.phraseLibraryStatus.textContent = readyCount
    ? `Phrase Trainer: ${readyCount} of ${PHRASE_LIBRARY.length} phrases ready on this device.`
    : `Phrase Trainer: no phrase is ready yet. Record ${REQUIRED_PHRASE_SAMPLES} samples for each phrase you want to present.`;
}

function renderPhraseTrainingList() {
  if (!dom.phraseTrainingList) return;
  dom.phraseTrainingList.replaceChildren();

  phraseCatalog(phraseStore).forEach((phrase) => {
    const sampleCount = phraseSampleCount(phrase.id);
    const ready = sampleCount >= REQUIRED_PHRASE_SAMPLES;
    const item = document.createElement("article");
    item.className = `phrase-training-item${ready ? " ready" : ""}`;

    const copy = document.createElement("div");
    copy.className = "phrase-training-copy";
    const title = document.createElement("strong");
    title.textContent = phraseOutput(phrase, phraseStore);
    const details = document.createElement("span");
    if (phrase.source === "community") {
      const quality = phrase.technicalQC;
      details.textContent = quality?.communityReady
        ? "Review-ready · qualified IS reviewer approval required"
        : quality?.passed
          ? "Local QC passed · add two more contributor codes"
          : `${sampleCount}/${COMMUNITY_REVIEW_MIN_SAMPLES} samples · community candidate`;
    } else {
      details.textContent = ready
        ? `${sampleCount} samples · ready to test`
        : `${sampleCount}/${REQUIRED_PHRASE_SAMPLES} clear samples`;
    }
    copy.append(title, details);

    const action = document.createElement("button");
    action.className = "control-button train-phrase-button";
    action.type = "button";
    action.textContent = ready ? "Add sample" : "Train";
    action.addEventListener("click", () => void beginPhraseTraining(phrase.id));
    item.append(copy, action);
    dom.phraseTrainingList.append(item);
  });
}

function currentContributorCode() {
  return dom.communityContributor?.value.replace(/\s+/g, " ").trim().slice(0, 40) || "";
}

function saveCommunityContributor({ announce = true } = {}) {
  const contributorId = currentContributorCode();
  if (!contributorId) {
    if (announce) dom.communityStatus.textContent = "Use a short, non-personal code such as signer-b before the next recording.";
    return "";
  }
  phraseStore.profile.contributorId = contributorId;
  if (!persistPhraseStore()) {
    if (announce) dom.communityStatus.textContent = "This phone could not save the contributor code. Free some browser storage and try again.";
    return "";
  }
  if (announce) dom.communityStatus.textContent = `${contributorId} will be attached only to the next recorded samples on this phone.`;
  return contributorId;
}

function communityStatusText(phrase) {
  const quality = phrase.technicalQC;
  if (phrase.reviewState === "approved" && phrase.internationalSignStatus === "reviewed") {
    return "International Sign reviewed · synced for recognition";
  }
  if (phrase.serverProposalId) return "Submitted to the review queue · waiting for qualified IS reviewers";
  if (quality?.communityReady) return "Review-ready · technical QC passed with three contributors";
  if (quality?.passed) {
    return `Local technical QC passed · ${quality.sampleCount}/${COMMUNITY_REVIEW_MIN_SAMPLES} samples from ${quality.contributorCount}/${COMMUNITY_REVIEW_MIN_CONTRIBUTORS} contributors`;
  }
  if (quality?.sampleCount >= REQUIRED_PHRASE_SAMPLES) return "Technical QC needs clearer or more consistent samples";
  return "Draft · record clear samples before review";
}

function communityCandidate(id) {
  return phraseStore.communityPhrases?.find((item) => item.id === id) || null;
}

function renderCommunityPhraseList() {
  if (!dom.communityPhraseList) return;
  dom.communityPhraseList.replaceChildren();
  const candidates = phraseCatalog(phraseStore).filter((phrase) => phrase.source === "community");
  if (!candidates.length) {
    const empty = document.createElement("p");
    empty.className = "community-empty";
    empty.textContent = "No community candidate yet. Add an English sentence, then collect clear samples.";
    dom.communityPhraseList.append(empty);
    return;
  }

  candidates.forEach((phrase) => {
    const item = document.createElement("article");
    item.className = "community-phrase-item";
    const copy = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = phrase.english;
    const status = document.createElement("span");
    status.textContent = communityStatusText(phrase);
    copy.append(title, status);

    const actions = document.createElement("div");
    actions.className = "community-item-actions";
    const record = document.createElement("button");
    record.className = "control-button train-phrase-button";
    record.type = "button";
    record.textContent = "Record";
    record.addEventListener("click", () => void beginPhraseTraining(phrase.id));
    const exportButton = document.createElement("button");
    exportButton.className = "control-button train-phrase-button";
    exportButton.type = "button";
    exportButton.textContent = "Review file";
    exportButton.addEventListener("click", () => exportCommunityCandidate(phrase.id));
    const submit = document.createElement("button");
    submit.className = "control-button train-phrase-button";
    submit.type = "button";
    const candidate = communityCandidate(phrase.id);
    const reviewReady = Boolean(phrase.technicalQC?.communityReady && candidate?.consentVersion);
    submit.disabled = Boolean(phrase.serverProposalId || phrase.reviewState === "approved" || !reviewReady);
    submit.textContent = phrase.reviewState === "approved"
      ? "Reviewed"
      : phrase.serverProposalId
        ? "Submitted"
        : reviewReady
          ? "Submit review"
          : "Need 3 signers";
    submit.addEventListener("click", () => void submitCommunityCandidate(phrase.id));
    actions.append(record, exportButton, submit);
    item.append(copy, actions);
    dom.communityPhraseList.append(item);
  });
}

function communityId() {
  if (window.crypto?.randomUUID) return `community-${window.crypto.randomUUID().replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
  return `community-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function addCommunityPhrase() {
  const english = dom.communitySentence.value.replace(/\s+/g, " ").trim().slice(0, 96);
  const contributorId = saveCommunityContributor({ announce: false });
  if (english.length < 2) {
    dom.communityStatus.textContent = "Enter a short English sentence first.";
    return;
  }
  if (!contributorId) {
    dom.communityStatus.textContent = "Use a non-personal contributor code such as signer-a before recording.";
    return;
  }
  if (!dom.communityConsent.checked) {
    dom.communityStatus.textContent = "Tick the consent box before saving a landmark-template candidate.";
    return;
  }
  const duplicate = phraseCatalog(phraseStore).some((phrase) => phrase.source === "community"
    && phrase.english.toLocaleLowerCase() === english.toLocaleLowerCase());
  if (duplicate) {
    dom.communityStatus.textContent = "This English sentence is already a community candidate on this device.";
    return;
  }
  phraseStore.profile.contributorId = contributorId;
  phraseStore.communityPhrases = [
    ...(Array.isArray(phraseStore.communityPhrases) ? phraseStore.communityPhrases : []),
    {
      id: communityId(),
      english,
      reviewState: "pending_review",
      internationalSignStatus: "human_review_required",
      createdAt: Date.now(),
      technicalQC: null,
      consentVersion: "gestura-landmark-consent-v1",
      consentAt: Date.now()
    }
  ];
  if (!persistPhraseStore()) {
    dom.communityStatus.textContent = "This phone could not save the candidate. Free some browser storage and try again.";
    return;
  }
  const candidate = phraseStore.communityPhrases[phraseStore.communityPhrases.length - 1];
  dom.communitySentence.value = "";
  dom.communityStatus.textContent = "Candidate added. Collect at least three clear samples from each of three contributor codes before submitting it for review.";
  refreshPhraseUI();
  void beginPhraseTraining(candidate.id);
}

function exportCommunityCandidate(id) {
  const phrase = phraseById(id);
  if (!phrase || phrase.source !== "community") return;
  const candidate = communityCandidate(id);
  if (!candidate?.consentVersion) {
    dom.communityStatus.textContent = "Consent is required before creating a review file.";
    return;
  }
  const payload = {
    format: "gestura-community-candidate-v1",
    exportedAt: new Date().toISOString(),
    phrase,
    samples: phraseStore.samples?.[id] || [],
    notice: "Technical QC does not verify International Sign. A qualified IS/Deaf reviewer must verify the live/reference sign and English meaning before approval."
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `gestura-is-review-${id}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  dom.communityStatus.textContent = "Review file downloaded. Show the actual sign to the reviewer as well—landmark data alone cannot prove International Sign.";
}

function safeRemoteTemplate(sample) {
  const packed = sample?.packed;
  return Boolean(packed && packed.format === "gestura-q8-landmarks-v1"
    && packed.frames === 28 && packed.features === 134
    && typeof packed.data === "string" && packed.data.length <= 6000);
}

async function submitCommunityCandidate(id) {
  const phrase = phraseById(id);
  const candidate = communityCandidate(id);
  if (!phrase || !candidate) return;
  if (!candidate.consentVersion) {
    dom.communityStatus.textContent = "Consent is required before submitting landmark templates for review.";
    return;
  }
  const templates = phraseStore.samples?.[id] || [];
  const technicalQC = assessTrainingSamples(templates);
  candidate.technicalQC = technicalQC;
  if (!technicalQC.communityReady) {
    persistPhraseStore();
    refreshPhraseUI();
    dom.communityStatus.textContent = "Before shared review: collect at least three clear samples from each of three contributor codes.";
    return;
  }
  if (!persistPhraseStore()) {
    dom.communityStatus.textContent = "This phone could not prepare the review submission. Free browser storage and try again.";
    return;
  }

  dom.communityStatus.textContent = "Submitting compact landmark templates to the review queue…";
  try {
    const response = await fetch(`${COMMUNITY_API_ROOT}/proposals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        clientPhraseId: phrase.id,
        english: phrase.english,
        templates,
        technicalQC,
        consent: true,
        contributorCodes: technicalQC.contributorIds
      })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      dom.communityStatus.textContent = response.status === 404
        ? "The review server is not installed on this address yet. Deploy the Gestura Community Worker package first."
        : payload.error || "The review queue could not accept this candidate yet.";
      return;
    }
    candidate.serverProposalId = payload.id || "submitted";
    candidate.serverStatus = payload.status || "pending_review";
    candidate.submittedAt = new Date().toISOString();
    candidate.reviewState = "pending_review";
    if (!persistPhraseStore()) throw new Error("storage");
    refreshPhraseUI();
    dom.communityStatus.textContent = "Submitted. Technical QC is not an International Sign decision—two qualified reviewers must still approve it.";
  } catch {
    dom.communityStatus.textContent = "Could not reach the review queue. Check the public connection and try again.";
  }
}

async function syncApprovedCommunityLexicon({ announce = false } = {}) {
  try {
    const response = await fetch(`${COMMUNITY_API_ROOT}/lexicon`, { cache: "no-store" });
    if (!response.ok) {
      if (announce) dom.communityStatus.textContent = "No community registry is installed on this address yet.";
      return false;
    }
    const payload = await response.json();
    const remotePhrases = Array.isArray(payload?.phrases) ? payload.phrases : [];
    let changed = false;
    remotePhrases.forEach((remote) => {
      const id = typeof remote?.id === "string" ? remote.id : "";
      const english = typeof remote?.english === "string" ? remote.english.replace(/\s+/g, " ").trim().slice(0, 96) : "";
      const templates = Array.isArray(remote?.templates) ? remote.templates : [];
      if (!/^community-[a-z0-9-]{6,64}$/.test(id) || english.length < 2 || templates.length < REQUIRED_PHRASE_SAMPLES
        || templates.length > 18 || !templates.every(safeRemoteTemplate)) return;
      const existingIndex = phraseStore.communityPhrases.findIndex((item) => item.id === id);
      const previous = existingIndex >= 0 ? phraseStore.communityPhrases[existingIndex] : {};
      const next = {
        ...previous,
        id,
        english,
        reviewState: "approved",
        internationalSignStatus: "reviewed",
        reviewer: "Qualified International Sign review",
        technicalQC: remote.technicalQC && typeof remote.technicalQC === "object" ? remote.technicalQC : previous.technicalQC || null,
        serverStatus: "approved",
        submittedAt: remote.approvedAt || previous.submittedAt || ""
      };
      if (JSON.stringify(previous) !== JSON.stringify(next)) {
        if (existingIndex >= 0) phraseStore.communityPhrases[existingIndex] = next;
        else phraseStore.communityPhrases.push(next);
        changed = true;
      }
      if (JSON.stringify(phraseStore.samples?.[id] || []) !== JSON.stringify(templates)) {
        phraseStore.samples[id] = templates;
        changed = true;
      }
    });
    if (changed) {
      phraseStore = sanitisePhraseStore(phraseStore);
      if (!persistPhraseStore()) throw new Error("storage");
      refreshPhraseUI();
    }
    if (announce) {
      dom.communityStatus.textContent = remotePhrases.length
        ? `${remotePhrases.length} reviewed community phrase${remotePhrases.length === 1 ? "" : "s"} refreshed on this device.`
        : "The community registry has no reviewed phrases yet.";
    }
    return true;
  } catch {
    if (announce) dom.communityStatus.textContent = "Could not refresh reviewed community signs right now.";
    return false;
  }
}

function refreshPhraseUI() {
  dom.speakerName.value = phraseStore.profile?.speakerName || "";
  if (dom.communityContributor) dom.communityContributor.value = phraseStore.profile?.contributorId || "";
  renderPhraseTrainingList();
  updateModeInterface();
  renderCommunityPhraseList();
}

function setRecognitionMode(mode) {
  if (activeTrainingPhraseId) {
    resetTrainingTimer();
    activeTrainingPhraseId = null;
    phraseTrainingPhase = "idle";
    phraseTrainingFrames = [];
    phraseCapture = null;
    hideTrainingOverlay();
  }
  recognitionMode = mode === "phrases" ? "phrases" : "gestures";
  phraseSession = null;
  phraseIgnoreUntil = 0;
  demoCodeIgnoreUntil = 0;
  resetDemoCode();
  clearResult();
  updateModeInterface();

  if (cameraActive && recognitionMode === "phrases" && !readyPhraseCount()) {
    dom.readingStatus.textContent = "No phrase has three samples yet. Open Phrase Trainer to teach this device a phrase.";
    dom.source.textContent = "Phrase templates stay on this device.";
  }
}

function resetTrainingTimer() {
  if (phraseTrainingTimer) {
    window.clearTimeout(phraseTrainingTimer);
    phraseTrainingTimer = null;
  }
}

function beginCaptureStats() {
  phraseCapture = {
    startedAt: performance.now(),
    totalFrames: 0,
    visibleFrames: 0,
    lastVisibleAt: null,
    maxNoHandGapMs: 0,
    handScaleTotal: 0,
    handScaleCount: 0
  };
}

function observeCaptureFrame(frame, now) {
  if (!phraseCapture) return;
  phraseCapture.totalFrames += 1;
  const details = phraseFrameDetails(frame);
  if (details.handCount) {
    if (phraseCapture.lastVisibleAt !== null) {
      phraseCapture.maxNoHandGapMs = Math.max(phraseCapture.maxNoHandGapMs, now - phraseCapture.lastVisibleAt);
    }
    phraseCapture.visibleFrames += 1;
    phraseCapture.lastVisibleAt = now;
    phraseCapture.handScaleTotal += details.meanHandScale;
    phraseCapture.handScaleCount += 1;
  } else if (phraseCapture.lastVisibleAt !== null) {
    phraseCapture.maxNoHandGapMs = Math.max(phraseCapture.maxNoHandGapMs, now - phraseCapture.lastVisibleAt);
  }
}

function finishCaptureStats(now) {
  const capture = phraseCapture;
  phraseCapture = null;
  if (!capture) return null;
  if (capture.lastVisibleAt !== null) {
    capture.maxNoHandGapMs = Math.max(capture.maxNoHandGapMs, now - capture.lastVisibleAt);
  }
  return {
    totalFrames: capture.totalFrames,
    visibleFrames: capture.visibleFrames,
    durationMs: Math.round(now - capture.startedAt),
    maxNoHandGapMs: Math.round(capture.maxNoHandGapMs),
    meanHandScale: capture.handScaleCount ? capture.handScaleTotal / capture.handScaleCount : 0,
    contributorId: phraseStore.profile?.contributorId || ""
  };
}

function showTrainingOverlay(phrase) {
  if (!phrase) return;
  dom.trainingOverlay.hidden = false;
  dom.trainerPhraseName.textContent = phraseOutput(phrase, phraseStore);
  dom.startPhraseSample.disabled = !cameraActive || phraseTrainingPhase !== "idle";
}

function hideTrainingOverlay() {
  dom.trainingOverlay.hidden = true;
}

async function beginPhraseTraining(id) {
  const phrase = phraseById(id);
  if (!phrase) return;
  resetTrainingTimer();
  activeTrainingPhraseId = phrase.id;
  phraseTrainingPhase = "idle";
  phraseTrainingFrames = [];
  phraseSession = null;
  recognitionMode = "phrases";
  if (dom.phraseDialog.open) dom.phraseDialog.close();
  if (dom.communityDialog.open) dom.communityDialog.close();
  updateModeInterface();
  showTrainingOverlay(phrase);
  setTrainerStatus(`${phraseSampleCount(phrase.id)}/${REQUIRED_PHRASE_SAMPLES} samples saved. Keep the same signer and camera, then tap Record sample.`);
  if (!cameraActive) {
    await startCamera();
  }
  showTrainingOverlay(phrase);
}

function cancelPhraseTraining() {
  resetTrainingTimer();
  activeTrainingPhraseId = null;
  phraseTrainingPhase = "idle";
  phraseTrainingFrames = [];
  phraseCapture = null;
  hideTrainingOverlay();
  renderPhraseTrainingList();
  openDialog(dom.phraseDialog);
}

function beginPhraseCountdown() {
  if (!cameraActive || !activeTrainingPhraseId || phraseTrainingPhase !== "idle") return;
  phraseTrainingPhase = "countdown";
  phraseCountdownEndsAt = performance.now() + PHRASE_COUNTDOWN_MS;
  dom.startPhraseSample.disabled = true;
  runPhraseCountdown();
}

function runPhraseCountdown() {
  if (phraseTrainingPhase !== "countdown") return;
  const remaining = Math.max(0, Math.ceil((phraseCountdownEndsAt - performance.now()) / 1000));
  if (!remaining) {
    phraseTrainingPhase = "recording";
    phraseTrainingFrames = [];
    beginCaptureStats();
    phraseRecordingEndsAt = performance.now() + PHRASE_SAMPLE_DURATION_MS;
    setTrainerStatus("SIGN NOW · show the complete phrase once during the next four seconds.");
    return;
  }
  setTrainerStatus(`Get ready… ${remaining}. Keep your hands relaxed, then sign once.`);
  phraseTrainingTimer = window.setTimeout(runPhraseCountdown, 120);
}

function savePhraseSample() {
  const phrase = phraseById(activeTrainingPhraseId);
  const capturedFrames = phraseTrainingFrames;
  const frames = resampleSequence(capturedFrames);
  const capture = finishCaptureStats(performance.now());
  phraseTrainingPhase = "idle";
  phraseTrainingFrames = [];
  if (!phrase || frames.length === 0 || capturedFrames.length < MIN_SEQUENCE_FRAMES) {
    setTrainerStatus(`Not enough clear hand frames. Keep both signing hands inside the guide and record again.`);
    dom.startPhraseSample.disabled = !cameraActive;
    return;
  }

  const samples = Array.isArray(phraseStore.samples[phrase.id]) ? phraseStore.samples[phrase.id] : [];
  try {
    const maxSamples = phrase.source === "community" ? 18 : 6;
    phraseStore.samples[phrase.id] = [...samples, makeStoredPhraseSample(frames, Date.now(), capture)].slice(-maxSamples);
  } catch {
    setTrainerStatus("This sample could not be prepared. Please keep a hand visible and record it again.");
    dom.startPhraseSample.disabled = !cameraActive;
    return;
  }
  const count = phraseSampleCount(phrase.id);
  if (phrase.source === "community") {
    const candidate = phraseStore.communityPhrases?.find((item) => item.id === phrase.id);
    if (candidate) candidate.technicalQC = assessTrainingSamples(phraseStore.samples[phrase.id]);
  }
  if (!persistPhraseStore()) {
    setTrainerStatus("This browser could not save the sample. Free some browser storage, then record again.");
    return;
  }
  const communityQuality = phrase.source === "community"
    ? phraseStore.communityPhrases?.find((item) => item.id === phrase.id)?.technicalQC
    : null;
  setTrainerStatus(phrase.source === "community" && count >= REQUIRED_PHRASE_SAMPLES
    ? (communityQuality?.communityReady
      ? "Review-ready: three contributors and technical QC passed. Submit it for qualified International Sign review."
      : communityQuality?.passed
        ? "Local technical QC passed. Add samples from two more contributor codes before shared review."
        : `Technical quality needs improvement. ${communityQuality?.reasons?.[0] || "Record clearer samples."}`)
    : count >= REQUIRED_PHRASE_SAMPLES
      ? `${count} samples saved. This phrase is ready—choose Trained phrases to test it.`
      : `Sample ${count} saved. Record ${REQUIRED_PHRASE_SAMPLES - count} more at a natural speed.`);
  dom.startPhraseSample.disabled = !cameraActive;
  refreshPhraseUI();
}

function consumePhraseTrainingFrame(result, now) {
  if (phraseTrainingPhase !== "recording") return;
  const frame = makePhraseFrame(result.landmarks || []);
  observeCaptureFrame(frame, now);
  if (hasVisibleHands(frame)) phraseTrainingFrames.push(frame);
  if (now >= phraseRecordingEndsAt) savePhraseSample();
}

function finishPhraseSession(now) {
  const completedSession = phraseSession;
  phraseSession = null;
  phraseIgnoreUntil = now + PHRASE_REPEAT_COOLDOWN_MS;
  if (!completedSession || completedSession.frames.length < MIN_SEQUENCE_FRAMES) {
    dom.readingStatus.textContent = "I need a longer clear phrase. Please sign once, then lower both hands.";
    setProgress(0);
    return;
  }

  const result = matchPhraseSequence(completedSession.frames, phraseStore);
  if (!result.accepted) {
    currentPhrase = "";
    dom.result.textContent = "Not sure — please repeat";
    dom.result.classList.remove("committed");
    dom.source.textContent = result.reason === "ambiguous"
      ? "This looked close to more than one trained phrase. Record clearer samples or repeat it."
      : "No confident match. Only trained phrases can be translated.";
    dom.readingStatus.textContent = "Try the same phrase once more, then lower both hands out of view.";
    setConfidence("NOT SURE");
    setProgress(0);
    setControls(true);
    return;
  }

  currentPhrase = phraseOutput(result.phrase, phraseStore);
  dom.result.textContent = currentPhrase;
  dom.result.classList.add("committed");
  dom.source.textContent = result.phrase.source === "community"
    ? `Matched the reviewed community phrase from ${phraseSampleCount(result.phrase.id)} approved templates.`
    : `Matched the ${result.phrase.short} phrase from ${phraseSampleCount(result.phrase.id)} local samples.`;
  dom.readingStatus.textContent = "Confident phrase match shown. Sign another phrase when you are ready.";
  setConfidence(`${Math.round(result.confidence * 100)}%`, true);
  setProgress(REQUIRED_MATCHES);
  setControls(true);
}

function consumePhraseRecognition(result, now) {
  const readyCount = readyPhraseCount();
  if (!readyCount) {
    currentPhrase = "";
    dom.result.textContent = "Train a phrase first";
    dom.result.classList.remove("committed");
    dom.source.textContent = "Open Phrase Trainer and record three samples for a phrase.";
    dom.readingStatus.textContent = "No local phrase templates are ready on this device.";
    setConfidence("TRAIN ME");
    setProgress(0);
    return;
  }

  const frame = makePhraseFrame(result.landmarks || []);
  const handsVisible = hasVisibleHands(frame);
  if (now < phraseIgnoreUntil) {
    if (!handsVisible) phraseIgnoreUntil = 0;
    return;
  }

  if (handsVisible) {
    if (!phraseSession) phraseSession = { frames: [], startedAt: now, lastHandAt: now };
    phraseSession.frames.push(frame);
    phraseSession.lastHandAt = now;
    const elapsed = now - phraseSession.startedAt;
    dom.readingStatus.textContent = `Reading your phrase… ${Math.min(6.5, elapsed / 1000).toFixed(1)}s · lower both hands when finished.`;
    dom.source.textContent = "Comparing with local phrases and any downloaded reviewed community phrases.";
    setConfidence("READING");
    setProgress(Math.min(REQUIRED_MATCHES - 1, Math.max(1, Math.round((elapsed / PHRASE_MAX_SESSION_MS) * REQUIRED_MATCHES))));
    if (elapsed >= PHRASE_MAX_SESSION_MS) finishPhraseSession(now);
    return;
  }

  if (phraseSession && now - phraseSession.lastHandAt >= PHRASE_FINISH_DELAY_MS) {
    finishPhraseSession(now);
  } else if (!phraseSession && !currentPhrase) {
    dom.result.textContent = "Ready for a trained phrase";
    dom.result.classList.remove("committed");
    dom.source.textContent = `${readyCount} trained phrase${readyCount === 1 ? "" : "s"} ready on this device.`;
    dom.readingStatus.textContent = "Sign one trained phrase, then lower both hands out of the camera frame.";
    setConfidence("WAITING");
    setProgress(0);
  }
}

function exportPhraseBackup() {
  const backup = JSON.stringify(phraseStore, null, 2);
  const blob = new Blob([backup], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "gestura-phrase-trainer-backup.json";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function importPhraseBackup(event) {
  const [file] = event.target.files || [];
  event.target.value = "";
  if (!file || file.size > 3 * 1024 * 1024) return;
  try {
    const imported = sanitisePhraseStore(JSON.parse(await file.text()));
    phraseStore = imported;
    if (!persistPhraseStore()) throw new Error("storage");
    refreshPhraseUI();
    dom.phraseLibraryStatus.textContent = "Phrase Trainer backup imported on this device.";
  } catch {
    dom.phraseLibraryStatus.textContent = "That file was not a valid Gestura phrase-trainer backup.";
  }
}

function resetAllPhraseTemplates() {
  if (!window.confirm("Remove every trained phrase from this device? This cannot be undone unless you have downloaded a backup.")) return;
  phraseStore = emptyPhraseStore();
  persistPhraseStore();
  phraseSession = null;
  activeTrainingPhraseId = null;
  hideTrainingOverlay();
  refreshPhraseUI();
}

function initialiseBrowserHints() {
  if (isIOS && !isSafari) {
    dom.browserNote.textContent = "For camera and installation on iPhone, open this link in Safari.";
  } else if (isSafari) {
    dom.browserNote.textContent = "iPhone: use Safari · Share → Add to Home Screen";
  } else if (/Android/i.test(ua)) {
    dom.browserNote.textContent = "Android: open in Chrome · then install it from the browser menu";
  }

  if (isStandalone) {
    dom.installTop.hidden = true;
    dom.installBottom.textContent = "Installed on this device";
    dom.installBottom.disabled = true;
  }
}

async function importVisionModule() {
  if (visionModule) return visionModule;

  const moduleUrls = [VISION_BUNDLE_URL];
  let error;

  for (const url of moduleUrls) {
    try {
      const imported = await import(url);
      if (imported.FilesetResolver && imported.GestureRecognizer) {
        visionModule = imported;
        return visionModule;
      }
    } catch (caught) {
      error = caught;
    }
  }

  throw error || new Error("The vision library could not be loaded.");
}

async function loadRecognizer() {
  if (recognizer) return recognizer;

  setCameraState("Loading recognition model…");
  dom.readingStatus.textContent = "Preparing the on-device gesture model…";
  const { FilesetResolver, GestureRecognizer } = await importVisionModule();
  const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);

  recognizer = await GestureRecognizer.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: MODEL_URL,
      delegate: "CPU"
    },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.65,
    minHandPresenceConfidence: 0.65,
    minTrackingConfidence: 0.65,
    cannedGesturesClassifierOptions: {
      scoreThreshold: MIN_CONFIDENCE,
      maxResults: 1
    }
  });

  return recognizer;
}

function readableCameraError(error) {
  const name = error && error.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera permission was not allowed. Allow the camera in browser settings, then try again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No usable camera was found. Try the other camera or another device.";
  }
  if (name === "NotReadableError") {
    return "The camera is busy in another app. Close it there, then restart this camera.";
  }
  if (!window.isSecureContext) {
    return "Camera access needs the secure public link. Open Gestura from the QR code again.";
  }
  return "The camera or gesture model could not start. Check your connection and try again.";
}

async function startCamera() {
  document.querySelector("#camera-section").scrollIntoView({ behavior: "smooth", block: "start" });

  if (!navigator.mediaDevices?.getUserMedia) {
    setCameraState("Camera unsupported", "error");
    dom.readingStatus.textContent = "This browser does not provide camera access. Open the public link in Chrome or Safari.";
    return;
  }

  try {
    dom.start.disabled = true;
    setCameraState("Preparing camera…");
    dom.readingStatus.textContent = "Loading the gesture model…";
    await loadRecognizer();
    await stopCamera({ quiet: true });

    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 960 },
        height: { ideal: 720 }
      }
    });

    dom.camera.srcObject = stream;
    await dom.camera.play();
    cameraActive = true;
    dom.cameraStage.classList.add("camera-live");
    dom.cameraStage.classList.toggle("front-camera", facingMode === "user");
    dom.start.textContent = "Camera on";
    dom.pause.textContent = "Pause camera";
    dom.cameraTip.textContent = "Good light · first pose → second pose";
    setCameraState("Camera is live", "live");
    clearResult({ keepStatus: true });
    if (activeTrainingPhraseId) {
      const trainingPhrase = phraseById(activeTrainingPhraseId);
      showTrainingOverlay(trainingPhrase);
      setTrainerStatus(`${phraseSampleCount(activeTrainingPhraseId)}/${REQUIRED_PHRASE_SAMPLES} samples saved. Tap Record sample when the signer is ready.`);
    } else if (recognitionMode === "phrases") {
      dom.readingStatus.textContent = readyPhraseCount()
        ? "Sign one trained phrase, then lower both hands out of the camera frame."
        : "No phrase is trained yet. Open Phrase Trainer to record samples.";
    } else {
      dom.readingStatus.textContent = "Looking for a supported demo gesture…";
    }
    setControls(true);
    lastInferenceAt = 0;
    animationFrame = requestAnimationFrame(processVideo);
  } catch (error) {
    await stopCamera({ quiet: true });
    dom.start.textContent = "Restart camera";
    setCameraState("Camera needs attention", "error");
    dom.readingStatus.textContent = readableCameraError(error);
    dom.source.textContent = "Nothing was recorded.";
    setControls(false);
  } finally {
    dom.start.disabled = cameraActive;
  }
}

async function stopCamera({ quiet = false } = {}) {
  cameraActive = false;
  inferenceBusy = false;
  if (phraseTrainingPhase !== "idle") {
    resetTrainingTimer();
    phraseTrainingPhase = "idle";
    phraseTrainingFrames = [];
    phraseCapture = null;
    if (activeTrainingPhraseId && !quiet) setTrainerStatus("Camera paused. Restart the camera before recording a sample.");
  }
  phraseSession = null;
  if (animationFrame) {
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }
  dom.camera.pause();
  dom.camera.srcObject = null;
  clearLandmarks();
  dom.cameraStage.classList.remove("camera-live");
  dom.start.disabled = false;
  dom.start.textContent = "Open camera";
  dom.pause.textContent = "Pause camera";
  if (!quiet) {
    setCameraState("Camera is paused");
    dom.readingStatus.textContent = "Camera paused. Your video stream is off.";
  }
  setControls(false);
}

async function togglePause() {
  if (cameraActive) {
    await stopCamera();
    return;
  }
  await startCamera();
}

async function flipCamera() {
  facingMode = facingMode === "environment" ? "user" : "environment";
  if (cameraActive) {
    await startCamera();
  }
}

function processVideo(now) {
  animationFrame = requestAnimationFrame(processVideo);
  if (!cameraActive || inferenceBusy || dom.camera.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
  if (now - lastInferenceAt < INFERENCE_INTERVAL_MS) return;

  inferenceBusy = true;
  lastInferenceAt = now;
  try {
    const result = recognizer.recognizeForVideo(dom.camera, now);
    drawLandmarks(result.landmarks || []);
    if (activeTrainingPhraseId) {
      consumePhraseTrainingFrame(result, now);
    } else if (recognitionMode === "phrases") {
      consumePhraseRecognition(result, now);
    } else {
      consumeRecognition(result, now);
    }
  } catch (error) {
    setCameraState("Recognition interrupted", "error");
    dom.readingStatus.textContent = "Recognition paused. Restart the camera to try again.";
    void stopCamera({ quiet: true });
  } finally {
    inferenceBusy = false;
  }
}

function consumeRecognition(result, now) {
  if (demoCodeFirstLabel && now - demoCodeFirstAt > DEMO_CODE_WINDOW_MS) {
    resetDemoCode();
    currentPhrase = "";
  }
  if (now < demoCodeIgnoreUntil) return;
  const category = result.gestures?.[0]?.[0];
  const label = category?.categoryName;
  const score = category?.score || 0;
  const entry = LEXICON[label];

  if (!entry || score < MIN_CONFIDENCE) {
    gate.clear();
    setProgress(0);
    if (!currentPhrase) {
      dom.result.textContent = demoCodeFirstLabel ? "Now show the second pose" : "Listening…";
      dom.result.classList.remove("committed");
      dom.source.textContent = demoCodeFirstLabel
        ? `${gestureLabel(demoCodeFirstLabel)} accepted as step 1 of 2.`
        : "Show the first pose from a listed two-pose demo code.";
    }
    setConfidence("WAITING");
    dom.readingStatus.textContent = demoCodeFirstLabel
      ? "Now hold the second listed pose steady."
      : "Looking for the first pose of a documented demo code…";
    return;
  }

  const decision = gate.offer(label, score, now);
  setProgress(decision.progress, decision.required);

  if (!decision.accepted) {
    setConfidence(`${Math.round(decision.confidence * 100)}%`);
    dom.readingStatus.textContent = decision.progress >= REQUIRED_MATCHES
      ? "Reading complete — hold the pose briefly."
      : `Hold ${entry.label.toLowerCase()} steady · ${decision.progress}/${decision.required} clear frames`;
    return;
  }

  if (!demoCodeFirstLabel) {
    demoCodeFirstLabel = label;
    demoCodeFirstAt = now;
    currentPhrase = "";
    dom.result.textContent = "Now show the second pose";
    dom.result.classList.remove("committed");
    dom.source.textContent = `${entry.label} accepted as step 1 of 2.`;
    setConfidence("STEP 1 / 2", true);
    setProgress(0);
    dom.readingStatus.textContent = "Good. Show the second pose from the same demo code within six seconds.";
    setControls(cameraActive);
    return;
  }

  const code = demoCodeForSteps(demoCodeFirstLabel, label);
  const firstLabel = demoCodeFirstLabel;
  resetDemoCode();
  if (!code) {
    currentPhrase = "";
    dom.result.textContent = "Not a listed demo code";
    dom.result.classList.remove("committed");
    dom.source.textContent = `${gestureLabel(firstLabel)} → ${entry.label} is not in the 20-code guide.`;
    setConfidence("TRY AGAIN");
    setProgress(0);
    dom.readingStatus.textContent = "Choose one of the exact two-pose codes from the Demo Codes guide.";
    setControls(cameraActive);
    return;
  }

  currentPhrase = code.english;
  dom.result.textContent = code.english;
  dom.result.classList.add("committed");
  dom.source.textContent = `Demo code: ${gestureLabel(firstLabel)} → ${entry.label} · generic pose sequence`;
  setConfidence(`${Math.round(decision.confidence * 100)}%`, true);
  dom.readingStatus.textContent = "Demo result shown. You can speak, copy, or show another documented code.";
  setProgress(REQUIRED_MATCHES);
  setControls(true);
  demoCodeIgnoreUntil = now + REPEAT_COOLDOWN_MS;
}

function clearResult({ keepStatus = false } = {}) {
  currentPhrase = "";
  gate.clear();
  resetDemoCode();
  demoCodeIgnoreUntil = 0;
  phraseSession = null;
  const phraseMode = recognitionMode === "phrases";
  dom.result.textContent = cameraActive
    ? (phraseMode ? "Ready for a trained phrase" : "Ready for a demo code")
    : "Ready when you are";
  dom.result.classList.remove("committed");
  dom.source.textContent = cameraActive
    ? (phraseMode ? "Sign one trained phrase, then lower both hands." : "Show the first pose from a two-pose demo code.")
    : "Camera is off";
  setConfidence("WAITING");
  setProgress(0);
  if (!keepStatus) {
    dom.readingStatus.textContent = cameraActive
      ? (phraseMode ? "Sign one trained phrase, then lower both hands out of the camera frame." : "Looking for the first pose of a documented demo code…")
      : "Open the camera to begin.";
  }
  setControls(cameraActive);
}

function drawLandmarks(allLandmarks) {
  const rect = dom.canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const scale = window.devicePixelRatio || 1;
  const width = Math.floor(rect.width * scale);
  const height = Math.floor(rect.height * scale);
  if (dom.canvas.width !== width || dom.canvas.height !== height) {
    dom.canvas.width = width;
    dom.canvas.height = height;
  }

  const context = dom.canvas.getContext("2d");
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, rect.width, rect.height);

  allLandmarks.forEach((landmarks) => {
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "rgba(155, 246, 211, .84)";
    context.lineWidth = 2.25;
    HAND_CONNECTIONS.forEach(([from, to]) => {
      const start = landmarks[from];
      const end = landmarks[to];
      if (!start || !end) return;
      context.beginPath();
      context.moveTo(displayX(start.x, rect.width), start.y * rect.height);
      context.lineTo(displayX(end.x, rect.width), end.y * rect.height);
      context.stroke();
    });
    landmarks.forEach((point) => {
      context.beginPath();
      context.fillStyle = "#e7fff5";
      context.arc(displayX(point.x, rect.width), point.y * rect.height, 3.6, 0, Math.PI * 2);
      context.fill();
    });
  });
}

function displayX(x, width) {
  return (facingMode === "user" ? 1 - x : x) * width;
}

function clearLandmarks() {
  const context = dom.canvas.getContext("2d");
  context.clearRect(0, 0, dom.canvas.width, dom.canvas.height);
}

function speakResult() {
  if (!currentPhrase || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(currentPhrase);
  utterance.lang = "en-US";
  utterance.rate = 0.9;
  window.speechSynthesis.speak(utterance);
}

async function copyResult() {
  if (!currentPhrase) return;
  try {
    await navigator.clipboard.writeText(currentPhrase);
    dom.readingStatus.textContent = "Easy English copied to this device.";
  } catch {
    dom.readingStatus.textContent = "Copy was blocked by this browser. Select the text above instead.";
  }
}

function openDialog(dialog) {
  if (dialog?.showModal) dialog.showModal();
}

async function offerInstall() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === "accepted") {
      dom.installTop.hidden = true;
      dom.installBottom.textContent = "Installing…";
      dom.readingStatus.textContent = "Follow your browser’s final install step.";
    }
    deferredInstallPrompt = null;
    return;
  }
  openDialog(dom.installDialog);
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // The app can still run live even if a browser declines background caching.
    });
  }
  void syncApprovedCommunityLexicon();
}

dom.start.addEventListener("click", () => void startCamera());
dom.pause.addEventListener("click", () => void togglePause());
dom.flip.addEventListener("click", () => void flipCamera());
dom.speak.addEventListener("click", speakResult);
dom.copy.addEventListener("click", () => void copyResult());
dom.clear.addEventListener("click", () => clearResult());
dom.installTop.addEventListener("click", () => void offerInstall());
dom.installBottom.addEventListener("click", () => void offerInstall());
dom.guideOpeners.forEach((button) => button?.addEventListener("click", () => {
  renderDemoCodeGuide();
  openDialog(dom.guideDialog);
}));
dom.essentialOpeners.forEach((button) => button?.addEventListener("click", () => {
  renderEssentialPhrases();
  openDialog(dom.essentialsDialog);
}));
dom.phraseOpeners.forEach((button) => button?.addEventListener("click", () => {
  renderPhraseTrainingList();
  dom.speakerName.value = phraseStore.profile?.speakerName || "";
  openDialog(dom.phraseDialog);
}));
dom.communityOpeners.forEach((button) => button?.addEventListener("click", () => {
  dom.communityContributor.value = phraseStore.profile?.contributorId || "";
  renderCommunityPhraseList();
  dom.communityStatus.textContent = "Automated quality checks protect the data. A qualified International Sign reviewer must approve meaning before any public registry publish.";
  openDialog(dom.communityDialog);
}));
dom.modeGestures.addEventListener("click", () => setRecognitionMode("gestures"));
dom.modePhrases.addEventListener("click", () => setRecognitionMode("phrases"));
dom.startPhraseSample.addEventListener("click", beginPhraseCountdown);
dom.cancelPhraseTraining.addEventListener("click", cancelPhraseTraining);
dom.saveSpeakerName.addEventListener("click", () => {
  phraseStore.profile.speakerName = dom.speakerName.value.trim().slice(0, 40);
  if (!persistPhraseStore()) {
    dom.phraseLibraryStatus.textContent = "This browser could not save the name. Try again after freeing browser storage.";
    return;
  }
  refreshPhraseUI();
  dom.phraseLibraryStatus.textContent = "Name output saved on this device.";
});
dom.exportPhrases.addEventListener("click", exportPhraseBackup);
dom.importPhrases.addEventListener("change", (event) => void importPhraseBackup(event));
dom.resetPhrases.addEventListener("click", resetAllPhraseTemplates);
dom.saveCommunityContributor.addEventListener("click", () => saveCommunityContributor());
dom.addCommunityPhrase.addEventListener("click", addCommunityPhrase);
dom.syncCommunityPhrases.addEventListener("click", () => void syncApprovedCommunityLexicon({ announce: true }));
dom.communitySentence.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    addCommunityPhrase();
  }
});
dom.guideStart.addEventListener("click", () => {
  dom.guideDialog.close();
  void startCamera();
});
document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => document.getElementById(button.dataset.close)?.close());
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  dom.installTop.hidden = false;
  dom.installBottom.textContent = "Install app";
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  dom.installTop.hidden = true;
  dom.installBottom.textContent = "Installed on this device";
  dom.installBottom.disabled = true;
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && cameraActive) void stopCamera();
});
window.addEventListener("pagehide", () => void stopCamera({ quiet: true }));

initialiseBrowserHints();
refreshPhraseUI();
renderEssentialPhrases();
renderDemoCodeGuide();
setControls(false);
registerServiceWorker();
