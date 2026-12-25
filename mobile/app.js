const API_BASE = window.location.origin.startsWith("http") ? "" : "http://localhost:5173";
const ALL_TAGS = ["构图", "光影", "姿势", "景别"];
const PETS = ["AI", "AI", "AI", "AI"];

const CUE_GLYPHS = {
  arrow_left: "←",
  arrow_right: "→",
  arrow_up: "↑",
  arrow_down: "↓",
  zoom_in: "⊕",
  zoom_out: "⊖",
  light_hint: "☀",
  shutter_ready: "✓",
  level_line: "—",
};

const state = {
  stream: null,
  cameraReady: false,
  facingMode: "environment",
  ttsEnabled: true,
  autoEnabled: true, // 默认开启：像真人摄影师一样主动看画面给建议
  handsFreeMic: false, // 默认关闭：避免 TTS 外放自触发与被拍者说话误唤醒，点麦克风再开
  analyzing: false,
  lastAnalyzeTs: 0,
  stableSince: 0,
  prevSmallFrame: null,
  lastAnalyzedFrame: null, // 防复读机：画面没变化时不重复碎碎念
  fullCloneActive: true,
  petIdx: 0,
  currentAudio: null,
  ttsAbort: null,
  recog: null,
  references: [], // { id, dataUrl, tags: [] }
  analyzeSeq: 0,
  analyzeAbort: null,
  lastInstruction: "",
  speaking: false,
  speakSeq: 0, // 每次播报/停止都 +1，旧播报的回调据此判断自己是否已过期
  lastSpokenText: "", // 正在播（或刚播完）的文本，用来过滤麦克风收到的回声
  speechEndTs: 0,
  userTalkUntil: 0, // 用户开口后一小段时间内，不主动插话
  qaPending: false, // 正在回答用户的提问
  qaQuestion: "", // 在途 qa 请求对应的问题；被打断时撤回并并入用户接下来说的话
  lastQaKey: "", // 最近一次 QA 去重键
  speakLocked: false, // 播报锁：避免同一轮重复 speak
  analyzeMode: "",
  convo: [], // 最近几轮对话 { role: "user" | "assistant", text }
  recogFails: 0,
};

const $ = (id) => document.getElementById(id);
const els = {
  video: $("cameraVideo"),
  fallbackScene: $("fallbackScene"),
  fallbackImg: $("fallbackImg"),
  canvas: $("captureCanvas"),
  shutterFlash: $("shutterFlash"),
  coachBanner: $("coachBanner"),
  petOrb: $("petOrb"),
  petEmoji: $("petEmoji"),
  coachModeTag: $("coachModeTag"),
  coachText: $("coachText"),
  voiceEq: $("voiceEq"),
  spatialOverlay: $("spatialOverlay"),
  cueGlyph: $("cueGlyph"),
  cueLabel: $("cueLabel"),
  stabilityText: $("stabilityText"),
  mockToggle: $("mockToggle"),
  switchCamBtn: $("switchCamBtn"),
  ttsToggleBtn: $("ttsToggleBtn"),
  autoModeBtn: $("autoModeBtn"),
  copilotLabel: $("copilotLabel"),
  analyzeNowBtn: $("analyzeNowBtn"),
  shutterBtn: $("shutterBtn"),
  albumThumb: $("albumThumb"),
  lastShotImg: $("lastShotImg"),
  albumEmpty: $("albumEmpty"),
  shotCount: $("shotCount"),
  voiceAskBtn: $("voiceAskBtn"),
  micTxt: $("micTxt"),
  toggleTextAskBtn: $("toggleTextAskBtn"),
  qaDrawer: $("qaDrawer"),
  textAskInput: $("textAskInput"),
  textAskBtn: $("textAskBtn"),
  refTitle: $("refTitle"),
  refInput: $("refInput"),
  refList: $("refList"),
  fullCloneBtn: $("fullCloneBtn"),
};

