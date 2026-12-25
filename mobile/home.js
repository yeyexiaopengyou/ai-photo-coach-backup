// ===== 存储约定（首页 <-> 相机页 共用）=====
// sessionStorage "apc_refs"        : [{ dataUrl, tags }]  首页选中的参考图，相机页读取后清除
// sessionStorage "apc_retouch_src" : 导入修图暂存的图片
// localStorage   "apc_drafts"      : [{ id, thumb, title, ts }]  草稿箱

const MAX_REFS = 3;
const $ = (id) => document.getElementById(id);
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const buzz = (ms = 8) => navigator.vibrate && navigator.vibrate(ms);

/* ---------- 工具 ---------- */
let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2000);
}

function toJpegDataUrl(src, maxW = 640) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / img.width);
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}

/* ---------- 问候语 / 桌宠打字机 ---------- */
(function greeting() {
  const h = new Date().getHours();
  const map = h < 5 ? "NIGHT OWL" : h < 11 ? "GOOD MORNING" : h < 14 ? "GOOD NOON" : h < 18 ? "GOOD AFTERNOON" : "GOOD EVENING";
  $("eyebrow").textContent = map;
})();

const PETS = ["AI", "AI", "AI", "AI"];
const LINES = [
  "我给你当摄影副驾，开口就能问。",
  "选张喜欢的参考图，我帮你一键复刻。",
  "站在窗边，光线会温柔很多。",
  "放心拍，我会提醒你往哪走半步。",
  "拍完交给我，调色的每一步都看得见。",
];
let petIdx = 0;
let lineIdx = 0;
let typing = null;

function typeLine(text) {
  const el = $("petLine");
  const pet = $("pet");
  clearInterval(typing);
  el.textContent = "";
  if (reduceMotion) { el.textContent = text; return; }
  pet.classList.add("talk");
  let i = 0;
  typing = setInterval(() => {
    el.textContent = text.slice(0, ++i);
    if (i >= text.length) {
      clearInterval(typing);
      setTimeout(() => pet.classList.remove("talk"), 350);
    }
  }, 55);
}

setTimeout(() => typeLine(LINES[0]), 900);
setInterval(() => {
  lineIdx = (lineIdx + 1) % LINES.length;
  typeLine(LINES[lineIdx]);
}, 7000);

$("pet").addEventListener("click", () => {
  buzz(10);
  petIdx = (petIdx + 1) % PETS.length;
  $("petFace").textContent = PETS[petIdx];
  const pet = $("pet");
  pet.classList.remove("pop");
  void pet.offsetWidth;
  pet.classList.add("pop");
  lineIdx = (lineIdx + 1) % LINES.length;
  typeLine(LINES[lineIdx]);
});

/* ---------- 取景框：自动演示「看画面 -> 说建议 -> 锁定 -> 快门」 ---------- */
(function finderDemo() {
  const finder = $("finder");
  const stage = $("stage");
  const tip = $("tipText");
  const flash = $("flash");
  const steps = [
    { text: "主体左移半步", sx: "44px", sy: "0px" },
    { text: "手机压低一点", sx: "0px", sy: "-14px" },
    { text: "角度很棒，按快门", sx: "0px", sy: "0px" },
  ];
  let i = 0;
  function apply(n) {
    const s = steps[n];
    tip.classList.add("out");
    setTimeout(() => {
      tip.textContent = s.text;
      tip.classList.remove("out");
    }, 260);
    stage.style.setProperty("--sx", s.sx);
    stage.style.setProperty("--sy", s.sy);
    finder.dataset.state = String(n);
    if (n === 2) {
      setTimeout(() => {
        flash.classList.remove("fire");
        void flash.offsetWidth;
        flash.classList.add("fire");
      }, 950);
    }
  }
  apply(0);
  setInterval(() => {
    i = (i + 1) % steps.length;
    apply(i);
  }, 2800);
})();

