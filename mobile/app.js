const API_BASE = window.location.origin.startsWith("http") ? "" : "http://localhost:8000";
const ALL_TAGS = ["构图", "光影", "姿势", "景别"];

const state = {
  stream: null,
  facingMode: "environment",
  ttsEnabled: true,
  autoEnabled: false,
  analyzing: false,
  lastAnalyzeTs: 0,
  stableSince: 0,
  prevSmallFrame: null,
  fullCloneActive: true,
  references: [], // { id, dataUrl, tags: [] }
};

const els = {
  video: document.getElementById("cameraVideo"),
  canvas: document.getElementById("captureCanvas"),
  statusDot: document.getElementById("statusDot"),
  coachModeTag: document.getElementById("coachModeTag"),
  coachText: document.getElementById("coachText"),
  stabilityText: document.getElementById("stabilityText"),
  mockToggle: document.getElementById("mockToggle"),
  switchCamBtn: document.getElementById("switchCamBtn"),
  ttsToggleBtn: document.getElementById("ttsToggleBtn"),
  startCamBtn: document.getElementById("startCamBtn"),
  autoModeBtn: document.getElementById("autoModeBtn"),
  analyzeNowBtn: document.getElementById("analyzeNowBtn"),
  voiceAskBtn: document.getElementById("voiceAskBtn"),
  textAskInput: document.getElementById("textAskInput"),
  textAskBtn: document.getElementById("textAskBtn"),
  refInput: document.getElementById("refInput"),
  refList: document.getElementById("refList"),
  fullCloneBtn: document.getElementById("fullCloneBtn"),
};

// ===== 1. 语音播报（支持随时打断） =====
function stopSpeech() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function speak(text) {
  if (!state.ttsEnabled || !("speechSynthesis" in window)) return;
  stopSpeech();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "zh-CN";
  utter.rate = 1.1;
  window.speechSynthesis.speak(utter);
}

// ===== 2. 相机预览与抽帧 =====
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
    els.statusDot.classList.add("live");
    els.startCamBtn.textContent = "相机已开启";
    updateCoach("就绪", "画面已就绪，点击「立即指导」或开启「自动防抖」");
  } catch (err) {
    updateCoach("相机未就绪", "无法打开摄像头（可勾选右上角「演示模式」体验）");
    console.error(err);
  }
}

function captureFrameBase64(maxWidth = 640) {
  const video = els.video;
  if (!video.videoWidth) {
    // 无摄像头时生成占位黑帧，方便演示模式跑通
    els.canvas.width = 320;
    els.canvas.height = 180;
    const ctx = els.canvas.getContext("2d");
    ctx.fillStyle = "#111";
    ctx.fillRect(0, 0, 320, 180);
    return els.canvas.toDataURL("image/jpeg", 0.7);
  }
  const scale = Math.min(1, maxWidth / video.videoWidth);
  els.canvas.width = Math.round(video.videoWidth * scale);
  els.canvas.height = Math.round(video.videoHeight * scale);
  const ctx = els.canvas.getContext("2d");
  ctx.drawImage(video, 0, 0, els.canvas.width, els.canvas.height);
  return els.canvas.toDataURL("image/jpeg", 0.72);
}

// ===== 3. 画面防抖静止检测（0.9s 稳定 + 6s 冷却） =====
const diffCanvas = document.createElement("canvas");
diffCanvas.width = 64;
diffCanvas.height = 36;
const diffCtx = diffCanvas.getContext("2d", { willReadFrequently: true });

setInterval(() => {
  if (!state.autoEnabled || !els.video.videoWidth || state.analyzing) return;

  diffCtx.drawImage(els.video, 0, 0, 64, 36);
  const cur = diffCtx.getImageData(0, 0, 64, 36).data;
  const now = Date.now();

  if (state.prevSmallFrame) {
    let diffSum = 0;
    for (let i = 0; i < cur.length; i += 4) {
      diffSum += Math.abs(cur[i] - state.prevSmallFrame[i]);
    }
    const avgDiff = diffSum / (64 * 36);

    if (avgDiff < 12) {
      if (!state.stableSince) state.stableSince = now;
      const stableMs = now - state.stableSince;
      const cooldownLeft = Math.max(0, 6000 - (now - state.lastAnalyzeTs));
      if (stableMs >= 900 && cooldownLeft === 0) {
        els.stabilityText.textContent = "防抖自动抽帧：画面稳定，正在分析...";
        triggerAnalyze("proactive");
        state.stableSince = 0;
      } else if (cooldownLeft > 0) {
        els.stabilityText.textContent = `防抖自动抽帧：冷却中 ${(cooldownLeft / 1000).toFixed(1)}s`;
      } else {
        els.stabilityText.textContent = `防抖自动抽帧：保持稳定 ${(stableMs / 1000).toFixed(1)}s`;
      }
    } else {
      state.stableSince = 0;
      els.stabilityText.textContent = "防抖自动抽帧：镜头移动中，等待稳定...";
    }
  }
  state.prevSmallFrame = new Uint8ClampedArray(cur);
}, 250);

// ===== 4. 调用后端多模态分析 =====
function updateCoach(tag, text) {
  els.coachModeTag.textContent = tag;
  els.coachText.textContent = text;
}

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