// ===== 1. 真人语音播报（优先豆包 V3 真人 TTS，自动无缝回退本地最自然中文女声，支持毫秒级打断）=====
function stopSpeech() {
  state.speakSeq++; // 让被打断的旧播报回调失效
  if (state.ttsAbort) {
    state.ttsAbort.abort();
    state.ttsAbort = null;
  }
  if (state.currentAudio) {
    state.currentAudio.pause();
    state.currentAudio.src = "";
    state.currentAudio = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (state.speaking) state.speechEndTs = Date.now();
  state.speaking = false;
  els.voiceEq.classList.remove("speaking");
}

function finishSpeech(seq) {
  if (seq !== state.speakSeq) return;
  state.speaking = false;
  state.speakLocked = false;
  state.speechEndTs = Date.now();
  els.voiceEq.classList.remove("speaking");
}

// ===== 通话式打断：播报期间麦克风保持监听，靠文本相似度过滤 AI 自己的回声 =====
function normText(s) {
  return String(s || "").replace(/[\s\uff0c\u3002\uff01\uff1f\u3001,.!?\u300c\u300d\u201c\u201d"'\uff1b;\uff1a:\u2026]/g, "");
}
function isEchoOfSpeech(transcript) {
  const a = normText(transcript);
  const b = normText(state.lastSpokenText);
  if (!a || !b) return false;
  if (a.length < 4 || b.length < 4) return a === b;
  if (a === b) return true;
  // 只保留“几乎整句都一致”这一种情况，避免用户只说几个词也被误判成回声
  if (a.length < b.length * 0.8 || a.length > b.length * 1.25) return false;
  let same = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] === b[i]) same++;
  return same / n >= 0.9;
}

// 用户开口：立刻停掉播报和在途的建议/回答，并暂缓主动插话
function cancelInflight(fromText) {
  if (state.analyzing) {
    if (state.analyzeAbort) state.analyzeAbort.abort();
    state.analyzeSeq++;
    state.analyzing = false;
  }

  if (state.analyzeMode !== "qa") return;
  state.qaPending = false;
  const q = state.qaQuestion;
  state.qaQuestion = "";
  state.lastQaKey = "";
  if (!q) return;

  // 撤回还没答出来的提问；语音打断时把它并回缓冲，和用户接下来说的合成一句再问
  const last = state.convo[state.convo.length - 1];
  if (last && last.role === "user") state.convo.pop();
  if (!fromText) queueUserUtterance(q);
}
function onUserSpeech(fromText = false) {
  state.userTalkUntil = Date.now() + 2500;
  stopSpeech();
  cancelInflight(fromText);
}
function restoreUtterance(text) {
  const t = String(text || "").trim();
  if (!t) return;
  utterBuf = utterBuf ? `${t}，${utterBuf}` : t;
  els.textAskInput.value = utterBuf;
  clearTimeout(utterTimer);
  armUtterFlush();
}
function armUtterFlush() {
  clearTimeout(utterTimer);
  utterTimer = setTimeout(() => {
    const q = utterBuf;
    utterBuf = "";
    els.textAskInput.value = "";
    if (q) triggerAnalyze("qa", q);
  }, 1000);
}

function pickBestLocalZhVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  const zh = voices.filter((v) => /zh|cmn/i.test(v.lang));
  return (
    zh.find((v) => /Xiaoxiao|Yunxi|Natural|Online/i.test(v.name)) ||
    zh.find((v) => /Microsoft|Google/i.test(v.name)) ||
    zh[0] ||
    null
  );
}
if ("speechSynthesis" in window) {
  window.speechSynthesis.onvoiceschanged = pickBestLocalZhVoice;
}

