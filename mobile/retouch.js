const API_BASE = window.location.origin.startsWith("http") ? "" : "http://localhost:5173";

const PARAM_META = {
  exposure: { agent: "AI-曝光", name: "曝光", min: -1.0, max: 1.0, step: 0.05, color: "#c6a97c", spawn: [0.22, 0.22] },
  warmth: { agent: "AI-色温", name: "色温", min: -40, max: 40, step: 1, color: "#93a48f", spawn: [0.76, 0.24] },
  contrast: { agent: "AI-对比", name: "对比度", min: -30, max: 30, step: 1, color: "#b08a7a", spawn: [0.26, 0.62] },
  saturation: { agent: "AI-色彩", name: "饱和度", min: -30, max: 30, step: 1, color: "#8fae94", spawn: [0.74, 0.64] },
};

const $ = (id) => document.getElementById(id);
const canvas = $("photoCanvas");
const ctx = canvas.getContext("2d");

const state = {
  img: new Image(),
  styleHint: "杂志清冷胶片",
  showOriginal: false,
  animId: 0,
  items: [], // { key, target, current, enabled, reason }
  lastPlanKey: "",
  lastSpeakKey: "",
  retouchBusy: false,
  retouchQueued: false,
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
async function resolveInitialPhoto() {
  const id = new URLSearchParams(location.search).get('draft');
  if (id) {
    const photo = await draftsDB.get(id).catch(() => null);
    if (!photo) toast('没有找到这张草稿，请返回首页重新选择');
    return photo;
  }
  try {
    const s = sessionStorage.getItem("apc_retouch_src");
    if (s) return s;
    const drafts = await draftsDB.list();
    if (drafts.length > 0) return await draftsDB.get(drafts[0].id);
  } catch (_) {}
  return "assets/refs/ref-street.jpg";
}

// ===== 2. 非破坏性实时参数渲染（60fps 与鼠标集群滑轨严格同步）=====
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

  const brightness = Math.max(0.5, 1 + exp * 0.36);
  const contrast = Math.max(0.5, 1 + con / 100);
  const saturate = Math.max(0, 1 + sat / 100);

  ctx.filter = `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)})`;
  ctx.drawImage(state.img, 0, 0, w, h);
  ctx.filter = "none";

  if (Math.abs(warm) > 0.4) {
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    const alpha = Math.min(0.4, (Math.abs(warm) / 40) * 0.36);
    ctx.fillStyle = warm > 0 ? `rgba(255, 176, 88, ${alpha})` : `rgba(110, 168, 255, ${alpha})`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
}

function fmtVal(key, v) {
  const num = key === "exposure" ? Number(v).toFixed(2) : String(Math.round(v));
  return Number(v) > 0 ? `+${num}` : num;
}

function valToPct(meta, val) {
  const clamped = Math.max(meta.min, Math.min(meta.max, val));
  return ((clamped - meta.min) / (meta.max - meta.min)) * 100;
}

// 更新单行滑轨的视觉滑块位置、双向填充条与数值文本
function updateTrackVisual(idx) {
  const it = state.items[idx];
  if (!it) return;
  const meta = PARAM_META[it.key] || PARAM_META.exposure;
  const pct = valToPct(meta, it.current);
  const zeroPct = valToPct(meta, 0);

  const thumb = $(`thumb-${idx}`);
  const fill = $(`fill-${idx}`);
  const pval = $(`pval-${idx}`);
  const sl = document.querySelector(`[data-slide="${idx}"]`);

  if (thumb) thumb.style.left = `${pct}%`;
  if (fill) {
    const left = Math.min(zeroPct, pct);
    const width = Math.abs(pct - zeroPct);
    fill.style.left = `${left}%`;
    fill.style.width = `${width}%`;
  }
  if (pval) pval.textContent = fmtVal(it.key, it.current);
  if (sl) sl.value = it.current;
}

// ===== 3. 渲染定制高精度参数滑轨清单 =====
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
        <div class="track-wrap" id="twrap-${idx}">
          <div class="track-rail" id="trail-${idx}">
            <i class="track-zero"></i>
            <div class="track-fill" id="fill-${idx}"></div>
            <div class="track-thumb" id="thumb-${idx}"></div>
          </div>
          <input type="range" class="plan-slider" data-slide="${idx}"
            min="${meta.min}" max="${meta.max}" step="${meta.step}" value="${it.current}" />
        </div>
      </div>`;
    })
    .join("");

  state.items.forEach((_, idx) => updateTrackVisual(idx));
}

function getPlanKey(items = state.items) {
  return items
    .map((it) => `${it.key}:${it.target}:${it.enabled ? 1 : 0}`)
    .sort()
    .join("|") + `::${state.styleHint}`;
}

function debounceRetouchRun(opts = {}) {
  const { forceReanalyze = false, replayOnly = false } = opts;
  if (state.retouchBusy) {
    state.retouchQueued = true;
    return;
  }
  state.retouchBusy = true;
  Promise.resolve()
    .then(async () => {
      if (replayOnly && state.items.length > 0) {
        state.animId++;
        $("cursorLayer").innerHTML = "";
        requestAnimationFrame(() => playCursorSwarmOnSliders());
        return;
      }
      await runAiRetouch(forceReanalyze);
    })
    .finally(() => {
      state.retouchBusy = false;
      if (state.retouchQueued) {
        state.retouchQueued = false;
        debounceRetouchRun({ forceReanalyze: false, replayOnly: false });
      }
    });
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
  $(`pitem-${idx}`).classList.remove("off");
  $(`pitem-${idx}`).querySelector(".switch").classList.add("on");
  updateTrackVisual(idx);
  renderCanvas();
});

// ===== 4. AI 鼠标集群协同拉滑条核心引擎 =====
// 读取第 idx 根滑轨在给定数值 val 时，滑块圆心在 #appRoot 坐标系下的精确像素坐标 (x, y)
function getThumbCoordsInApp(idx, val) {
  const appRect = $("appRoot").getBoundingClientRect();
  const rail = $(`trail-${idx}`);
  const it = state.items[idx];
  const meta = PARAM_META[it.key] || PARAM_META.exposure;
  if (!rail) return { x: appRect.width / 2, y: appRect.height * 0.7, appW: appRect.width };
  const r = rail.getBoundingClientRect();
  const pct = valToPct(meta, val) / 100;
  return {
    x: r.left - appRect.left + r.width * pct,
    y: r.top - appRect.top + r.height / 2,
    appW: appRect.width,
  };
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}
function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function playCursorSwarmOnSliders() {
  const runId = ++state.animId;
  const layer = $("cursorLayer");
  const hud = $("swarmHud");
  const hudTxt = $("swarmText");
  layer.innerHTML = "";

  if (state.items.length === 0) return;

  const appRect = $("appRoot").getBoundingClientRect();
  const photoRect = $("photoBox").getBoundingClientRect();

  // 先把所有参数归零，准备让 AI 鼠标集群从 0 位置真实拉到目标值
  state.items.forEach((it, idx) => {
    it.current = 0;
    it.enabled = true;
    updateTrackVisual(idx);
  });
  renderCanvas();

  hud.classList.add("running");
  hudTxt.textContent = `AI 鼠标集群协同拉轨中 · ${state.items.length} 线程`;

  // 创建 4 个带独立署名的矢量鼠标指针（尖端在 SVG (2,2)，对准滑块圆心）
  const agents = state.items.map((it, idx) => {
    const meta = PARAM_META[it.key] || PARAM_META.exposure;
    const startX = photoRect.left - appRect.left + photoRect.width * meta.spawn[0];
    const startY = photoRect.top - appRect.top + photoRect.height * meta.spawn[1];

    const el = document.createElement("div");
    el.className = "ai-cursor";
    el.style.setProperty("--cc", meta.color);
    el.style.setProperty("--x", `${startX}px`);
    el.style.setProperty("--y", `${startY}px`);
    el.innerHTML = `
      <svg class="cursor-ptr" viewBox="0 0 24 24" fill="${meta.color}" stroke="#0a0b0f" stroke-width="1.8" stroke-linejoin="round">
        <path d="M2 2l17 6.8-7.6 2.5L8.8 19z"/>
      </svg>
      <span class="ai-cursor-tag" id="ctag-${idx}">${meta.agent} · 准备</span>`;
    layer.appendChild(el);
    requestAnimationFrame(() => el.classList.add("show"));

    // 每个 Agent 略微错峰 70ms，呈现出真实的集群协同节奏感而非死板机械同步
    return {
      el,
      idx,
      it,
      meta,
      startX,
      startY,
      delay: idx * 75,
    };
  });

  const FLY_MS = 560;   // 阶段 1：从照片观察点俯冲飞向各自滑轨的 0 点滑块
  const LOCK_MS = 180;  // 阶段 2：针尖扣住滑块下压锁定
  const DRAG_MS = 1380; // 阶段 3：紧扣滑块水平拖动到目标参数，画面同步实时调色
  const HOLD_MS = 650;  // 阶段 4：完成展示后优雅退场
  const t0 = performance.now();

  function tick(now) {
    if (runId !== state.animId) return;
    let allDone = true;

    for (const ag of agents) {
      const elapsed = now - t0 - ag.delay;
      const card = $(`pitem-${ag.idx}`);
      const ctag = $(`ctag-${ag.idx}`);
      const zeroPos = getThumbCoordsInApp(ag.idx, 0);

      if (elapsed < 0) {
        allDone = false;
        continue;
      }

      if (elapsed < FLY_MS) {
        // 阶段 1：带微弧度贝塞尔轨迹飞向滑轨 0 点滑块
        allDone = false;
        const p = easeOutCubic(elapsed / FLY_MS);
        const arcX = Math.sin(p * Math.PI) * (ag.idx % 2 === 0 ? -24 : 24);
        const x = ag.startX + (zeroPos.x - ag.startX) * p + arcX;
        const y = ag.startY + (zeroPos.y - ag.startY) * p;
        ag.el.style.setProperty("--x", `${x.toFixed(1)}px`);
        ag.el.style.setProperty("--y", `${y.toFixed(1)}px`);
        ag.el.classList.toggle("flip-left", x > zeroPos.appW - 125);
      } else if (elapsed < FLY_MS + LOCK_MS) {
        // 阶段 2：精准吸附在滑块圆心，按下锁定
        allDone = false;
        ag.el.style.setProperty("--x", `${zeroPos.x.toFixed(1)}px`);
        ag.el.style.setProperty("--y", `${zeroPos.y.toFixed(1)}px`);
        ag.el.classList.add("pressing");
        if (card) card.classList.add("active-drag");
        if (ctag) ctag.textContent = `${ag.meta.agent} · 0`;
      } else if (elapsed < FLY_MS + LOCK_MS + DRAG_MS) {
        // 阶段 3：真实拉动滑块！鼠标坐标与滑块圆心 1:1 咬合移动
        allDone = false;
        const dp = easeInOutCubic((elapsed - FLY_MS - LOCK_MS) / DRAG_MS);
        ag.it.current = ag.it.target * dp;
        updateTrackVisual(ag.idx);

        const curPos = getThumbCoordsInApp(ag.idx, ag.it.current);
        ag.el.style.setProperty("--x", `${curPos.x.toFixed(1)}px`);
        ag.el.style.setProperty("--y", `${curPos.y.toFixed(1)}px`);
        ag.el.classList.toggle("flip-left", curPos.x > curPos.appW - 125);
        if (ctag) ctag.textContent = `${ag.meta.name} ${fmtVal(ag.it.key, ag.it.current)}`;
      } else if (elapsed < FLY_MS + LOCK_MS + DRAG_MS + HOLD_MS) {
        // 阶段 4：拉到位松开按键，短暂停留展示成果
        allDone = false;
        ag.it.current = ag.it.target;
        updateTrackVisual(ag.idx);
        const endPos = getThumbCoordsInApp(ag.idx, ag.it.target);
        ag.el.style.setProperty("--x", `${endPos.x.toFixed(1)}px`);
        ag.el.style.setProperty("--y", `${endPos.y.toFixed(1)}px`);
        ag.el.classList.remove("pressing");
        if (card) card.classList.remove("active-drag");
        if (ctag) ctag.textContent = `✓ ${ag.meta.name} ${fmtVal(ag.it.key, ag.it.target)}`;
      } else {
        ag.el.classList.remove("show", "pressing");
        if (card) card.classList.remove("active-drag");
      }
    }

    renderCanvas();

    if (!allDone) {
      requestAnimationFrame(tick);
    } else {
      hud.classList.remove("running");
      hudTxt.textContent = `集群调色完成 · 可手动拉轨微调`;
    }
  }

  requestAnimationFrame(tick);
}

// ===== 5. 调用豆包 2.1-Pro 生成可追溯参数清单 + 豆包真人语音播报 =====
async function speakSummary(text) {
  const speakKey = `${state.styleHint}::${text}`;
  if (state.lastSpeakKey === speakKey) return;
  state.lastSpeakKey = speakKey;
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

async function runAiRetouch(forceReanalyze = false) {
  const btn = $("runAiBtn");
  btn.disabled = true;
  $("swarmHud").classList.add("running");
  $("swarmText").textContent = "豆包 2.1-Pro 分析光影中...";
  $("planTitle").textContent = `正在定制「${state.styleHint}」集群调色方案...`;

  const prevPlanKey = state.lastPlanKey;

  const tmp = document.createElement("canvas");
  const scale = Math.min(1, 640 / (state.img.naturalWidth || 640));
  tmp.width = Math.round((state.img.naturalWidth || 640) * scale);
  tmp.height = Math.round((state.img.naturalHeight || 800) * scale);
  tmp.getContext("2d").drawImage(state.img, 0, 0, tmp.width, tmp.height);
  const b64 = tmp.toDataURL("image/jpeg", 0.75);

  let plan = null;
  let modelName = "豆包 2.1-Pro";
  try {
    const resp = await fetch(`${API_BASE}/api/retouch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_base64: b64, style_hint: state.styleHint }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    plan = data.plan;
    modelName = data.used_mock ? "预设集群" : "豆包 2.1-Pro";
  } catch (_) {
    plan = [
      { key: "exposure", value: 0.25, reason: "提亮面部通透感" },
      { key: "warmth", value: -12, reason: "注入清冷胶片感" },
      { key: "contrast", value: 11, reason: "拉开光影立体度" },
      { key: "saturation", value: -9, reason: "克制色彩更高级" },
    ];
    modelName = "预设集群";
  }

  const nextItems = (plan || [])
    .filter((p) => PARAM_META[p.key])
    .map((p) => ({
      key: p.key,
      target: Number(p.value) || 0,
      current: 0,
      enabled: true,
      reason: p.reason || "优化画面质感",
    }));

  const nextKey = getPlanKey(nextItems);
  const planChanged = forceReanalyze || nextKey !== prevPlanKey;
  state.items = nextItems;
  state.lastPlanKey = nextKey;

  $("planTitle").textContent = `${modelName} · 「${state.styleHint}」可追溯清单`;
  renderPlanList();
  renderCanvas();
  // 只有方案真的变化才重新播报/重演；否则只重演动效，不重复修图和语音
  requestAnimationFrame(() => playCursorSwarmOnSliders());
  if (planChanged) {
    await speakSummary(`AI鼠标集群正在为你拉动四项${state.styleHint}参数。`);
  }
  btn.disabled = false;
}