/* ---------- 跟手高光 + 轻微 3D 倾斜 ---------- */
function bindSpotlight(el, tilt) {
  const move = (e) => {
    const p = e.touches ? e.touches[0] : e;
    const r = el.getBoundingClientRect();
    const x = (p.clientX - r.left) / r.width;
    const y = (p.clientY - r.top) / r.height;
    el.style.setProperty("--mx", x * 100 + "%");
    el.style.setProperty("--my", y * 100 + "%");
    el.style.setProperty("--glow", "1");
    if (tilt && !reduceMotion) {
      el.classList.add("tilting");
      el.style.setProperty("--ry", (x - 0.5) * 7 + "deg");
      el.style.setProperty("--rx", (0.5 - y) * 6 + "deg");
    }
  };
  const leave = () => {
    el.style.removeProperty("--glow");
    if (tilt) {
      el.classList.remove("tilting");
      el.style.setProperty("--rx", "0deg");
      el.style.setProperty("--ry", "0deg");
    }
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerdown", move);
  el.addEventListener("pointerleave", leave);
  el.addEventListener("pointerup", leave);
  el.addEventListener("pointercancel", leave);
}
bindSpotlight($("finder"), true);
document.querySelectorAll(".tile").forEach((t) => bindSpotlight(t, false));

/* ---------- 光圈转场进入相机 ---------- */
function irisTo(url, x, y, fallbackEl) {
  const iris = $("iris");
  const app = $("app").getBoundingClientRect();
  // 点击坐标缺失（键盘触发）、为 0，或落在触发元素之外（某些 WebView 缩放导致坐标失真）时，改用元素中心
  const box = (fallbackEl || $("shutter")).getBoundingClientRect();
  const inside = x >= box.left - 2 && x <= box.right + 2 && y >= box.top - 2 && y <= box.bottom + 2;
  if ((!x && !y) || !inside) {
    x = box.left + box.width / 2;
    y = box.top + box.height / 2;
  }
  const ox = x - app.left;
  const oy = y - app.top;
  buzz(14);
  if (reduceMotion) { location.href = url; return; }
  // 用一个圆形元素做 transform 缩放（比 clip-path 动画在各种缩放/DPR 下更稳），圆心 = 点击点
  const R = Math.hypot(Math.max(ox, app.width - ox), Math.max(oy, app.height - oy)) + 4;
  const dot = document.createElement("i");
  dot.className = "iris-dot";
  dot.style.cssText = `left:${ox}px;top:${oy}px;width:${2 * R}px;height:${2 * R}px;margin:${-R}px 0 0 ${-R}px;`;
  iris.appendChild(dot);
  dot.animate(
    [{ transform: "scale(0.001)" }, { transform: "scale(1)" }],
    { duration: 620, easing: "cubic-bezier(0.7, 0, 0.3, 1)", fill: "forwards" }
  );
  setTimeout(() => (location.href = url), 580);
}
["finder", "shutter"].forEach((id) => {
  $(id).addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    irisTo("camera.html", e.clientX, e.clientY, e.currentTarget);
  });
});
// 从相机返回（bfcache）时复位转场层
window.addEventListener("pageshow", () => { $("iris").innerHTML = ""; });

/* ---------- 杂志灵感库（严谨双层摄影分类：题材 Scene × 构图法则 Composition） ---------- */
const BUILTIN_REFS = [
  {
    issue: "NO.01",
    en: "BAZAAR PORTRAIT",
    title: "新中式茶室 · 窗格光影",
    scene: "人像",
    comp: "三分构图",
    lighting: "侧窗光影",
    presetTags: ["光影", "构图"],
    h: 236,
    src: "assets/refs/ref-window.jpg",
  },
  {
    issue: "NO.02",
    en: "WALLPAPER ARCH",
    title: "几何美术馆 · 光影阶梯",
    scene: "建筑空间",
    comp: "对角线构图",
    lighting: "斜射硬光",
    presetTags: ["构图", "光影"],
    h: 268,
    src: "assets/refs/ref-arch-diag.jpg",
  },
  {
    issue: "NO.03",
    en: "KINFOLK TABLE",
    title: "无花果茶席 · 静物光影",
    scene: "美食静物",
    comp: "三角形构图",
    lighting: "侧窗柔光",
    presetTags: ["构图", "光影"],
    h: 248,
    src: "assets/refs/ref-food-tri.jpg",
  },
  {
    issue: "NO.04",
    en: "VOGUE STREET",
    title: "都市摩登 · 低机位仰拍",
    scene: "人像",
    comp: "对称/引导线",
    lighting: "柔和天光",
    presetTags: ["景别", "姿势"],
    h: 274,
    src: "assets/refs/ref-street.jpg",
  },
  {
    issue: "NO.05",
    en: "ORIENTAL ARCH",
    title: "新中式飞檐 · 水院倒影",
    scene: "建筑空间",
    comp: "对称/引导线",
    lighting: "暮色暖灯",
    presetTags: ["构图", "景别"],
    h: 256,
    src: "assets/refs/ref-arch-sym.jpg",
  },
  {
    issue: "NO.06",
    en: "TEA FLATLAY",
    title: "青瓷茶点 · 俯拍光影",
    scene: "美食静物",
    comp: "对角线构图",
    lighting: "午后竹影",
    presetTags: ["构图", "景别"],
    h: 238,
    src: "assets/refs/ref-food-diag.jpg",
  },
  {
    issue: "NO.07",
    en: "GOLDEN HOUR",
    title: "滨江暮色 · 落日侧逆光",
    scene: "人像",
    comp: "三分构图",
    lighting: "黄金逆光",
    presetTags: ["光影", "姿势"],
    h: 252,
    src: "assets/refs/ref-sunset.jpg",
  },
  {
    issue: "NO.08",
    en: "T MINIMAL",
    title: "留白极简 · 建筑人像",
    scene: "人像",
    comp: "框式/留白",
    lighting: "天窗漫射",
    presetTags: ["构图", "景别"],
    h: 222,
    src: "assets/refs/ref-minimal.jpg",
  },
  {
    issue: "NO.09",
    en: "NEO NOIR",
    title: "夜色港风 · 冷暖霓虹",
    scene: "人像",
    comp: "三分构图",
    lighting: "冷暖霓虹",
    presetTags: ["光影", "景别"],
    h: 266,
    src: "assets/refs/ref-night.jpg",
  },
  {
    issue: "NO.10",
    en: "SUZHOU FILM",
    title: "新中式庭院 · 竹影月门",
    scene: "人像",
    comp: "框式/留白",
    lighting: "斑驳树影",
    presetTags: ["构图", "姿势"],
    h: 240,
    src: "assets/refs/ref-courtyard.jpg",
  },
];