async function speak(text) {
  if (!state.ttsEnabled || !text) return;
  if (state.speakLocked) return;
  state.speakLocked = true;
  stopSpeech();
  const seq = ++state.speakSeq;
  state.speaking = true;
  state.lastSpokenText = text;
  els.voiceEq.classList.add("speaking");

  // 1) 优先调用后端豆包语音大模型 /api/tts
  const abortCtrl = new AbortController();
  state.ttsAbort = abortCtrl;
  try {
    const resp = await fetch(`${API_BASE}/api/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: abortCtrl.signal,
    });
    if (resp.ok && (resp.headers.get("content-type") || "").includes("audio")) {
      const blob = await resp.blob();
      if (abortCtrl.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      state.currentAudio = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        finishSpeech(seq);
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        finishSpeech(seq);
      };
      await audio.play();
      return;
    }
  } catch (err) {
    if (abortCtrl.signal.aborted) return;
  }

  // 2) 兜底：优选系统自然中文语音（如微软晓晓 Natural）
  if (seq !== state.speakSeq) return;
  if ("speechSynthesis" in window) {
    const utter = new SpeechSynthesisUtterance(text);
    const best = pickBestLocalZhVoice();
    if (best) utter.voice = best;
    utter.lang = "zh-CN";
    utter.rate = 1.06;
    utter.onend = () => finishSpeech(seq);
    utter.onerror = () => finishSpeech(seq);
    window.speechSynthesis.speak(utter);
  } else {
    finishSpeech(seq);
  }
}

// ===== 2. 桌宠 & 屏幕空间叠加层同步反馈 =====
let overlayTimer = null;
function updateCoach(tag, text, cue = "none", cueText = "", mood = "guide") {
  els.coachModeTag.textContent = tag;
  els.coachText.textContent = text;
  els.coachBanner.dataset.mood = mood;
  els.petOrb.classList.remove("bounce");
  void els.petOrb.offsetWidth;
  els.petOrb.classList.add("bounce");

  clearTimeout(overlayTimer);
  if (cue && cue !== "none" && CUE_GLYPHS[cue]) {
    els.spatialOverlay.dataset.cue = cue;
    els.cueGlyph.textContent = CUE_GLYPHS[cue];
    els.cueLabel.textContent = cueText || text;
    els.spatialOverlay.classList.add("visible");
    overlayTimer = setTimeout(() => els.spatialOverlay.classList.remove("visible"), 4200);
  } else {
    els.spatialOverlay.classList.remove("visible");
  }
}

els.petOrb.addEventListener("click", () => {
  state.petIdx = (state.petIdx + 1) % PETS.length;
  els.petEmoji.textContent = PETS[state.petIdx];
  els.petOrb.classList.remove("bounce");
  void els.petOrb.offsetWidth;
  els.petOrb.classList.add("bounce");
});

// ===== 3. 进入页面自动开启摄像头（失败则启用杂志模拟取景，保证随时可体验真模型）=====
async function startCamera() {
  if (state.stream) {
    state.stream.getTracks().forEach((t) => t.stop());
  }
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: state.facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    els.video.srcObject = state.stream;
    state.cameraReady = true;
    els.fallbackScene.classList.add("hidden");
    els.stabilityText.textContent = "手稳住 1 秒即主动给建议";
  } catch (err) {
    state.cameraReady = false;
    els.fallbackScene.classList.remove("hidden");
    els.stabilityText.textContent = "模拟取景中 · 正在为你准备首条建议";
    // 无真实摄像头时，自动对模拟取景跑一次真实指导演示
    setTimeout(() => {
      if (!state.analyzing && state.lastAnalyzeTs === 0) triggerAnalyze("proactive");
    }, 900);
  }
}

function captureFrameBase64(maxWidth = 640, quality = 0.74) {
  const video = els.video;
  if (state.cameraReady && video.videoWidth) {
    const scale = Math.min(1, maxWidth / video.videoWidth);
    els.canvas.width = Math.round(video.videoWidth * scale);
    els.canvas.height = Math.round(video.videoHeight * scale);
    els.canvas.getContext("2d").drawImage(video, 0, 0, els.canvas.width, els.canvas.height);
    return els.canvas.toDataURL("image/jpeg", quality);
  }
  // 模拟取景画面抽帧（用真实的杂志街拍图做画面源，这样豆包能给出真实有效指导！）
  const img = els.fallbackImg;
  if (img && img.complete && img.naturalWidth) {
    const scale = Math.min(1, maxWidth / img.naturalWidth);
    els.canvas.width = Math.round(img.naturalWidth * scale);
    els.canvas.height = Math.round(img.naturalHeight * scale);
    els.canvas.getContext("2d").drawImage(img, 0, 0, els.canvas.width, els.canvas.height);
    return els.canvas.toDataURL("image/jpeg", quality);
  }
  els.canvas.width = 320;
  els.canvas.height = 240;
  const ctx = els.canvas.getContext("2d");
  ctx.fillStyle = "#181a22";
  ctx.fillRect(0, 0, 320, 240);
  return els.canvas.toDataURL("image/jpeg", 0.7);
}

// ===== 4. 智能防抖主动陪伴（手稳住自动说 + 画面没变不复读！）=====
const diffCanvas = document.createElement("canvas");
diffCanvas.width = 48;
diffCanvas.height = 36;
const diffCtx = diffCanvas.getContext("2d", { willReadFrequently: true });

function frameDistance(a, b) {
  if (!a || !b) return 999;
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  }
  return sum / (48 * 36 * 3);
}

setInterval(() => {
  if (!state.autoEnabled || !state.cameraReady || !els.video.videoWidth || state.analyzing) return;
  // 通话式：用户在说话、AI 在回答或正在播报时不主动插话
  if (state.speaking || state.qaPending || Date.now() < state.userTalkUntil) {
    state.stableSince = 0;
    return;
  }

  diffCtx.drawImage(els.video, 0, 0, 48, 36);
  const cur = new Uint8ClampedArray(diffCtx.getImageData(0, 0, 48, 36).data);
  const now = Date.now();

  if (state.prevSmallFrame) {
    const motionDiff = frameDistance(cur, state.prevSmallFrame);
    const sceneChangeFromLast = frameDistance(cur, state.lastAnalyzedFrame);

    if (motionDiff < 10) {
      if (!state.stableSince) state.stableSince = now;
      const stableMs = now - state.stableSince;
      const cooldownLeft = Math.max(0, 5500 - (now - state.lastAnalyzeTs), 4000 - (now - state.speechEndTs));

      if (sceneChangeFromLast < 9 && state.lastAnalyzedFrame) {
        els.stabilityText.textContent = "画面未移动 · 挪动机位后继续指导";
      } else if (stableMs >= 850 && cooldownLeft === 0) {
        els.stabilityText.textContent = "画面已稳住 · 搭子正在看...";
        state.lastAnalyzedFrame = cur;
        state.stableSince = 0;
        triggerAnalyze("proactive");
      } else if (cooldownLeft > 0) {
        els.stabilityText.textContent = `给你调整时间 ${(cooldownLeft / 1000).toFixed(0)}s...`;
      } else {
        els.stabilityText.textContent = "正在对焦取景...";
      }
    } else {
      state.stableSince = 0;
      els.stabilityText.textContent = "移动构图中...";
    }
  }
  state.prevSmallFrame = cur;
}, 250);

// ===== 5. 调用豆包 2.1 多模态分析 =====
function getRefPayload() {
  if (state.references.length === 0) {
    return { ref_mode: "none", references: [] };
  }
  if (state.references.length === 1 && state.fullCloneActive) {
    return {
      ref_mode: "full_clone",
      references: [{ image_base64: state.references[0].dataUrl, tags: [] }],
    };
  }
  return {
    ref_mode: "multi_tag",
    references: state.references.map((r) => ({ image_base64: r.dataUrl, tags: r.tags })),
  };
}

function pushConvo(role, text) {
  const t = String(text || "").trim();
  if (!t) return;
  state.convo.push({ role, text: t.slice(0, 200) });
  if (state.convo.length > 12) state.convo.splice(0, state.convo.length - 12);
}

async function triggerAnalyze(mode = "proactive", question = null) {
  if (state.analyzing && mode === "proactive") return;
  const seq = ++state.analyzeSeq;
  if (state.analyzeAbort) state.analyzeAbort.abort();
  const abortCtrl = new AbortController();
  state.analyzeAbort = abortCtrl;
  state.analyzing = true;
  state.analyzeMode = mode;
  state.lastAnalyzeTs = Date.now();
  const history = state.convo.slice(-8); // 不含本次提问
  if (mode === "qa") {
    const qKey = normText(question || "");
    if (state.qaPending || (qKey && qKey === state.lastQaKey)) return;
    state.qaPending = true;
    state.qaQuestion = question || "";
    state.lastQaKey = qKey;
    pushConvo("user", question);
  }
  const sentFrame = state.cameraReady && els.video.videoWidth ? (() => { diffCtx.drawImage(els.video, 0, 0, 48, 36); return new Uint8ClampedArray(diffCtx.getImageData(0, 0, 48, 36).data); })() : null;
  const prevInstruction = state.lastInstruction;

  const modeLabel = mode === "qa" ? "回应你的提问" : "主动实时建议";
  if (mode === "qa") {
    updateCoach("正在听你看画面", `「${question}」`, "none", "", "thinking");
  }

  const { ref_mode, references } = getRefPayload();
  const payload = {
    frame_base64: captureFrameBase64(),
    mode,
    question,
    ref_mode,
    references,
    mock_mode: els.mockToggle.checked,
    prev_instruction: prevInstruction,
    facing_mode: state.facingMode,
    history,
  };

  try {
    const resp = await fetch(`${API_BASE}/api/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: abortCtrl.signal,
    });
    if (seq !== state.analyzeSeq) return;
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    if (seq !== state.analyzeSeq || abortCtrl.signal.aborted) return;
    if (sentFrame && state.cameraReady && els.video.videoWidth && state.lastAnalyzedFrame) {
      diffCtx.drawImage(els.video, 0, 0, 48, 36);
      const nowFrame = new Uint8ClampedArray(diffCtx.getImageData(0, 0, 48, 36).data);
      if (frameDistance(nowFrame, sentFrame) > 35 && mode === "proactive") {
        els.stabilityText.textContent = "画面已变动 · 已跳过过期建议";
        return;
      }
    }
    let instruction = data.instruction || "";
    let overlay = data.overlay;
    let overlayLabel = data.overlay_label;
    let petMood = data.pet_mood;
    const hasMove = /(左|右|往前|后退|靠近|推近|拉远|压低|抬高|仰|俯)/.test(instruction);
    if (overlay === "shutter_ready" && hasMove && mode === "proactive") {
      overlay = /左/.test(instruction) ? "arrow_left" : /右/.test(instruction) ? "arrow_right" : "level_line";
      overlayLabel = /左/.test(instruction) ? "向左微调" : /右/.test(instruction) ? "向右微调" : "保持水平稳定";
      petMood = "guide";
    }
    state.lastInstruction = instruction;
    pushConvo("assistant", instruction);
    const tag = data.used_mock ? `${modeLabel} · 演示` : modeLabel;
    updateCoach(tag, instruction, overlay, overlayLabel, petMood);
    speak(instruction);
  } catch (err) {
    if (seq !== state.analyzeSeq || abortCtrl.signal.aborted) return;
    // 请求失败时不再播与画面无关的固定动作指令，避免误导
    if (mode === "qa") {
      const msg = "刚才没连上，你再说一遍";
      updateCoach(`${modeLabel} · 连接失败`, msg, "none", "", "guide");
      speak(msg);
    } else {
      els.stabilityText.textContent = "网络不稳 · 稍后自动重试";
    }
  } finally {
    if (seq === state.analyzeSeq) {
      state.analyzing = false;
      if (mode === "qa") state.qaPending = false;
    }
  }
}

