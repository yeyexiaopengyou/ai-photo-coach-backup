const API_BASE = window.location.origin.startsWith("http") ? "" : "http://localhost:5173";
const ALL_TAGS = ["构图", "光影", "姿势", "景别"];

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
function setAnalyzing(active) {
  state.analyzing = active;
  $('autoModeBtn').setAttribute('aria-busy', String(active));
}

function cancelInflight(fromText) {
  if (state.analyzing) {
    if (state.analyzeAbort) state.analyzeAbort.abort();
    state.analyzeSeq++;
    setAnalyzing(false);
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
  if (els.coachText.textContent !== text && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    els.coachText.animate?.([{ opacity:.35, transform:'translateY(5px)' }, { opacity:1, transform:'none' }],
      { duration:230, easing:'ease-out' });
  }
  els.coachModeTag.textContent = tag;
  els.coachText.textContent = text;
  els.coachBanner.dataset.mood = mood;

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


// ===== 3. 进入页面自动开启摄像头（失败则启用杂志模拟取景，保证随时可体验真模型）=====
let packId = new URLSearchParams(location.search).get('pack');
let pack = Object.hasOwn(lensPacks, packId) ? lensPacks[packId] : null;
let shotIndex = 0;
let previousStage = '';
let readyFrame = null;
let cameraSeq = 0;
const framing = createFraming();

function clearReady() {
  framing.reset();
  if (readyFrame) {
    els.spatialOverlay.classList.remove('visible');
    els.coachText.textContent = '画面已变化，稳住再看';
    els.coachModeTag.textContent = '重新取景';
  }
  readyFrame = null;
  els.shutterBtn.classList.remove('ready');
}

function invalidateAdvice() {
  if (state.analyzing) cancelInflight(true);
  stopSpeech();
  clearReady();
  els.spatialOverlay.classList.remove('visible');
  state.lastAnalyzedFrame = null;
  state.stableSince = 0;
}

const exposure = createExposure(() => {
  invalidateAdvice();
  els.coachText.textContent = '下拉压暗，上拉提亮，点太阳复位';
  els.coachModeTag.textContent = '调整曝光';
}, () => updateCoach('曝光不可调', '试试换个角度，避开强光'));
const zoom = createZoom(value => {
  digitalZoom = value;
  document.querySelectorAll('#digitalZoom [data-zoom]').forEach(btn => btn.setAttribute('aria-pressed', String(Number(btn.dataset.zoom) === value)));
  framing.reset();
  clearReady();
  $('viewfinder').dataset.cropZoom = '';
  els.stabilityText.textContent = `取景 ${value.toFixed(1)}×`;
}, () => updateCoach('相机变焦不可用', '改用屏幕上的 1×、2× 或 3×取景'));
let digitalZoom = 1;
let nativeZoomActive = false;

async function setDigitalZoom(value) {
  if (zoom.busy) return;
  digitalZoom = value;
  $('viewfinder').dataset.cropZoom = value > 1 && !zoom.info() ? String(value) : '';
  document.querySelectorAll('#digitalZoom [data-zoom]').forEach(btn => btn.setAttribute('aria-pressed', String(Number(btn.dataset.zoom) === value)));
  state.lastAnalyzedFrame = null;
  if (state.analyzing) cancelInflight(true);
  clearReady();
  if (zoom.info()) {
    const done = await zoom.set(value);
    if (done) {
      $('viewfinder').dataset.cropZoom = '';
      els.stabilityText.textContent = `镜头 ${value.toFixed(1)}×`;
    } else if (!zoom.info()) {
      $('viewfinder').dataset.cropZoom = value > 1 ? String(value) : '';
      els.stabilityText.textContent = `数字裁切 ${value}×`;
    } else {
      const current = zoom.info().value;
      digitalZoom = current;
      document.querySelectorAll('#digitalZoom [data-zoom]').forEach(btn => btn.setAttribute('aria-pressed', String(Number(btn.dataset.zoom) === current)));
      $('viewfinder').dataset.cropZoom = '';
      els.stabilityText.textContent = `相机保持 ${current.toFixed(1)}×`;
    }
  } else els.stabilityText.textContent = `数字裁切 ${value}×`;
}
document.querySelectorAll('#digitalZoom [data-zoom]').forEach(btn => btn.onclick = () => { void setDigitalZoom(Number(btn.dataset.zoom)); });

function selectShot(index) {
  invalidateAdvice();
  previousStage = state.lastInstruction = '';
  shotIndex = index;
  if (index >= pack.shots.length) {
    pack = packId = null;
    framing.select(null, 0);
    $('packBar').hidden = true;
    history.replaceState(null, '', location.pathname);
    updateCoach('自由拍摄', '已退出镜头包，可以继续拍');
    return;
  }
  $('packBar').hidden = false;
  framing.select(packId, index);
  const [name, goal] = pack.shots[index];
  const part = framing.partForCurrentShot();
  $('shotTitle').textContent = `${index + 1}/${pack.shots.length} · ${name}${part ? ` · ${{person:'站位',head:'头部',hand:'手势'}[part]}` : ''}`;
  updateCoach(pack.title, goal);
}
$('nextShot').onclick = () => selectShot((shotIndex + 1) % pack.shots.length);
$('exitPack').onclick = () => selectShot(pack.shots.length);

async function startCamera() {
  const seq = ++cameraSeq;
  invalidateAdvice();
  exposure.attach(null);
  zoom.attach(null);
  state.cameraReady = false;
  state.prevSmallFrame = null;
  if (state.stream) {
    state.stream.getTracks().forEach((t) => t.stop());
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: state.facingMode, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
    if (seq !== cameraSeq) return stream.getTracks().forEach(t => t.stop());
    state.stream = stream;
    els.video.srcObject = stream;
    const track = stream.getVideoTracks()[0];
    state.facingMode = track.getSettings?.().facingMode || state.facingMode;
    exposure.attach(track);
    zoom.attach(track);
    const nativeZoom = zoom.info();
    if (nativeZoom) {
      nativeZoomActive = true;
      document.querySelectorAll('#digitalZoom [data-zoom]').forEach(btn => { btn.hidden = false; });
      const low = Math.ceil(nativeZoom.min * 10) / 10;
      const high = Math.floor(nativeZoom.max * 10) / 10;
      document.querySelectorAll('#digitalZoom [data-zoom]').forEach(btn => {
        const v = Number(btn.dataset.zoom);
        btn.hidden = v < low || v > high;
      });
    } else { nativeZoomActive = false; document.querySelectorAll('#digitalZoom [data-zoom]').forEach(btn => { btn.hidden = false; }); }
    const restored = Math.min(zoom.info()?.max || digitalZoom, Math.max(zoom.info()?.min || digitalZoom, digitalZoom));
    if (zoom.info()) { await zoom.set(restored); $('viewfinder').dataset.cropZoom=''; }
    digitalZoom = restored;
    if (seq !== cameraSeq) return stream.getTracks().forEach(t => t.stop());
    document.querySelectorAll('#digitalZoom [data-zoom]').forEach(btn => btn.setAttribute('aria-pressed', String(Number(btn.dataset.zoom) === digitalZoom)));
    state.cameraReady = true;
    els.fallbackScene.classList.add("hidden");
    els.stabilityText.textContent = "手稳住 1 秒即主动给建议";
  } catch (err) {
    if (seq !== cameraSeq) return;
    state.cameraReady = false;
    els.fallbackScene.classList.remove("hidden");
    els.stabilityText.textContent = "模拟取景中 · 正在为你准备首条建议";
    // 无真实摄像头时，自动对模拟取景跑一次真实指导演示
    setTimeout(() => {
      if (!state.analyzing && state.lastAnalyzeTs === 0) triggerAnalyze("proactive");
    }, 900);
  }
}

function drawPreview(source, width, height, maxWidth, quality) {
  const digitalCrop = digitalZoom > 1 && !nativeZoomActive ? { width: width/digitalZoom, height:height/digitalZoom,
    x:(width-width/digitalZoom)/2, y:(height-height/digitalZoom)/2 } : null;
  const crop = digitalCrop || {x:0,y:0,width,height};
  const view = $('viewfinder');
  const fitted = previewCrop(crop.width,crop.height,view.clientWidth,view.clientHeight);
  const x = crop.x + fitted[0], y = crop.y + fitted[1], w = fitted[2], h = fitted[3];
  const scale = Math.min(1, maxWidth / w);
  els.canvas.width = Math.max(1, Math.round(w * scale));
  els.canvas.height = Math.max(1, Math.round(h * scale));
  els.canvas.getContext('2d').drawImage(source,x,y,w,h,0,0,els.canvas.width,els.canvas.height);
  return els.canvas.toDataURL('image/jpeg', quality);
}

function captureFrameBase64(maxWidth = 640, quality = 0.74) {
  const video = els.video;
  if (state.cameraReady && video.videoWidth) {
    return drawPreview(video, video.videoWidth, video.videoHeight, maxWidth, quality);
  }
  // 模拟取景画面抽帧（用真实的杂志街拍图做画面源，这样豆包能给出真实有效指导！）
  const img = els.fallbackImg;
  if (img && img.complete && img.naturalWidth) {
    return drawPreview(img, img.naturalWidth, img.naturalHeight, maxWidth, quality);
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
  if (!state.cameraReady || !els.video.videoWidth || exposure.busy) return;
  if (readyFrame) {
    diffCtx.drawImage(els.video, 0, 0, 48, 36);
    if (frameDistance(diffCtx.getImageData(0, 0, 48, 36).data, readyFrame) < 12) return;
    invalidateAdvice();
  }
  if (!state.autoEnabled || state.analyzing) return;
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

      if (sceneChangeFromLast < (['pose', 'gaze'].includes(previousStage) ? 3 : 9) && state.lastAnalyzedFrame) {
        els.stabilityText.textContent = "调整好可点「再看一眼」";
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

async function triggerAnalyze(mode = "proactive", question = null, deep = false) {
  if (exposure.busy || zoom.busy) return;
  if (state.analyzing && mode === "proactive") return;
  const qKey = mode === 'qa' ? normText(question || '') : '';
  if (mode === 'qa' && (state.qaPending || (qKey && qKey === state.lastQaKey))) return;
  clearReady();
  const seq = ++state.analyzeSeq;
  if (state.analyzeAbort) state.analyzeAbort.abort();
  const abortCtrl = new AbortController();
  state.analyzeAbort = abortCtrl;
  setAnalyzing(true);
  state.analyzeMode = mode;
  state.lastAnalyzeTs = Date.now();
  const history = state.convo.slice(-8); // 不含本次提问
  if (mode === "qa") {
    state.qaPending = true;
    state.qaQuestion = question || "";
    state.lastQaKey = qKey;
    pushConvo("user", question);
  }
  const sentFrame = state.cameraReady && els.video.videoWidth ? (() => { diffCtx.drawImage(els.video, 0, 0, 48, 36); return new Uint8ClampedArray(diffCtx.getImageData(0, 0, 48, 36).data); })() : null;
  const prevInstruction = state.lastInstruction;

  const modeLabel = deep ? '深度分析' : mode === "qa" ? "回应你的提问" : "主动实时建议";
  if (deep) {
    stopSpeech();
    updateCoach('深度分析', '请保持取景，正在检查细节…', 'none', '', 'thinking');
  }
  if (mode === "qa") {
    updateCoach("正在听你看画面", `「${question}」`, "none", "", "thinking");
  }

  const { ref_mode, references } = pack?.personal ? {
    ref_mode: 'multi_tag', references:[{image_base64:pack.src, tags:[['构图','景别'],['光影'],pack.guide.when === '人像' ? ['姿势'] : ['构图','光影']][shotIndex]}],
  } : getRefPayload();
  const payload = {
    frame_base64: deep ? captureFrameBase64(1280, 0.9) : captureFrameBase64(640,0.74),
    deep_mode: deep,
    fast_mode: !deep && $('liveModel').value === 'mini',
    mode,
    question,
    ref_mode,
    references,
    mock_mode: els.mockToggle.checked,
    prev_instruction: prevInstruction,
    facing_mode: state.facingMode,
    pack_id: pack ? packId : null,
    shot: shotIndex,
    previous_stage: previousStage,
    exposure: exposure.info(),
    zoom: zoom.info()?.value || digitalZoom,
    guide_part: framing.partForCurrentShot(),
    history,
  };

  try {
    const request = body => fetch(`${API_BASE}/api/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: abortCtrl.signal,
    });
    let resp = await request(payload);
    const fallback = (deep || !payload.fast_mode) && !resp.ok && resp.status >= 500;
    if (fallback && seq === state.analyzeSeq && !abortCtrl.signal.aborted) {
      els.coachModeTag.textContent = '当前模型不可用 · 转 Mini';
      resp = await request({ ...payload, deep_mode: false, fast_mode:true });
    }
    if (seq !== state.analyzeSeq) return;
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    if (seq !== state.analyzeSeq || abortCtrl.signal.aborted) return;
    if (sentFrame && state.cameraReady && els.video.videoWidth) {
      diffCtx.drawImage(els.video, 0, 0, 48, 36);
      const nowFrame = new Uint8ClampedArray(diffCtx.getImageData(0, 0, 48, 36).data);
      if (frameDistance(nowFrame, sentFrame) > (data.ready_to_shoot ? 12 : 35) && mode === "proactive") {
        state.lastAnalyzedFrame = null;
        els.stabilityText.textContent = "画面已变动 · 已跳过过期建议";
        if (deep) updateCoach('画面已变动', '稳住后再点深度分析');
        return;
      }
    }
    let instruction = data.instruction || "";
    let overlay = data.overlay;
    let overlayLabel = data.overlay_label;
    let petMood = data.pet_mood;
    if (mode === 'proactive') {
      previousStage = data.stage || '';
      state.lastInstruction = instruction;
      state.lastAnalyzedFrame = sentFrame;
      if (sentFrame && data.ready_to_shoot === true && !data.used_mock) {
        readyFrame = sentFrame;
        els.shutterBtn.classList.add('ready');
        els.stabilityText.textContent = '保持住 · 可以拍了';
      }
    }
    pushConvo("assistant", instruction);
    const role = data.target === 'subject' ? '给镜头前的你' : data.target ? '给摄影者' : modeLabel;
    const tag = data.used_mock ? `${modeLabel} · 演示` : fallback ? `已转 Mini · ${role}` : deep ? `深度 · ${role}` : role;
    els.coachModeTag.title = data.model || '';
    const sunHint = exposure.info() && /小太阳|曝光/.test(instruction);
    updateCoach(tag, instruction, sunHint || data.guide || readyFrame ? 'none' : overlay, overlayLabel, petMood);
    if (mode === 'proactive' && !data.used_mock) framing.show(data);
    speak(instruction);
  } catch (err) {
    if (seq !== state.analyzeSeq || abortCtrl.signal.aborted) return;
    // 请求失败时不再播与画面无关的固定动作指令，避免误导
    if (deep) return updateCoach('分析未完成', '检查网络或模型配置后重试');
    if (mode === "qa") {
      const msg = "刚才没连上，你再说一遍";
      updateCoach(`${modeLabel} · 连接失败`, msg, "none", "", "guide");
      speak(msg);
    } else {
      els.stabilityText.textContent = "网络不稳 · 稍后自动重试";
    }
  } finally {
    if (seq === state.analyzeSeq) {
      setAnalyzing(false);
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

async function refreshAlbumThumb() {
  const drafts = await draftsDB.list().catch(() => []);
  if (drafts.length > 0) {
    els.albumThumb.href = `retouch.html?draft=${encodeURIComponent(drafts[0].id)}`;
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

els.shutterBtn.addEventListener("click", async () => {
  if (exposure.busy || els.shutterBtn.disabled) return;
  invalidateAdvice();
  if (navigator.vibrate) navigator.vibrate(18);
  playShutterClick();
  els.shutterFlash.classList.remove("fire");
  void els.shutterFlash.offsetWidth;
  els.shutterFlash.classList.add("fire");

  const fullPhoto = captureFrameBase64(Infinity, 0.94);
  const thumb = captureFrameBase64(320, 0.72);
  const currentShot = shotIndex;
  const currentPack = pack;
  const draft = {
    id: `shot-${Date.now()}`,
    thumb,
    photo: fullPhoto,
    title: pack ? pack.shots[shotIndex][0] : state.references.length ? "同款复刻" : "随手抓拍",
    ts: Date.now(),
  };
  els.shutterBtn.disabled = true;
  try {
    await draftsDB.save([draft]);
  } catch {
    updateCoach("保存失败", "草稿箱已满或浏览器存储不足，请先删除旧草稿后重试", "none", "", "guide");
    return;
  } finally { els.shutterBtn.disabled = false; }
  refreshAlbumThumb();
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && els.albumThumb.animate) {
    const tile = document.createElement('img');
    tile.src = thumb;
    const dest = els.albumThumb.getBoundingClientRect();
    const view = $('viewfinder').getBoundingClientRect();
    tile.style.cssText = `position:fixed;pointer-events:none;z-index:50;object-fit:cover;border-radius:10px;border:2px solid white;left:${dest.left}px;top:${dest.top}px;width:${dest.width}px;height:${dest.height}px`;
    document.body.append(tile);
    tile.animate([{transform:`translate(${view.left+view.width/2-dest.left-dest.width/2}px,${view.top+view.height/2-dest.top-dest.height/2}px) scale(2.4) rotate(-5deg)`},{transform:'none'}],
      {duration:450,easing:'cubic-bezier(.25,.7,.3,1)'}).finished.finally(() => tile.remove());
  }
  if (currentPack !== pack || currentShot !== shotIndex) return;
  if (pack) {
    selectShot(shotIndex + 1);
    if (pack) {
      els.coachModeTag.textContent = '已保存 · 下一张';
      return;
    }
  }
  updateCoach('已拍下保存', '这张已存入本机草稿箱', 'none', '', 'happy');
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
  els.copilotLabel.textContent = state.autoEnabled ? "AI 指导" : "已暂停";
  if (!state.autoEnabled && state.analyzeMode !== 'qa') invalidateAdvice();
  els.stabilityText.textContent = state.autoEnabled ? "手稳住 1 秒即主动给建议" : "主动指导已暂停 · 仍可随时开口问";
});

els.analyzeNowBtn.addEventListener("click", () => {
  state.lastAnalyzedFrame = null;
  triggerAnalyze("proactive");
});

try { if (localStorage.getItem('apc_live_model') === 'lite') $('liveModel').value = 'lite'; } catch {}
$('liveModel').onchange = () => {
  invalidateAdvice();
  const model = $('liveModel').value;
  try { localStorage.setItem('apc_live_model', model); } catch {}
  updateCoach('实时指导', `已切换到 ${model === 'mini' ? 'Mini' : 'Lite'}`);
};
$('deepBtn').onclick = async () => {
  if (state.qaPending || exposure.busy) return;
  if (state.analyzing) cancelInflight(true);
  $('deepBtn').disabled = true;
  try { await triggerAnalyze('proactive', null, true); }
  finally { $('deepBtn').disabled = false; }
};

// ===== 10. 启动初始化：接收首页参考图 + 自动开摄像头 + 自动开启免按键语音监听 =====
(function init() {
  try {
    const raw = sessionStorage.getItem("apc_refs");
    if (raw && !pack) {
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
  if (pack) {
    try {
      const recent = readPackIds('apc_recent').filter(id => id !== packId);
      localStorage.setItem('apc_recent', JSON.stringify([packId, ...recent].slice(0, 12)));
    } catch { /* 不影响拍摄 */ }
    if (!pack.personal) els.fallbackImg.src = `assets/refs/ref-${pack.guide.cover}.jpg`;
    const start = Number(new URLSearchParams(location.search).get('shot'));
    selectShot(Number.isInteger(start) && pack.shots[start] ? start : 0);
  }
  if (packId === 'selfie') state.facingMode = 'user';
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