const SCENES = ["全部", "人像", "建筑空间", "美食静物"];
const COMPS = ["全部构图", "三分构图", "对角线构图", "三角形构图", "对称/引导线", "框式/留白"];

function loadSavedCustomRefs() {
  try { return JSON.parse(localStorage.getItem("apc_custom_refs") || "[]"); } catch (_) { return []; }
}
function saveCustomRefs(allRefs) {
  const customs = allRefs.filter((r) => r.isCustom && !r.analyzing).slice(0, 6);
  try { localStorage.setItem("apc_custom_refs", JSON.stringify(customs)); } catch (_) {}
}

const state = {
  refs: [
    ...loadSavedCustomRefs(),
    ...BUILTIN_REFS.map((r, i) => ({
      id: `builtin-${i}`,
      issue: r.issue,
      en: r.en,
      title: r.title,
      scene: r.scene,
      comp: r.comp,
      lighting: r.lighting,
      presetTags: r.presetTags,
      h: r.h,
      src: r.src,
    })),
  ],
  selected: [],
  sceneFilter: "全部",
  compFilter: "全部构图",
  webQuery: "",
  webPage: 0,
  webLoading: false,
  webResults: [],
};

const els = {
  waterfall: $("waterfall"),
  sceneChips: $("sceneChips"),
  compChips: $("compChips"),
  bar: $("selectBar"),
};

function renderChips() {
  els.sceneChips.innerHTML =
    `<span class="axis-label">题材</span>` +
    SCENES.map(
      (s) => `<button class="chip ${s === state.sceneFilter ? "active" : ""}" data-scene="${s}">${s}</button>`
    ).join("");

  els.compChips.innerHTML =
    `<span class="axis-label">构图</span>` +
    COMPS.map(
      (c) => `<button class="chip sub ${c === state.compFilter ? "active" : ""}" data-comp="${c}">${c}</button>`
    ).join("");
}

els.sceneChips.addEventListener("click", (e) => {
  const c = e.target.closest("[data-scene]");
  if (!c) return;
  buzz(6);
  state.sceneFilter = c.dataset.scene;
  renderChips();
  renderWaterfall();
});

els.compChips.addEventListener("click", (e) => {
  const c = e.target.closest("[data-comp]");
  if (!c) return;
  buzz(6);
  state.compFilter = c.dataset.comp;
  renderChips();
  renderWaterfall();
});

let io = null;
function renderWaterfall() {
  if (io) io.disconnect();
  const baseList = state.webQuery
    ? state.webResults
    : [...state.refs, ...state.webResults];
  const list = state.webQuery
    ? baseList
    : baseList.filter((r) => {
        const matchScene = state.sceneFilter === "全部" || r.scene === state.sceneFilter;
        const matchComp = state.compFilter === "全部构图" || r.comp === state.compFilter;
        return matchScene && matchComp;
      });
  els.waterfall.innerHTML = "";
  if (list.length === 0) {
    els.waterfall.innerHTML =
      `<div class="waterfall-empty">${
        state.webQuery
          ? `未找到「${state.webQuery}」相关灵感，换个关键词试试`
          : `当前「${state.sceneFilter} × ${state.compFilter}」暂无本地样张<br/>点下方「探索全网更多灵感 探索全网更多灵感」直接全网拉取！`
      }</div>`;
    updateSelectionUI();
    return;
  }
  // 双列瀑布流：每张放进当前更矮的一列，阅读顺序保持左右交替
  const cols = [document.createElement("div"), document.createElement("div")];
  cols.forEach((c) => { c.className = "col"; els.waterfall.appendChild(c); });
  const heights = [0, 0];
  list.forEach((ref, i) => {
    const item = document.createElement("div");
    item.className = i < 4 ? "ref-item in" : "ref-item";
    item.dataset.id = ref.id;
    item.style.setProperty("--i", i < 4 ? "0" : String(i % 4));
    item.style.setProperty("--h", `${ref.h || 240}px`);
    const compTag = ref.comp ? `<i class="comp">${ref.comp}</i>` : "";
    const lightTag = ref.lighting ? `<i>${ref.lighting}</i>` : "";
    const miniTags = (ref.presetTags || ["构图"]).map((t) => `<i>${t}</i>`).join("");
    const issueCls = ref.analyzing ? "ref-issue analyzing" : "ref-issue";
    const issueLabel = ref.analyzing
      ? "AI 识别构图中..."
      : `${ref.issue || "AI"} · ${ref.scene || "人像"}`;
    const delBtn = ref.isCustom
      ? `<button type="button" class="ref-del-btn" data-del-ref="${ref.id}" title="删除该入库参考图">删除</button>`
      : "";
    item.innerHTML =
      `<img src="${ref.src}" alt="${ref.title}" decoding="async" />` +
      `<div class="${issueCls}">${issueLabel}</div>` +
      delBtn +
      `<div class="ref-badge"></div>` +
      `<div class="ref-caption">` +
      `<span class="ref-en">${ref.en || "AI CURATED"}</span>` +
      `<span class="ref-zh">${ref.title}</span>` +
      `<div class="ref-mini-tags">${compTag}${lightTag}${miniTags}</div>` +
      `</div>`;
    const k = heights[0] <= heights[1] ? 0 : 1;
    heights[k] += (ref.h || 240) + 12;
    cols[k].appendChild(item);
  });
  // 滚动进入视口时依次浮现
  io = new IntersectionObserver(
    (entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const el = en.target;
        el.classList.add("in");
        io.unobserve(el);
        setTimeout(() => el.style.setProperty("--i", "0"), 900); // 入场完成后去掉延迟，交互更跟手
      });
    },
    { root: $("scroll"), threshold: 0.08, rootMargin: "0px 0px 120px 0px" }
  );
  els.waterfall.querySelectorAll(".ref-item:not(.in)").forEach((el) => io.observe(el));
  // 兜底：若某些手机内置浏览器不触发容器级 IntersectionObserver，1.2s 后确保全部可见
  setTimeout(() => {
    els.waterfall.querySelectorAll(".ref-item:not(.in)").forEach((el) => {
      el.classList.add("in");
      el.style.setProperty("--i", "0");
    });
  }, 1200);
  updateSelectionUI();
}