// ===== 6. 正中央实体快门拍照（咔嚓音效 + 闪光 + 存入草稿箱/相册）=====
function playShutterClick() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(900, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(140, ctx.currentTime + 0.055);
    gain.gain.setValueAtTime(0.22, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.065);
  } catch (_) {}
}

function refreshAlbumThumb() {
  let drafts = [];
  try {
    drafts = JSON.parse(localStorage.getItem("apc_drafts") || "[]");
  } catch (_) {}
  if (drafts.length > 0) {
    els.albumThumb.href = "retouch.html";
    els.albumThumb.title = "点击进入 AI 多光标调色";
    els.lastShotImg.src = drafts[0].thumb;
    els.lastShotImg.classList.remove("hidden");
    els.albumEmpty.classList.add("hidden");
    els.shotCount.textContent = String(drafts.length);
    els.shotCount.classList.remove("hidden");
  } else {
    els.albumThumb.href = "index.html";
  }
}

els.shutterBtn.addEventListener("click", () => {
  if (navigator.vibrate) navigator.vibrate(18);
  playShutterClick();
  els.shutterFlash.classList.remove("fire");
  void els.shutterFlash.offsetWidth;
  els.shutterFlash.classList.add("fire");

  const fullPhoto = captureFrameBase64(800, 0.82);
  const thumb = captureFrameBase64(320, 0.72);
  let drafts = [];
  try {
    drafts = JSON.parse(localStorage.getItem("apc_drafts") || "[]");
  } catch (_) {}
  drafts.unshift({
    id: `shot-${Date.now()}`,
    thumb,
    photo: fullPhoto,
    title: state.references.length ? "同款复刻" : "随手抓拍",
    ts: Date.now(),
  });
  const failed = [];
  try {
    sessionStorage.setItem("apc_retouch_src", fullPhoto);
  } catch (_) { failed.push("session"); }
  try {
    localStorage.setItem("apc_drafts", JSON.stringify(drafts.slice(0, 12)));
  } catch (_) { failed.push("drafts"); }
  const stored = JSON.parse(localStorage.getItem("apc_drafts") || "[]").some((d) => d.id === drafts[0].id);
  if (!stored || failed.length) {
    updateCoach("保存失败", "草稿箱已满或浏览器存储不足，请先删除旧草稿后重试", "none", "", "guide");
  } else {
    refreshAlbumThumb();
    updateCoach("已拍下保存", "这张已存入草稿箱，可继续拍或回首页修图", "shutter_ready", "已存入相册草稿", "happy");
  }
});

