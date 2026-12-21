const API_BASE = window.location.origin.startsWith("http") ? "" : "http://localhost:5173";

const PARAM_META = {
  exposure: { name: "曝光", min: -1.0, max: 1.0, step: 0.05, color: "#e8c98a", pos: [-78, -56] },
  warmth: { name: "色温", min: -40, max: 40, step: 1, color: "#8aa4ff", pos: [54, -44] },
  contrast: { name: "对比度", min: -30, max: 30, step: 1, color: "#ff9ab5", pos: [-66, 48] },
  saturation: { name: "饱和度", min: -30, max: 30, step: 1, color: "#7be0a4", pos: [48, 56] },
};

const $ = (id) => document.getElementById(id);
const canvas = $("photoCanvas");
const ctx = canvas.getContext("2d");

const state = {
  img: new Image(),
  styleHint: "杂志清冷胶片",
  showOriginal: false,
  items: [], // { key, label, target, current, enabled, reason, color }
};

let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2000);
}

// ===== 1. 加载待修照片（优先 sessionStorage -> 最新草稿 -> 杂志样张兜底）=====
function resolveInitialPhoto() {
  try {
    const s = sessionStorage.getItem("apc_retouch_src");
    if (s) return s;
    const drafts = JSON.parse(localStorage.getItem("apc_drafts") || "[]");
    if (drafts.length > 0) return drafts[0].photo || drafts[0].thumb;
  } catch (_) {}
  return "assets/refs/ref-street.jpg";
}