function findRefById(id) {
  return state.refs.find((r) => r.id === id) || state.webResults.find((r) => r.id === id);
}

function updateSelectionUI() {
  const n = state.selected.length;
  els.waterfall.classList.toggle("has-sel", n > 0);
  els.waterfall.querySelectorAll(".ref-item").forEach((el) => {
    const idx = state.selected.indexOf(el.dataset.id);
    el.classList.toggle("selected", idx >= 0);
    el.querySelector(".ref-badge").textContent = idx >= 0 ? idx + 1 : "";
  });

  els.bar.classList.toggle("show", n > 0);
  if (n === 0) return;
  $("selectThumbs").innerHTML = state.selected
    .map((id) => findRefById(id))
    .filter(Boolean)
    .map((r) => `<img src="${r.src}" alt="" />`)
    .join("");
  $("selectTitle").textContent = `已选 ${n} 张`;
  $("selectSub").textContent = n === 1 ? "可一键复刻" : "按标签拆解要素";
  $("selectGoText").textContent = n === 1 ? "一键复刻开拍" : "去拍摄";
}

let undoCustomRef = null;
els.waterfall.addEventListener("click", (e) => {
  const delBtn = e.target.closest("[data-del-ref]");
  if (delBtn) {
    e.stopPropagation();
    const id = delBtn.dataset.delRef;
    const idx = state.refs.findIndex((r) => r.id === id);
    if (idx >= 0) {
      undoCustomRef = { item: state.refs[idx], idx };
      state.refs.splice(idx, 1);
      state.selected = state.selected.filter((sid) => sid !== id);
      saveCustomRefs(state.refs);
      renderWaterfall();
      showUndo("已删除 1 张 AI 入库参考图", () => {
        if (!undoCustomRef) return;
        state.refs.splice(undoCustomRef.idx, 0, undoCustomRef.item);
        saveCustomRefs(state.refs);
        undoCustomRef = null;
        renderWaterfall();
        toast("已恢复参考图");
      });
    }
    return;
  }

  const item = e.target.closest(".ref-item");
  if (!item) return;
  const id = item.dataset.id;
  const at = state.selected.indexOf(id);
  if (at >= 0) {
    state.selected.splice(at, 1);
  } else if (state.selected.length >= MAX_REFS) {
    buzz([8, 40, 8]);
    toast(`最多选 ${MAX_REFS} 张参考图`);
    return;
  } else {
    state.selected.push(id);
  }
  buzz(8);
  updateSelectionUI();
});

$("selectClear").addEventListener("click", () => {
  state.selected = [];
  updateSelectionUI();
});

$("selectGo").addEventListener("click", async (e) => {
  const picked = state.selected.map((id) => findRefById(id)).filter(Boolean);
  const payload = [];
  for (const ref of picked) {
    payload.push({
      dataUrl: await toJpegDataUrl(ref.src),
      tags: picked.length === 1 ? [] : (ref.presetTags && ref.presetTags.length ? [ref.presetTags[0]] : ["构图"]),
    });
  }
  try {
    sessionStorage.setItem("apc_refs", JSON.stringify(payload));
  } catch (err) {
    toast("参考图太大，请换小一点的图");
    return;
  }
  irisTo("camera.html", e.clientX, e.clientY, $("selectGo"));
});