// ===== 7. 免按键通话式连续语音监听（你一开口立刻打断当前 TTS 并结合画面回答！）=====
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

function startHandsFreeListening() {
  if (!SpeechRecognition || !state.handsFreeMic) return;
  if (state.recog) {
    try { state.recog.abort(); } catch (_) {}
  }
  const recog = new SpeechRecognition();
  recog.lang = "zh-CN";
  recog.continuous = true;
  recog.interimResults = true;

  // AI 没在说话时，用户一开口就算插话；AI 在说话时要等识别出文字，才能和回声区分
  recog.onspeechstart = () => {
    if (!state.speaking) onUserSpeech();
  };

  recog.onstart = () => {
    state.recogFails = 0;
    try { localStorage.setItem("apc_mic_ok", "1"); } catch (_) {}
  };

  recog.onresult = (event) => {
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      if (!res.isFinal) continue;
      const transcript = res[0].transcript.trim();
      if (!transcript) continue;
      // 刚播完 1.2 秒内也可能还有尾音回声，只有“几乎整句一致”才过滤
      const recentlySpoke = state.speaking || Date.now() - state.speechEndTs < 1200;
      if (recentlySpoke && isEchoOfSpeech(transcript)) continue;
      onUserSpeech(); // 真人开口：停播报、取消在途主动建议、暂缓插话
      if (transcript.length >= 2) queueUserUtterance(transcript);
    }
  };

  recog.onend = () => {
    // 保持常驻通话监听，自动续接；连续失败时退避，避免空转
    if (state.handsFreeMic && state.recog === recog) {
      const delay = Math.min(350 * (1 + state.recogFails), 3000);
      setTimeout(() => {
        if (state.handsFreeMic && state.recog === recog) {
          try { recog.start(); } catch (_) {}
        }
      }, delay);
    }
  };

  recog.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      state.handsFreeMic = false;
      els.voiceAskBtn.classList.remove("listening");
      els.micTxt.textContent = "点击开启";
      try { localStorage.removeItem("apc_mic_ok"); } catch (_) {}
    } else if (e.error === "network" || e.error === "audio-capture") {
      state.recogFails++;
      if (state.recogFails >= 3) {
        state.handsFreeMic = false;
        els.voiceAskBtn.classList.remove("listening");
        els.micTxt.textContent = "语音不可用";
        els.qaDrawer.classList.remove("hidden");
        updateCoach("语音不可用", "语音识别连不上，可在下方打字问我", "none", "", "guide");
      }
    }
  };

  state.recog = recog;
  try {
    recog.start();
    els.voiceAskBtn.classList.add("listening");
    els.micTxt.textContent = "随时开口";
  } catch (_) {}
}

