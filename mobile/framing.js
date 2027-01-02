// 与视频 object-fit:cover 保持相同的居中裁切，坐标均以可见取景区为准。
function previewCrop(width, height, viewWidth, viewHeight) {
  if (!viewWidth || !viewHeight) return [0, 0, width, height];
  const scale = Math.max(viewWidth / width, viewHeight / height);
  const w = viewWidth / scale, h = viewHeight / scale;
  return [(width - w) / 2, (height - h) / 2, w, h];
}

const framingLines = {
  三分: 'M33.33 0V100 M66.67 0V100 M0 33.33H100 M0 66.67H100',
  中轴: 'M50 0V100',
  纵深: 'M0 100L50 45L100 100',
  对角: 'M0 100L100 0',
  三角: 'M50 23L20 73H80Z',
  水平: 'M0 66.67H100',
  关闭: '',
};
const shotParts = {
  window:['person','head','person','head','head'], park:['person','head','head'],
  together:['person','person','person'], selfie:['head','person'], denim:['person','hand'],
  outfit:['person','person','person'], neon:['person','head'], sunset:['person','person','hand'],
  landmark:['person','head','head'], hike:['person','person'], friends:['person','person'],
};
const shotLines = { corridor: ['中轴', '纵深'], sunset: ['水平','水平','水平'], food: ['三角','关闭'], city: ['对角','三分','中轴'], desk: ['对角','关闭','关闭'] };

function createFraming() {
  const el = id => document.getElementById(id);
  const modes = ['自动', ...Object.keys(framingLines)];
  let mode = 0, auto = '三分', timer;
  let currentPack = null, currentShot = 0;
  function refresh() {
    el('compositionLine').setAttribute('d', framingLines[mode ? modes[mode] : auto]);
    el('gridToggle').textContent = modes[mode];
    el('gridToggle').setAttribute('aria-label', `构图线：${mode ? modes[mode] : `自动 · ${auto}`}，点击切换`);
  }
  el('gridToggle').onclick = () => { mode = (mode + 1) % modes.length; refresh(); };
  function reset() {
    clearTimeout(timer);
    el('framing').classList.remove('quiet');
    el('moveLine').removeAttribute('d');
    el('moveTarget').setAttribute('width', '0');
    el('moveArrow').hidden = true;
    el('sunPanel').removeAttribute('data-hint');
  }
  function show(data) {
    reset();
    if (data.ready_to_shoot) { el('framing').classList.add('quiet'); return; }
    const expectedPart = currentPack?.startsWith('user-') ? lensPacks[currentPack]?.guide_parts?.[currentShot] : shotParts[currentPack]?.[currentShot];
    const guide = data.guide && (!expectedPart || data.guide.part === expectedPart) ? data.guide : null;
    const text = data.instruction || '';
    if (!el('sunPanel').hidden && /小太阳|曝光/.test(text)) {
      const down = /下拉|往下|向下|降低|调低|压暗|降曝光/.test(text);
      const up = /上拉|往上|向上|提高|调高|提亮/.test(text);
      el('sunPanel').dataset.hint = down === up ? '☀' : down ? '↓' : '↑';
    } else if (guide) {
      const { from: [x,y], to: [tx,ty], part } = guide;
      const frame = el('framing');
      frame.classList.add('quiet');
      const angle = Math.atan2((ty-y)*frame.clientHeight, (tx-x)*frame.clientWidth);
      el('moveLine').setAttribute('d', `M${x} ${y}L${tx} ${ty}`);
      const arrow = el('moveArrow');
      arrow.hidden = false;
      Object.assign(arrow.style, { left:`${(x+tx)/2}%`, top:`${(y+ty)/2}%`, transform:`translate(-50%,-50%) rotate(${angle}rad)` });
      const [w,h] = part === 'person' ? [24,42] : part === 'head' ? [15,13] : [10,8];
      const rect = el('moveTarget');
      for (const [name,val] of Object.entries({x:tx-w/2,y:ty-h/2,width:w,height:h})) rect.setAttribute(name,val);
    }
    timer = setTimeout(reset, 3800);
  }
  refresh();
  return { reset, show, partForCurrentShot(){return currentPack?.startsWith('user-') ? lensPacks[currentPack]?.guide_parts?.[currentShot] || null : shotParts[currentPack]?.[currentShot] || null;},
    select(id, index) { reset(); currentPack=id; currentShot=index; auto = shotLines[id]?.[index] || '三分'; refresh(); } };
}
if (typeof module !== 'undefined') module.exports = { previewCrop, framingLines, shotLines, shotParts };