$("refUploadInput").addEventListener("change", (e) => {
  Array.from(e.target.files || []).forEach((file) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const compressed = await toJpegDataUrl(reader.result, 560);
      const id = `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const entry = {
        id,
        isCustom: true,
        analyzing: true,
        issue: "AI 拆解",
        en: "ANALYZING PHOTO...",
        title: "豆包正在识别题材与构图...",
        scene: "人像",
        comp: "三分构图",
        lighting: "",
        presetTags: ["构图"],
        h: 248,
        src: compressed,
      };
      state.refs.unshift(entry);
      state.sceneFilter = "全部";
      state.compFilter = "全部构图";
      renderChips();
      renderWaterfall();
      toast("豆包 AI 正在识别参考图题材与构图...");

      try {
        const resp = await fetch("/api/classify-ref", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image_base64: compressed }),
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const info = await resp.json();
        entry.analyzing = false;
        entry.scene = info.scene;
        entry.comp = info.comp;
        entry.lighting = info.lighting;
        entry.title = info.title;
        entry.en = info.en;
        entry.presetTags = info.presetTags;
      } catch (_) {
        entry.analyzing = false;
        entry.en = "CUSTOM REFERENCE";
        entry.title = "我的参考图";
      }
      saveCustomRefs(state.refs);
      renderWaterfall();
      toast(`AI 已归类：${entry.scene} · ${entry.comp}`);
    };
    reader.readAsDataURL(file);
  });
  e.target.value = "";
});

/* ---------- 导入修图（选图后直接进入多光标修图页） ---------- */
$("retouchCard").addEventListener("click", () => $("retouchInput").click());
$("retouchInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      sessionStorage.setItem("apc_retouch_src", await toJpegDataUrl(reader.result, 1280));
      location.href = "retouch.html";
    } catch (err) {
      toast("图片过大，请换一张试试");
    }
  };
  reader.readAsDataURL(file);
  e.target.value = "";
});

/* ---------- 草稿箱（支持点开抽屉预览、删除、下载、一键去多光标修图） ---------- */
function getDrafts() {
  try { return JSON.parse(localStorage.getItem("apc_drafts") || "[]"); } catch (_) { return []; }
}
function saveDrafts(list) {
  try { localStorage.setItem("apc_drafts", JSON.stringify(list)); } catch (_) {}
}
function formatShortTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function countUp(el, to) {
  if (reduceMotion || to === 0) { el.textContent = to; return; }
  const t0 = performance.now();
  const tick = (t) => {
    const p = Math.min(1, (t - t0) / 700);
    el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function renderDrafts(animateCount = true) {
  const drafts = getDrafts();
  if (animateCount) countUp($("draftCount"), drafts.length);
  else $("draftCount").textContent = drafts.length;

  if (drafts.length === 0) {
    $("draftHint").textContent = "拍一张就会出现在这";
    $("draftStack").innerHTML = "";
  } else {
    $("draftHint").textContent = "点击查看或继续调色";
    $("draftStack").innerHTML = drafts.slice(0, 3).map((d) => `<img src="${d.thumb}" alt="" />`).join("");
  }
}

function renderDraftSheet() {
  const drafts = getDrafts();
  const grid = $("draftGrid");
  if (drafts.length === 0) {
    grid.innerHTML =
      `<div class="draft-empty-box">草稿箱还是空的~<br/>去拍一张照片，或点右上角「样张试修 样张试修」直接体验多光标自动调色！</div>`;
    return;
  }
  grid.innerHTML = drafts
    .map(
      (d) => `
      <div class="draft-card" data-id="${d.id}">
        <img src="${d.photo || d.thumb}" alt="${d.title || "草稿"}" class="draft-open" />
        <div class="draft-meta">
          <div class="draft-meta-top">
            <span>${d.title || "随手抓拍"}</span>
            <span class="draft-time">${formatShortTime(d.ts)}</span>
          </div>
          <div class="draft-btns">
            <button class="draft-btn gold" data-retouch="${d.id}">样张试修 调色</button>
            <button class="draft-btn" data-dl="${d.id}">⬇ 保存</button>
            <button class="draft-btn del" data-del="${d.id}">删除 删除</button>
          </div>
        </div>
      </div>`
    )
    .join("");
}

function openDraftSheet() {
  buzz(8);
  renderDraftSheet();
  $("draftMask").classList.add("open");
}
function closeDraftSheet() {
  $("draftMask").classList.remove("open");
}

$("draftTile").addEventListener("click", openDraftSheet);
$("draftClose").addEventListener("click", closeDraftSheet);
$("draftMask").addEventListener("click", (e) => {
  if (e.target === $("draftMask")) closeDraftSheet();
});

/* ---------- 个人审美库与审美画像抽屉（点击底部「我的」或「审美画像」打开） ---------- */
let tasteState = { count: 0, items: [], profile: "" };

function formatProfileHtml(md) {
  if (!md) {
    return '<div class="taste-loading">暂无审美画像。将 30~50 张照片放入 data/photos 后运行 npm run ingest 即可生成！</div>';
  }
  const lines = md
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("# ") && !l.startsWith("> "));

  const stats = [];
  const bodyLines = [];
  for (const l of lines) {
    if (l.startsWith("- **")) {
      stats.push(l.replace(/^- /, "").replace(/\*\*/g, ""));
    } else {
      bodyLines.push(l);
    }
  }

  const escapeHtml = (s) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const boldify = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

  return `
    <div class="taste-badge-live">● 已注入 AI 副驾大脑 · 拍中优先迎合此口味</div>
    <div class="taste-stats">
      ${stats.map((s) => `<span class="taste-stat">${escapeHtml(s)}</span>`).join("")}
    </div>
    <div class="taste-summary">
      ${bodyLines.map((l) => `<p>${boldify(l)}</p>`).join("")}
    </div>
  `;
}

function renderTasteSheet() {
  $("tasteProfileBox").innerHTML = formatProfileHtml(tasteState.profile);
  const customItems = state.refs.filter((r) => r.isCustom);
  const allTaste = [...customItems, ...(tasteState.items || [])];
  $("tasteDbCount").textContent = `${allTaste.length} 张`;

  const grid = $("tasteGrid");
  if (allTaste.length === 0) {
    grid.innerHTML = '<div class="draft-empty-box">暂无入库样张，点「+ AI 识图入库」或运行 ingest 建库</div>';
    return;
  }
  grid.innerHTML = allTaste
    .map(
      (it, idx) => `
      <div class="taste-card" data-taste-idx="${idx}">
        <img src="${it.src}" alt="${it.title}" loading="lazy" />
        <div class="taste-card-info">
          <div class="taste-card-title">${it.title}</div>
          <div class="taste-card-tags">
            <i>${it.scene || "人像"}</i>
            <i>${it.comp || "三分构图"}</i>
          </div>
        </div>
      </div>`
    )
    .join("");
}

function openTasteSheet() {
  buzz(8);
  renderTasteSheet();
  $("tasteMask").classList.add("open");
}
function closeTasteSheet() {
  $("tasteMask").classList.remove("open");
}

$("tabMine").addEventListener("click", openTasteSheet);
$("openTasteBtn").addEventListener("click", openTasteSheet);
$("tasteClose").addEventListener("click", closeTasteSheet);
$("tasteMask").addEventListener("click", (e) => {
  if (e.target === $("tasteMask")) closeTasteSheet();
});

$("tasteGrid").addEventListener("click", async (e) => {
  const card = e.target.closest("[data-taste-idx]");
  if (!card) return;
  const customItems = state.refs.filter((r) => r.isCustom);
  const allTaste = [...customItems, ...(tasteState.items || [])];
  const item = allTaste[Number(card.dataset.tasteIdx)];
  if (!item) return;
  try {
    const dataUrl = await toJpegDataUrl(item.src);
    sessionStorage.setItem("apc_refs", JSON.stringify([{ dataUrl, tags: [] }]));
    location.href = "camera.html";
  } catch (_) {
    toast("带入参考图失败");
  }
});

/* ----- 删除：二次确认 + 动画移除 + 可撤销（草稿箱 & AI入库参考图共用） ----- */
let undoSnapshot = null;
let undoHandler = null;
let undoTimer = null;
function showUndo(text, customHandler = null) {
  $("undoText").textContent = text;
  undoHandler = customHandler;
  $("undoBar").classList.add("show");
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => $("undoBar").classList.remove("show"), 5000);
}
$("undoBtn").addEventListener("click", () => {
  $("undoBar").classList.remove("show");
  if (undoHandler) {
    const fn = undoHandler;
    undoHandler = null;
    fn();
    return;
  }
  if (!undoSnapshot) return;
  saveDrafts(undoSnapshot);
  undoSnapshot = null;
  renderDrafts(false);
  renderDraftSheet();
  toast("已恢复");
});

/* ---------- 全网杂志灵感实时搜索 + 无限加载更新 ---------- */
async function fetchWebInspiration(reset = false) {
  if (state.webLoading) return;
  state.webLoading = true;
  const loadBtn = $("loadMoreBtn");
  const goBtn = $("webSearchBtn");
  loadBtn.disabled = true;
  goBtn.disabled = true;
  loadBtn.textContent = "正在检索灵感...";

  if (reset) {
    state.webPage = 1;
    state.webResults = [];
  } else {
    state.webPage += 1;
  }

  try {
    const params = new URLSearchParams({
      q: state.webQuery,
      page: String(state.webPage),
      scene: state.sceneFilter,
      comp: state.compFilter,
    });
    const resp = await fetch(`/api/search-refs?${params.toString()}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const fresh = Array.isArray(data.items) ? data.items : [];
    state.webResults = reset ? fresh : [...state.webResults, ...fresh];
    renderWaterfall();
    toast(fresh.length ? `已更新 ${fresh.length} 张全网灵感` : "没有更多结果了");
  } catch (err) {
    toast("全网搜图暂时不可用，请稍后重试");
  } finally {
    state.webLoading = false;
    loadBtn.disabled = false;
    goBtn.disabled = false;
    loadBtn.textContent = state.webPage > 0 ? "切换 加载下一批全网灵感" : "探索全网更多灵感 探索全网更多灵感";
  }
}

$("webSearchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  state.webQuery = $("webSearchInput").value.trim();
  $("webSearchClear").classList.toggle("hidden", !state.webQuery);
  fetchWebInspiration(true);
});