// 用户连续说几句话时合并成一次提问：停顿 1 秒后才发出，方便讲完整个设想
let utterBuf = "";
let utterTimer = null;
function queueUserUtterance(text) {
  utterBuf = (utterBuf ? utterBuf + "，" : "") + text;
  els.textAskInput.value = utterBuf;
  armUtterFlush();
}

els.voiceAskBtn.addEventListener("click", () => {
  if (!SpeechRecognition) {
    els.qaDrawer.classList.remove("hidden");
    els.textAskInput.focus();
    updateCoach("文字提问", "当前浏览器不支持语音识别，可在下方直接打字问我");
    return;
  }
  state.handsFreeMic = !state.handsFreeMic;
  if (state.handsFreeMic) {
    els.voiceAskBtn.classList.add("listening");
    els.micTxt.textContent = "随时开口";
    startHandsFreeListening();
  } else {
    els.voiceAskBtn.classList.remove("listening");
    els.micTxt.textContent = "麦克风关";
    if (state.recog) {
      try { state.recog.abort(); } catch (_) {}
    }
  }
});

els.toggleTextAskBtn.addEventListener("click", () => {
  els.qaDrawer.classList.toggle("hidden");
  if (!els.qaDrawer.classList.contains("hidden")) els.textAskInput.focus();
});

