// ===== 存储约定（首页 <-> 相机页 共用）=====
// sessionStorage "apc_refs"        : [{ dataUrl, tags }]  首页选中的参考图，相机页读取后清除
// sessionStorage "apc_retouch_src" : 导入修图暂存的图片
// 草稿索引和照片由 draftsDB 管理，按需读取大图。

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

/* 封面与相机入口分离，切图不触发跳转。 */
(function coverReel() {
  const reel = document.querySelector('.cover-reel');
  const photos = reel.querySelectorAll('.cover-photo');
  const controls = reel.querySelectorAll('button[aria-pressed]');
  const pause = $('reelPause');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let index = 0, paused = false, visible = true, timer;
  function schedule() {
    clearTimeout(timer);
    pause.hidden = motion.matches;
    pause.textContent = paused ? '▶' : 'Ⅱ';
    pause.setAttribute('aria-label', paused ? '继续轮播' : '暂停轮播');
    const stopped = paused || motion.matches || !visible || document.hidden || !!document.querySelector('dialog[open], .sheet-mask.open');
    reel.classList.toggle('paused', stopped);
    if (!stopped) timer = setTimeout(() => show((index + 1) % photos.length), 6000);
  }
  function show(next) {
    index = next;
    reel.classList.add('switched');
    photos.forEach((photo,i) => photo.classList.toggle('current', i === index));
    controls.forEach((btn,i) => btn.setAttribute('aria-pressed', String(i === index)));
    schedule();
  }
  controls.forEach((btn,i) => btn.onclick = () => show(i));
  pause.onclick = () => { paused = !paused; schedule(); };
  document.addEventListener('visibilitychange', schedule);
  motion.addEventListener?.('change', schedule);
  const observer = new MutationObserver(schedule);
  document.querySelectorAll('dialog,.sheet-mask').forEach(node => observer.observe(node, {attributes:true, attributeFilter:['open','class']}));
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; schedule(); }).observe(reel);
  }
  schedule();
})();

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
  try { localStorage.setItem("apc_custom_refs", JSON.stringify(customs)); }
  catch { toast('浏览器空间不足，参考图未保存'); return false; }
  syncPersonalPacks(customs);
  window.dispatchEvent(new Event('personalpacks'));
  return true;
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
        if (info.used_mock) throw new Error('classification unavailable');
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
        entry.comp = '构图';
        entry.scene = '未分类';
      }
      const saved = saveCustomRefs(state.refs);
      renderWaterfall();
      if (saved) toast(entry.scene === '未分类' ? '未能识别，已保存为通用跟拍' : `已添加到镜头包 · 我的：${entry.comp}`);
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
let draftIndex = [];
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