$("webSearchInput").addEventListener("input", () => {
  const v = $("webSearchInput").value.trim();
  $("webSearchClear").classList.toggle("hidden", !v);
  if (!v && state.webQuery) {
    state.webQuery = "";
    state.webResults = [];
    state.webPage = 0;
    $("loadMoreBtn").textContent = "探索全网更多灵感 探索全网更多灵感";
    renderWaterfall();
  }
});

$("webSearchClear").addEventListener("click", () => {
  $("webSearchInput").value = "";
  $("webSearchClear").classList.add("hidden");
  state.webQuery = "";
  state.webResults = [];
  state.webPage = 0;
  $("loadMoreBtn").textContent = "探索全网更多灵感 探索全网更多灵感";
  renderWaterfall();
});

$("loadMoreBtn").addEventListener("click", () => {
  fetchWebInspiration(false);
});

function resetConfirmButtons() {
  document.querySelectorAll(".draft-btn.del.confirm").forEach((b) => {
    b.classList.remove("confirm");
    b.textContent = "删除 删除";
  });
}

$("clearAllBtn").addEventListener("click", () => {
  const btn = $("clearAllBtn");
  if (getDrafts().length === 0) { toast("草稿箱已经是空的"); return; }
  if (!btn.classList.contains("confirm")) {
    btn.classList.add("confirm");
    btn.textContent = "确认清空";
    setTimeout(() => { btn.classList.remove("confirm"); btn.textContent = "清空"; }, 2600);
    return;
  }
  btn.classList.remove("confirm");
  btn.textContent = "清空";
  undoSnapshot = getDrafts();
  saveDrafts([]);
  renderDrafts(false);
  renderDraftSheet();
  showUndo("已清空草稿箱");
});