els.textAskBtn.addEventListener("click", () => {
  const q = els.textAskInput.value.trim();
  if (!q) return;
  onUserSpeech();
  triggerAnalyze("qa", q);
  els.textAskInput.value = "";
});

els.textAskInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") els.textAskBtn.click();
});

// ===== 8. 参考图上传与单图复刻 / 多图标签拆解 =====
function renderReferences() {
  const n = state.references.length;
  if (n === 0) {
    els.refTitle.textContent = "自由拍摄模式 · 无参考图";
    els.fullCloneBtn.classList.add("hidden");
    els.refList.innerHTML = '<div class="ref-empty">可从首页「杂志灵感库」选图，或点右上角 + 添加参考图</div>';
    return;
  }

  if (n === 1) {
    els.refTitle.textContent = state.fullCloneActive ? "参考模式 · 单图一键复刻" : "参考模式 · 单图按标签对齐";
    els.fullCloneBtn.classList.remove("hidden");
    els.fullCloneBtn.classList.toggle("active", state.fullCloneActive);
    els.fullCloneBtn.textContent = state.fullCloneActive ? " 一键复刻中" : "开启一键复刻";
  } else {
    els.refTitle.textContent = `参考模式 · ${n} 张多图要素拆解`;
    els.fullCloneBtn.classList.add("hidden");
  }

  els.refList.innerHTML = "";
  state.references.forEach((ref) => {
    const card = document.createElement("div");
    card.className = "ref-card";
    card.innerHTML = `
      <img src="${ref.dataUrl}" alt="参考图" />
      <button class="ref-remove" data-id="${ref.id}">×</button>
      <div class="ref-tags">
        ${ALL_TAGS.map(
          (t) =>
            `<button class="tag-pill ${ref.tags.includes(t) ? "active" : ""}" data-id="${ref.id}" data-tag="${t}">${t}</button>`
        ).join("")}
      </div>
    `;
    els.refList.appendChild(card);
  });
}