// ===== 2. 非破坏性实时参数渲染（Canvas 滤镜 + 冷暖色温叠加）=====
function renderCanvas() {
  if (!state.img.naturalWidth) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (state.showOriginal || state.items.length === 0) {
    ctx.filter = "none";
    ctx.drawImage(state.img, 0, 0, w, h);
    return;
  }

  let exp = 0;
  let warm = 0;
  let con = 0;
  let sat = 0;
  for (const it of state.items) {
    if (!it.enabled) continue;
    if (it.key === "exposure") exp = it.current;
    if (it.key === "warmth") warm = it.current;
    if (it.key === "contrast") con = it.current;
    if (it.key === "saturation") sat = it.current;
  }

  const brightness = Math.max(0.5, 1 + exp * 0.35);
  const contrast = Math.max(0.5, 1 + con / 100);
  const saturate = Math.max(0, 1 + sat / 100);

  ctx.filter = `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)})`;
  ctx.drawImage(state.img, 0, 0, w, h);
  ctx.filter = "none";

  // 冷暖色温层（正值琥珀暖调，负值清冷胶片蓝调）
  if (Math.abs(warm) > 0.5) {
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    const alpha = Math.min(0.38, (Math.abs(warm) / 40) * 0.34);
    ctx.fillStyle = warm > 0 ? `rgba(255, 176, 88, ${alpha})` : `rgba(110, 168, 255, ${alpha})`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
}

function fmtVal(key, v) {
  const num = key === "exposure" ? Number(v).toFixed(2) : String(Math.round(v));
  return Number(v) > 0 ? `+${num}` : num;
}

// ===== 3. 渲染可追溯清单 UI =====
function renderPlanList() {
  const list = $("planList");
  list.innerHTML = state.items
    .map((it, idx) => {
      const meta = PARAM_META[it.key] || PARAM_META.exposure;
      return `
      <div class="plan-item ${it.enabled ? "" : "off"}" id="pitem-${idx}" style="--cc:${meta.color}">
        <div class="plan-row1">
          <div class="plan-left">
            <span class="c-dot"></span>
            <span class="plan-name">${meta.name}</span>
            <span class="plan-reason">· ${it.reason || "优化画面层次"}</span>
          </div>
          <div class="plan-right">
            <span class="plan-val" id="pval-${idx}">${fmtVal(it.key, it.current)}</span>
            <button class="switch ${it.enabled ? "on" : ""}" data-toggle="${idx}" aria-label="开关该项参数"></button>
          </div>
        </div>
        <input type="range" class="plan-slider" data-slide="${idx}"
          min="${meta.min}" max="${meta.max}" step="${meta.step}" value="${it.current}" />
      </div>`;
    })
    .join("");
}

$("planList").addEventListener("click", (e) => {
  const sw = e.target.closest("[data-toggle]");
  if (!sw) return;
  const idx = Number(sw.dataset.toggle);
  const it = state.items[idx];
  if (!it) return;
  it.enabled = !it.enabled;
  sw.classList.toggle("on", it.enabled);
  $(`pitem-${idx}`).classList.toggle("off", !it.enabled);
  renderCanvas();
});

$("planList").addEventListener("input", (e) => {
  const sl = e.target.closest("[data-slide]");
  if (!sl) return;
  const idx = Number(sl.dataset.slide);
  const it = state.items[idx];
  if (!it) return;
  it.current = Number(sl.value);
  it.enabled = true;
  $(`pval-${idx}`).textContent = fmtVal(it.key, it.current);
  $(`pitem-${idx}`).classList.remove("off");
  $(`pitem-${idx}`).querySelector(".switch").classList.add("on");
  renderCanvas();
});

// ===== 4. 多彩色光标同步拖动动画（纯前端由同一份清单驱动，画面实时同步变化！）=====
function playMultiCursorAnimation() {
  const layer = $("cursorLayer");
  layer.innerHTML = "";

  const cursorEls = state.items.map((it, idx) => {
    const meta = PARAM_META[it.key] || PARAM_META.exposure;
    const el = document.createElement("div");
    el.className = "ai-cursor";
    el.style.setProperty("--cc", meta.color);
    el.style.setProperty("--cx", "0px");
    el.style.setProperty("--cy", "0px");
    el.innerHTML = `
      <svg viewBox="0 0 24 24" fill="${meta.color}" stroke="#0a0b0f" stroke-width="1.6">
        <path d="M4 3l16 7.5-7.2 2.1L10.5 20z"/>
      </svg>
      <span class="ai-cursor-tag" id="ctag-${idx}">${meta.name} 0</span>`;
    layer.appendChild(el);

    // 飞向各自负责区域
    requestAnimationFrame(() => {
      el.style.setProperty("--cx", `${meta.pos[0]}px`);
      el.style.setProperty("--cy", `${meta.pos[1]}px`);
    });
    return { el, meta, idx };
  });

  state.items.forEach((_, idx) => {
    const card = $(`pitem-${idx}`);
    if (card) card.classList.add("active-drag");
  });

  const t0 = performance.now();
  const dur = 1500;

  function step(now) {
    const p = Math.min(1, (now - t0) / dur);
    const ease = 1 - Math.pow(1 - p, 3);

    state.items.forEach((it, idx) => {
      it.current = it.target * ease;
      const meta = PARAM_META[it.key] || PARAM_META.exposure;
      const dragOffset = ease * 36;
      cursorEls[idx].el.style.setProperty("--cx", `${meta.pos[0] + dragOffset}px`);

      const ctag = $(`ctag-${idx}`);
      if (ctag) ctag.textContent = `${meta.name} ${fmtVal(it.key, it.current)}`;
      const pval = $(`pval-${idx}`);
      if (pval) pval.textContent = fmtVal(it.key, it.current);
      const sl = document.querySelector(`[data-slide="${idx}"]`);
      if (sl) sl.value = it.current;
    });

    renderCanvas();

    if (p < 1) {
      requestAnimationFrame(step);
    } else {
      state.items.forEach((it, idx) => {
        it.current = it.target;
        const card = $(`pitem-${idx}`);
        if (card) card.classList.remove("active-drag");
      });
      renderCanvas();
      setTimeout(() => {
        cursorEls.forEach((c) => { c.el.style.opacity = "0"; });
      }, 950);
    }
  }

  setTimeout(() => requestAnimationFrame(step), 320);
}

// ===== 5. 调用豆包 2.1-Pro 生成可追溯参数清单 + 豆包真人语音总结 =====
async function speakSummary(text) {
  try {
    const r = await fetch(`${API_BASE}/api/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (r.ok && (r.headers.get("content-type") || "").includes("audio")) {
      const url = URL.createObjectURL(await r.blob());
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      audio.play().catch(() => {});
    }
  } catch (_) {}
}

async function runAiRetouch() {
  $("runAiBtn").disabled = true;
  $("planTitle").textContent = `豆包 2.1-Pro 正在定制「${state.styleHint}」清单...`;

  // 将当前原图缩放到 640px 发给后端分析，速度快不占带宽
  const tmp = document.createElement("canvas");
  const scale = Math.min(1, 640 / (state.img.naturalWidth || 640));
  tmp.width = Math.round((state.img.naturalWidth || 640) * scale);
  tmp.height = Math.round((state.img.naturalHeight || 800) * scale);
  tmp.getContext("2d").drawImage(state.img, 0, 0, tmp.width, tmp.height);
  const b64 = tmp.toDataURL("image/jpeg", 0.75);

  let plan = null;
  let modelName = "doubao-seed-2-1-pro";
  try {
    const resp = await fetch(`${API_BASE}/api/retouch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_base64: b64, style_hint: state.styleHint }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    plan = data.plan;
    modelName = data.used_mock ? "预设清单" : "豆包 2.1-Pro";
  } catch (_) {
    plan = [
      { key: "exposure", value: 0.25, reason: "提亮面部通透感" },
      { key: "warmth", value: -10, reason: "注入清冷胶片感" },
      { key: "contrast", value: 9, reason: "拉开光影立体度" },
      { key: "saturation", value: -8, reason: "克制色彩更高级" },
    ];
    modelName = "本地预设";
  }

  state.items = (plan || [])
    .filter((p) => PARAM_META[p.key])
    .map((p) => ({
      key: p.key,
      target: Number(p.value) || 0,
      current: 0,
      enabled: true,
      reason: p.reason || "优化画面质感",
    }));

  $("planTitle").textContent = `${modelName} · 「${state.styleHint}」可追溯清单`;
  renderPlanList();
  renderCanvas();
  playMultiCursorAnimation();
  speakSummary(`已按${state.styleHint}完成四项调色，每一步都可以在下方开关对比。`);
  $("runAiBtn").disabled = false;
}

// ===== 6. 交互绑定：风格切换 / 按住看原图 / 全部归零 / 保存成片 =====
$("styleChips").addEventListener("click", (e) => {
  const btn = e.target.closest(".s-chip");
  if (!btn) return;
  document.querySelectorAll(".s-chip").forEach((c) => c.classList.remove("active"));
  btn.classList.add("active");
  state.styleHint = btn.dataset.style;
  runAiRetouch();
});

$("runAiBtn").addEventListener("click", runAiRetouch);

const setOrig = (flag) => {
  state.showOriginal = flag;
  $("origBadge").classList.toggle("hidden", !flag);
  renderCanvas();
};
$("compareBtn").addEventListener("pointerdown", () => setOrig(true));
$("compareBtn").addEventListener("pointerup", () => setOrig(false));
$("compareBtn").addEventListener("pointerleave", () => setOrig(false));
$("compareBtn").addEventListener("pointercancel", () => setOrig(false));

$("resetBtn").addEventListener("click", () => {
  state.items.forEach((it) => { it.current = 0; });
  renderPlanList();
  renderCanvas();
  toast("参数已全部归零");
});

$("saveBtn").addEventListener("click", () => {
  const outDataUrl = canvas.toDataURL("image/jpeg", 0.88);
  const thumbCanvas = document.createElement("canvas");
  const sc = Math.min(1, 320 / canvas.width);
  thumbCanvas.width = Math.round(canvas.width * sc);
  thumbCanvas.height = Math.round(canvas.height * sc);
  thumbCanvas.getContext("2d").drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumbUrl = thumbCanvas.toDataURL("image/jpeg", 0.74);

  let drafts = [];
  try { drafts = JSON.parse(localStorage.getItem("apc_drafts") || "[]"); } catch (_) {}
  drafts.unshift({
    id: `retouch-${Date.now()}`,
    thumb: thumbUrl,
    photo: outDataUrl,
    title: `${state.styleHint}`,
    ts: Date.now(),
  });
  try { localStorage.setItem("apc_drafts", JSON.stringify(drafts.slice(0, 12))); } catch (_) {}

  toast("已保存到草稿箱与相册 ✨");
  setTimeout(() => { location.href = "index.html"; }, 900);
});

// 初始化画布并自动开始一次多光标调色表演
state.img.crossOrigin = "anonymous";
state.img.onload = () => {
  const maxSide = 960;
  const scale = Math.min(1, maxSide / Math.max(state.img.naturalWidth, state.img.naturalHeight));
  canvas.width = Math.round(state.img.naturalWidth * scale);
  canvas.height = Math.round(state.img.naturalHeight * scale);
  renderCanvas();
  runAiRetouch();
};
state.img.src = resolveInitialPhoto();