$("draftGrid").addEventListener("click", (e) => {
  const delBtn = e.target.closest("[data-del]");
  if (delBtn) {
    buzz(8);
    if (!delBtn.classList.contains("confirm")) {
      resetConfirmButtons();
      delBtn.classList.add("confirm");
      delBtn.textContent = "确认删除";
      setTimeout(() => {
        if (delBtn.isConnected) { delBtn.classList.remove("confirm"); delBtn.textContent = "删除 删除"; }
      }, 2600);
      return;
    }
    const id = delBtn.dataset.del;
    undoSnapshot = getDrafts();
    saveDrafts(undoSnapshot.filter((d) => d.id !== id));
    const card = delBtn.closest(".draft-card");
    if (card) card.classList.add("removing");
    setTimeout(() => {
      renderDrafts(false);
      renderDraftSheet();
      showUndo("已删除 1 张");
    }, 330);
    return;
  }

  const dlBtn = e.target.closest("[data-dl]");
  if (dlBtn) {
    const item = getDrafts().find((d) => d.id === dlBtn.dataset.dl);
    if (!item) return;
    const a = document.createElement("a");
    a.href = item.photo || item.thumb;
    a.download = `photo-coach-${item.id}.jpg`;
    a.click();
    return;
  }

  const retouchBtn = e.target.closest("[data-retouch]") || e.target.closest(".draft-open");
  if (retouchBtn) {
    const card = e.target.closest(".draft-card");
    const item = card && getDrafts().find((d) => d.id === card.dataset.id);
    if (!item) return;
    try {
      sessionStorage.setItem("apc_retouch_src", item.photo || item.thumb);
      sessionStorage.setItem("apc_retouch_draft_id", item.id);
    } catch (_) {}
    location.href = "retouch.html";
  }
});