els.refInput.addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  const remaining = 3 - state.references.length;
  files.slice(0, remaining).forEach((file) => {
    const reader = new FileReader();
    reader.onload = () => {
      state.references.push({
        id: `${Date.now()}-${Math.random()}`,
        dataUrl: reader.result,
        tags: ["构图"],
      });
      state.fullCloneActive = state.references.length === 1;
      state.lastAnalyzedFrame = null;
      renderReferences();
    };
    reader.readAsDataURL(file);
  });
  e.target.value = "";
});

els.refList.addEventListener("click", (e) => {
  const removeBtn = e.target.closest(".ref-remove");
  if (removeBtn) {
    state.references = state.references.filter((r) => r.id !== removeBtn.dataset.id);
    state.lastAnalyzedFrame = null;
    renderReferences();
    return;
  }
  const tagBtn = e.target.closest(".tag-pill");
  if (tagBtn) {
    const ref = state.references.find((r) => r.id === tagBtn.dataset.id);
    if (!ref) return;
    const tag = tagBtn.dataset.tag;
    if (ref.tags.includes(tag)) {
      ref.tags = ref.tags.filter((t) => t !== tag);
    } else {
      ref.tags.push(tag);
    }
    state.fullCloneActive = false;
    state.lastAnalyzedFrame = null;
    renderReferences();
  }
});

els.fullCloneBtn.addEventListener("click", () => {
  state.fullCloneActive = !state.fullCloneActive;
  state.lastAnalyzedFrame = null;
  renderReferences();
});

// ===== 9. 顶部辅助开关 =====
els.switchCamBtn.addEventListener("click", () => {
  state.facingMode = state.facingMode === "environment" ? "user" : "environment";
  state.lastAnalyzedFrame = null;
  startCamera();
});

els.ttsToggleBtn.addEventListener("click", () => {
  state.ttsEnabled = !state.ttsEnabled;
  els.ttsToggleBtn.classList.toggle("active", state.ttsEnabled);
  els.ttsToggleBtn.textContent = state.ttsEnabled ? "音" : "静";
  if (!state.ttsEnabled) stopSpeech();
});

els.autoModeBtn.addEventListener("click", () => {
  state.autoEnabled = !state.autoEnabled;
  els.autoModeBtn.classList.toggle("active", state.autoEnabled);
  els.copilotLabel.textContent = state.autoEnabled ? "AI 副驾实时看画面" : "AI 副驾已暂停";
  els.stabilityText.textContent = state.autoEnabled ? "手稳住 1 秒即主动给建议" : "主动指导已暂停 · 仍可随时开口问";
});

els.analyzeNowBtn.addEventListener("click", () => {
  state.lastAnalyzedFrame = null;
  triggerAnalyze("proactive");
});

// ===== 10. 启动初始化：接收首页参考图 + 自动开摄像头 + 自动开启免按键语音监听 =====
(function init() {
  try {
    const raw = sessionStorage.getItem("apc_refs");
    if (raw) {
      sessionStorage.removeItem("apc_refs");
      const list = JSON.parse(raw);
      list.slice(0, 3).forEach((r, i) => {
        state.references.push({ id: `home-${Date.now()}-${i}`, dataUrl: r.dataUrl, tags: r.tags || [] });
      });
      state.fullCloneActive = state.references.length === 1;
    }
  } catch (_) {}

  renderReferences();
  refreshAlbumThumb();
  startCamera();
  els.voiceAskBtn.classList.remove("listening");
  els.micTxt.textContent = "点击开启";
  // 之前授权过麦克风就直接进入通话状态；首次授权必须由用户点一下（浏览器限制）
  let micOk = false;
  try { micOk = localStorage.getItem("apc_mic_ok") === "1"; } catch (_) {}
  if (micOk && SpeechRecognition) {
    state.handsFreeMic = true;
    startHandsFreeListening();
  }
})();