// ===== 6. 交互绑定：风格切换 / 按住对比原图 / 全部归零 / 保存成片 =====
$("styleChips").addEventListener("click", (e) => {
  const btn = e.target.closest(".s-chip");
  if (!btn) return;
  document.querySelectorAll(".s-chip").forEach((c) => c.classList.remove("active"));
  btn.classList.add("active");
  state.styleHint = btn.dataset.style;
  debounceRetouchRun({ forceReanalyze: true, replayOnly: false });
});

$("runAiBtn").addEventListener("click", () => {
  // 如果已有方案，直接重演鼠标集群拉滑条动画（0 等待，极度丝滑！）；长按或换风格才重新请求模型
  if (state.items.length > 0) {
    debounceRetouchRun({ replayOnly: true });
  } else {
    debounceRetouchRun({ forceReanalyze: true, replayOnly: false });
  }
});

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
  state.animId++;
  $("cursorLayer").innerHTML = "";
  $("swarmHud").classList.remove("running");
  $("swarmText").textContent = "参数已归零 · 点「集群调色」重演";
  state.items.forEach((it, idx) => {
    it.current = 0;
    updateTrackVisual(idx);
  });
  renderCanvas();
  toast("所有滑轨已归零");
});

$("saveBtn").addEventListener("click", async () => {
  if (!state.img.naturalWidth) return;
  const outDataUrl = canvas.toDataURL("image/jpeg", 0.88);
  const thumbCanvas = document.createElement("canvas");
  const sc = Math.min(1, 320 / canvas.width);
  thumbCanvas.width = Math.round(canvas.width * sc);
  thumbCanvas.height = Math.round(canvas.height * sc);
  thumbCanvas.getContext("2d").drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumbUrl = thumbCanvas.toDataURL("image/jpeg", 0.74);

  const draft = {
    id: `retouch-${Date.now()}`,
    thumb: thumbUrl,
    photo: outDataUrl,
    title: `${state.styleHint}`,
    ts: Date.now(),
  };
  $('saveBtn').disabled = true;
  try { await draftsDB.save([draft]); }
  catch { $('saveBtn').disabled = false; return toast('保存失败，请检查本机存储空间'); }

  toast("成片已存入草稿箱 ");
  setTimeout(() => { location.href = "index.html"; }, 850);
});

state.img.crossOrigin = "anonymous";
state.img.onload = () => {
  const maxSide = 2560;
  const scale = Math.min(1, maxSide / Math.max(state.img.naturalWidth, state.img.naturalHeight));
  canvas.width = Math.round(state.img.naturalWidth * scale);
  canvas.height = Math.round(state.img.naturalHeight * scale);
  renderCanvas();
  debounceRetouchRun({ forceReanalyze: true, replayOnly: false });
};
resolveInitialPhoto().then(src => { if (src) state.img.src = src; });