/* ---------- 原创拍照攻略（原创文字步骤 + 灵感库样张封面，不引用第三方笔记图片） ---------- */
(function renderGuides() {
  const grid = $("guideGrid");
  if (!grid) return;
  // match：按 题材 / 构图 / 标题或光线关键词，从灵感库内置样张里挑封面
  const guides = [
    {
      kicker: "人像 · 显腿长", title: "低机位全身照",
      steps: ["手机压到腰部以下，镜头略微仰拍", "被拍者一脚向前，脚尖贴近画面底边", "头顶留一拳空隙，再按快门", "连拍几张，挑腿线最直的一张"],
      tag: "机位：低 · 仰拍",
      when: "街拍、广场、台阶前", light: "顺光或柔和天光", pitfall: "仰角超过 20 度会拍到下巴和鼻孔",
      match: { scene: "人像", hint: "低机位" },
    },
    {
      kicker: "人像 · 光线", title: "窗边侧光肖像",
      steps: ["让被拍者站在窗边侧面四十五度", "脸转向亮的一侧，眼里留高光", "避开正面顶光，背景别比脸更亮", "点按脸部测光，再略降曝光保留层次"],
      tag: "光线：侧窗柔光",
      when: "咖啡馆、茶室、家中窗边", light: "上午或午后的散射窗光", pitfall: "室内顶灯会混色，先关掉",
      match: { scene: "人像", hint: "侧窗" },
    },
    {
      kicker: "建筑 · 对称", title: "中轴对称拍法",
      steps: ["先开网格确认中线对齐建筑轴线", "镜头放低，让线条向中心汇聚", "前后各留一段空地，画面更稳"],
      tag: "构图：对称引导线",
      when: "寺庙、美术馆、长廊", light: "阴天或日落前的均匀光", pitfall: "手机稍歪，中线就会偏，拍前先看水平线",
      match: { scene: "建筑空间", comp: "对称/引导线" },
    },
    {
      kicker: "美食 · 俯拍", title: "餐桌四十五度俯拍",
      steps: ["手机距餐盘约一臂，俯拍四十五度", "主菜放三分线，配菜成三角形", "靠窗一侧留光，别开闪光灯"],
      tag: "景别：近景特写",
      when: "餐厅、咖啡店、家中餐桌", light: "靠窗自然光", pitfall: "暖色顶灯会让食物发黄，换到窗边",
      match: { scene: "美食静物", hint: "俯拍" },
    },
    {
      kicker: "夜景 · 港风", title: "霓虹夜景人像",
      steps: ["先对焦人脸，再轻触屏幕压暗背景", "让霓虹在身后形成色块而非直射脸", "开连拍选闭眼率最低的一张", "双手抵住身体或靠墙，减少手抖"],
      tag: "光线：冷暖霓虹",
      when: "夜市、街头招牌下", light: "招牌灯与路灯", pitfall: "光线暗时手一抖就糊，快门前停一下",
      match: { scene: "人像", hint: "霓虹" },
    },
    {
      kicker: "自拍 · 角度", title: "前置自拍不显胖",
      steps: ["手机举到眼上十厘米，镜头略向下", "下巴微收、脖子前伸，避免双下巴", "背景留白，人脸放画面上三分线"],
      tag: "机位：高位俯拍",
      when: "室内、咖啡馆、街边", light: "面朝柔光，避开头顶光", pitfall: "手机离脸太近会有广角变形，保持一臂",
      match: { scene: "人像", comp: "框式/留白" },
    },
  ];

  // 只用内置样张作封面（排除用户自己入库的图），按得分取最高，平分取靠前的
  function pickCover(m) {
    let best = null;
    let bestScore = 0;
    state.refs.forEach((r) => {
      if (r.isCustom || r.analyzing || !r.src) return;
      let s = 0;
      if (m.scene && r.scene === m.scene) s += 2;
      if (m.comp && r.comp === m.comp) s += 2;
      if (m.hint && `${r.title || ""}${r.lighting || ""}`.includes(m.hint)) s += 4;
      if (s > bestScore) { best = r; bestScore = s; }
    });
    return best;
  }

  grid.innerHTML = guides.map((g) => {
    const cover = pickCover(g.match);
    const coverHtml = cover
      ? `<div class="guide-cover"><img src="${cover.src}" alt="${cover.title}" loading="lazy" decoding="async" /><span class="guide-cover-tag">${cover.issue} · ${cover.comp}</span></div>`
      : "";
    const goBtn = cover
      ? `<button type="button" class="guide-go" data-guide-ref="${cover.id}">带这张去拍</button>`
      : "";
    return `
    <article class="guide-card">
      ${coverHtml}
      <div class="guide-body">
        <div class="guide-kicker">${g.kicker}</div>
        <h3 class="guide-title">${g.title}</h3>
        <ol class="guide-steps">${g.steps.map((s) => `<li>${s}</li>`).join("")}</ol>
        <dl class="guide-meta">
          <dt>适用</dt><dd>${g.when}</dd>
          <dt>光线</dt><dd>${g.light}</dd>
          <dt>避坑</dt><dd>${g.pitfall}</dd>
        </dl>
        <div class="guide-foot">
          <span class="guide-tag">${g.tag}</span>
          ${goBtn}
        </div>
      </div>
    </article>`;
  }).join("");

  // 点「带这张去拍」：把封面样张作为参考图带进相机（与审美库同一条链路）
  grid.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-guide-ref]");
    if (!btn) return;
    const ref = state.refs.find((r) => r.id === btn.dataset.guideRef);
    if (!ref) return;
    buzz(8);
    try {
      const dataUrl = await toJpegDataUrl(ref.src);
      if (!dataUrl) throw new Error("empty");
      sessionStorage.setItem("apc_refs", JSON.stringify([{ dataUrl, tags: [] }]));
      location.href = "camera.html";
    } catch (_) {
      toast("带入参考图失败");
    }
  });
})();

renderDrafts(true);

renderChips();
renderWaterfall();

// 加载离线批量建库产物（data/taste_db.json + data/taste_profile.md）
fetch("/api/taste")
  .then((r) => (r.ok ? r.json() : null))
  .then((data) => {
    if (!data) return;
    tasteState = {
      count: data.count || 0,
      items: Array.isArray(data.items) ? data.items : [],
      profile: data.profile || "",
    };
    if (tasteState.items.length > 0) {
      const existingSrc = new Set(state.refs.map((r) => r.src));
      const added = tasteState.items.filter((it) => it && it.src && !existingSrc.has(it.src));
      if (added.length > 0) {
        state.refs = [...added, ...state.refs];
        renderWaterfall();
      }
    }
    if ($("tasteMask").classList.contains("open")) {
      renderTasteSheet();
    }
  })
  .catch(() => {});