async function renderDrafts(animateCount = true) {
  try { draftIndex = await draftsDB.list(); }
  catch { toast('暂时无法读取本机草稿'); return; }
  const drafts = draftIndex;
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
  const drafts = draftIndex;
  const grid = $("draftGrid");
  if (drafts.length === 0) {
    grid.innerHTML =
      `<div class="draft-empty-box">还没有草稿。拍一张照片，或用样张试试调色。</div>`;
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
            <button class="draft-btn gold" data-retouch="${d.id}">调色</button>
            <button class="draft-btn" data-dl="${d.id}">下载</button>
            <button class="draft-btn del" data-del="${d.id}">删除</button>
          </div>
        </div>
      </div>`
    )
    .join("");
}

async function openDraftSheet() {
  buzz(8);
  await renderDrafts(false);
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
  undoTimer = setTimeout(() => { $('undoBar').classList.remove('show'); undoSnapshot = null; }, 5000);
}
$("undoBtn").addEventListener("click", async () => {
  clearTimeout(undoTimer);
  $("undoBar").classList.remove("show");
  if (undoHandler) {
    const fn = undoHandler;
    undoHandler = null;
    fn();
    return;
  }
  if (!undoSnapshot) return;
  try { await draftsDB.save(undoSnapshot); }
  catch { toast('恢复失败，请检查存储空间'); return; }
  undoSnapshot = null;
  await renderDrafts(false);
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
    b.textContent = "删除";
  });
}

$("clearAllBtn").addEventListener("click", async () => {
  const btn = $("clearAllBtn");
  if (!draftIndex.length) { toast("草稿箱已经是空的"); return; }
  if (!btn.classList.contains("confirm")) {
    btn.classList.add("confirm");
    btn.textContent = "确认清空";
    setTimeout(() => { btn.classList.remove("confirm"); btn.textContent = "清空"; }, 2600);
    return;
  }
  btn.classList.remove("confirm");
  btn.textContent = "清空";
  try { undoSnapshot = await draftsDB.remove(draftIndex); }
  catch { return toast('清空失败'); }
  await renderDrafts(false);
  renderDraftSheet();
  showUndo("已清空草稿箱");
});

$("draftGrid").addEventListener("click", async (e) => {
  const delBtn = e.target.closest("[data-del]");
  if (delBtn) {
    buzz(8);
    if (!delBtn.classList.contains("confirm")) {
      resetConfirmButtons();
      delBtn.classList.add("confirm");
      delBtn.textContent = "确认删除";
      setTimeout(() => {
        if (delBtn.isConnected) { delBtn.classList.remove("confirm"); delBtn.textContent = "删除"; }
      }, 2600);
      return;
    }
    const id = delBtn.dataset.del;
    delBtn.disabled = true;
    try { undoSnapshot = await draftsDB.remove(draftIndex.filter(d => d.id === id)); }
    catch { delBtn.disabled = false; return toast('删除失败'); }
    const card = delBtn.closest(".draft-card");
    if (card) card.classList.add("removing");
    setTimeout(async () => {
      await renderDrafts(false);
      renderDraftSheet();
      showUndo("已删除 1 张");
    }, 330);
    return;
  }

  const dlBtn = e.target.closest("[data-dl]");
  if (dlBtn) {
    const item = draftIndex.find((d) => d.id === dlBtn.dataset.dl);
    if (!item) return;
    const a = document.createElement("a");
    const photo = await draftsDB.get(item.id).catch(() => null);
    if (!photo) return toast('照片读取失败');
    a.href = photo;
    a.download = `photo-coach-${item.id}.jpg`;
    a.click();
    return;
  }

  const retouchBtn = e.target.closest("[data-retouch]") || e.target.closest(".draft-open");
  if (retouchBtn) {
    const card = e.target.closest(".draft-card");
    const item = card && draftIndex.find((d) => d.id === card.dataset.id);
    if (!item) return;
    location.href = `retouch.html?draft=${encodeURIComponent(item.id)}`;
  }
});

/* ---------- 原创拍照攻略（原创文字步骤 + 灵感库样张封面，不引用第三方笔记图片） ---------- */
(function renderGuides() {
  const grid = $("guideGrid");
  if (!grid) return;
  const filters = $('packFilters');
  function revealCards() {
    const cards = grid.querySelectorAll('article:not([hidden])');
    $('packCount').textContent = `${cards.length} 组`;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    cards.forEach((card, i) => {
      if (!card.animate) return;
      card.getAnimations().forEach(animation => animation.cancel());
      card.animate([{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'none'}],
        {duration:360, delay:Math.min(i, 5)*55, easing:'cubic-bezier(.22,1,.36,1)', fill:'backwards'});
    });
  }
  const guides = mountPackFeed(grid, filters, revealCards);
  const sheet = $('packSheet');
  let selected, pose;
  function choose(index) {
    const shots = lensPacks[selected].shots;
    const direction = Math.sign(index - pose);
    pose = (index + shots.length) % shots.length;
    $('shotMeter').style.setProperty('--progress', (pose + 1) / shots.length);
    if (sheet.open && direction && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const node of [$('poseName'), $('poseTip')]) {
        node.animate?.([{opacity:.18,transform:`translateX(${direction*20}px)`},{opacity:1,transform:'none'}],
          {duration:270, easing:'ease-out'});
      }
    }
    $('poseProgress').textContent = `${String(pose + 1).padStart(2, '0')} / ${String(shots.length).padStart(2, '0')}`;
    $('poseName').textContent = shots[pose][0];
    $('poseTip').textContent = shots[pose][1];
    [...$('poseList').children].forEach((btn,i) => btn.setAttribute('aria-pressed', String(i === pose)));
    $('startPack').href = `camera.html?pack=${selected}&shot=${pose}`;
    $('startPack').textContent = pose ? `从第 ${pose + 1} 张开始拍 →` : `跟着 AI 拍 · ${shots.length} 张 →`;
  }
  function showDetails(btn) {
    selected = btn.dataset.details;
    const g = guides.find(item => item.pack === selected);
    const pack = lensPacks[selected];
    const cover = btn.closest('article').querySelector('img');
    $('packPhoto').src = cover?.src || 'assets/refs/ref-street.jpg';
    $('packPhoto').style.objectPosition = ['selfie','outfit','window','denim','park'].includes(selected) ? 'center 29%' : 'center';
    $('packName').textContent = pack.title;
    $('packSubtitle').textContent = `${g.kicker}  /  ${pack.comps.join(' · ')}`;
    $('poseList').innerHTML = pack.shots.map(([name],i) => `<button type="button" data-index="${i}">${name}</button>`).join('');
    $('packNotes').innerHTML = `<dt>场景</dt><dd>${g.when}</dd><dt>光线</dt><dd>${g.light}</dd><dt>注意</dt><dd>${g.pitfall}</dd>`;
    $('packSteps').innerHTML = g.steps.map(step => `<li>${step}</li>`).join('');
    sheet.querySelector('details').open = false;
    choose(0);
    const from = cover?.getBoundingClientRect();
    const header = sheet.querySelector('header');
    const zoom = from?.width && from.height && sheet.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    sheet.classList.toggle('zoom-open', !!zoom);
    sheet.showModal();
    sheet.scrollTop = 0;
    if (zoom) {
      const to = header.getBoundingClientRect();
      const scale = Math.min(from.width / to.width, from.height / to.height);
      const dx = from.left + from.width / 2 - to.left - to.width / 2;
      const dy = from.top + from.height / 2 - to.top - to.height / 2;
      const transition = sheet.animate([
        {transform:`translate(${dx}px,${dy}px) scale(${scale})`, opacity:.65, clipPath:`inset(0 0 ${Math.max(0,sheet.clientHeight-to.height)}px 0 round 20px)`},
        {transform:'none', opacity:1, clipPath:'inset(0 0 0 0 round 0px)'}
      ], {duration:430, easing:'cubic-bezier(.2,.85,.25,1)'});
      transition.onfinish = () => { sheet.style.overflow = 'auto'; };
      sheet.addEventListener('close', () => {
        transition.cancel();
        sheet.style.removeProperty('overflow');
        sheet.classList.remove('zoom-open');
      }, {once:true});
    }
  }
  $('closePack').onclick = () => sheet.close();
  $('prevPose').onclick = () => choose(pose - 1);
  $('nextPose').onclick = () => choose(pose + 1);
  $('poseList').onclick = e => {
    const btn = e.target.closest('button');
    if (btn) choose(Number(btn.dataset.index));
  };
  let start;
  sheet.addEventListener('touchstart', e => { start = e.touches.length === 1 ? e.touches[0] : null; }, {passive:true});
  sheet.addEventListener('touchend', e => {
    if (!start) return;
    const end = e.changedTouches[0];
    const dx = end.clientX - start.clientX;
    if (Math.abs(dx) > 55 && Math.abs(dx) > 2 * Math.abs(end.clientY - start.clientY)) choose(pose + (dx < 0 ? 1 : -1));
    start = null;
  }, {passive:true});
  grid.addEventListener("click", (e) => {
    const details = e.target.closest('[data-details]');
    if (details) return showDetails(details);
    const btn = e.target.closest("[data-pack]");
    if (!btn) return;
    buzz(8);
    location.href = `camera.html?pack=${btn.dataset.pack}&shot=${btn.dataset.shot || 0}`;
  });
})();

renderDrafts(true);
window.addEventListener('pageshow', e => { if (e.persisted) renderDrafts(false); });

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