async function triggerAnalyze(mode = "proactive", question = null) {
  if (state.analyzing) return;
  state.analyzing = true;
  state.lastAnalyzeTs = Date.now();
  els.analyzeNowBtn.disabled = true;

  const modeLabel = mode === "qa" ? "随时问答" : "主动指导";
  updateCoach(modeLabel, "AI 正在看画面...");

  const { ref_mode, references } = getRefPayload();
  const payload = {
    frame_base64: captureFrameBase64(),
    mode,
    question,
    ref_mode,
    references,
    mock_mode: els.mockToggle.checked,
  };

  try {
    const resp = await fetch(`${API_BASE}/api/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const tag = data.used_mock ? `${modeLabel} · 演示` : `${modeLabel} · ${data.model}`;
    updateCoach(tag, data.instruction);
    speak(data.instruction);
  } catch (err) {
    // 后端未启动时自动前端兜底，确保演示不翻车
    const fallback = mode === "qa"
      ? "手机压低一点、人往右站半步会更好看！"
      : "往左移半步，手机压低一点显腿长";
    updateCoach(`${modeLabel} · 本地兜底`, fallback);
    speak(fallback);
    console.warn("Backend unreachable, used local fallback:", err);
  } finally {
    state.analyzing = false;
    els.analyzeNowBtn.disabled = false;
  }
}

// ===== 5. 参考图上传（单图一键复刻 / 多图标签拆解） =====
function renderReferences() {
  if (state.references.length === 0) {
    els.fullCloneBtn.classList.add("hidden");
    els.refList.innerHTML =
      '<div class="ref-empty">未选择参考图（单张支持一键复刻，2~3 张支持按构图/光影/姿势/景别拆解）</div>';
    return;
  }

  if (state.references.length === 1) {
    els.fullCloneBtn.classList.remove("hidden");
    els.fullCloneBtn.classList.toggle("active", state.fullCloneActive);
  } else {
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
    renderReferences();
  }
});

els.fullCloneBtn.addEventListener("click", () => {
  state.fullCloneActive = !state.fullCloneActive;
  renderReferences();
  if (state.fullCloneActive) {
    updateCoach("单图一键复刻", "已开启全面复刻模式，准备按参考图指导");
  }
});

// ===== 6. 语音提问（打断当前播报） =====
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

els.voiceAskBtn.addEventListener("click", () => {
  stopSpeech(); // 检测到用户开口/点击提问立刻打断当前 TTS
  if (!SpeechRecognition) {
    updateCoach("语音提问", "当前浏览器不支持语音识别，请使用右侧输入框提问");
    els.textAskInput.focus();
    return;
  }
  const recog = new SpeechRecognition();
  recog.lang = "zh-CN";
  recog.interimResults = false;
  els.voiceAskBtn.textContent = "🎙️ 正在听...";
  recog.onresult = (event) => {
    const question = event.results[0][0].transcript;
    els.textAskInput.value = question;
    triggerAnalyze("qa", question);
  };
  recog.onerror = () => {
    updateCoach("语音提问", "未听清，请重试或直接输入文字提问");
  };
  recog.onend = () => {
    els.voiceAskBtn.textContent = "🎙️ 按住/点击提问";
  };
  recog.start();
});

els.textAskBtn.addEventListener("click", () => {
  const q = els.textAskInput.value.trim();
  if (!q) return;
  stopSpeech();
  triggerAnalyze("qa", q);
});

els.textAskInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") els.textAskBtn.click();
});

// ===== 7. 基础控制按钮 =====
els.startCamBtn.addEventListener("click", startCamera);

els.switchCamBtn.addEventListener("click", () => {
  state.facingMode = state.facingMode === "environment" ? "user" : "environment";
  startCamera();
});

els.ttsToggleBtn.addEventListener("click", () => {
  state.ttsEnabled = !state.ttsEnabled;
  els.ttsToggleBtn.classList.toggle("active", state.ttsEnabled);
  els.ttsToggleBtn.textContent = state.ttsEnabled ? "🔊" : "🔇";
  if (!state.ttsEnabled) stopSpeech();
});

els.autoModeBtn.addEventListener("click", () => {
  state.autoEnabled = !state.autoEnabled;
  els.autoModeBtn.textContent = state.autoEnabled ? "自动防抖：开" : "自动防抖：关";
  els.stabilityText.textContent = state.autoEnabled
    ? "防抖自动抽帧：监测中..."
    : "防抖自动抽帧：已关闭";
});

els.analyzeNowBtn.addEventListener("click", () => triggerAnalyze("proactive"));

// ===== 8. 接收首页选中的参考图（sessionStorage "apc_refs"）=====
(function loadRefsFromHome() {
  try {
    const raw = sessionStorage.getItem("apc_refs");
    if (!raw) return;
    sessionStorage.removeItem("apc_refs");
    const list = JSON.parse(raw);
    list.slice(0, 3).forEach((r, i) => {
      state.references.push({ id: `home-${Date.now()}-${i}`, dataUrl: r.dataUrl, tags: r.tags || [] });
    });
    state.fullCloneActive = state.references.length === 1;
    renderReferences();
    updateCoach(
      state.fullCloneActive ? "单图一键复刻" : "多图要素融合",
      state.fullCloneActive ? "已带入 1 张参考图，开启相机后点「立即指导」" : "已带入参考图，可在下方调整标签"
    );
  } catch (err) {
    console.warn("load refs from home failed", err);
  }
})();
