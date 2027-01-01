// 宽高比来自本地图片，加载前预留空间。每列维持独立高度，筛选时重新分配。
const coverRatios = { dusk:467/700, pair:467/700, outdoor:467/700, latte:467/700, friends:394/700,
  bloom:1.5, denim:1.5, smile:1.5, hike:926/700, road:1.5 };

function mountPackFeed(grid, filters, reveal) {
  const order = ['denim','pair','bloom','window','desk','hike','park','neon','friends','outfit','road','selfie','food','sunset','city','landmark','corridor'];
  const guides = [];
  function sync() {
    guides.splice(0, guides.length, ...Object.entries(lensPacks).map(([pack, p]) => ({
    ...p.guide, pack, steps:p.shots.map(([, goal]) => goal), category:p.guide.kicker.split(' · ')[0],
    keywords:[p.title,p.guide.kicker,p.guide.when,p.guide.light,...p.comps,...p.shots.flat()].join(' ').toLowerCase(),
    })).sort((a,b) => order.indexOf(a.pack) - order.indexOf(b.pack)));
  }
  sync();
  const favorites = new Set(readPackIds('apc_favorites'));
  let label = '推荐';
  const categories = [...new Set(['推荐','收藏','最近','我的','人像','旅行', ...guides.map(g => g.category)])];
  filters.innerHTML = categories.map((name, i) => `<button type="button" class="chip${i ? '' : ' active'}" aria-pressed="${!i}" data-category="${name}">${name}</button>`).join('');
  const heart = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M12 21C5 16 2 12 2 8a5.5 5.5 0 0 1 10-3 5.5 5.5 0 0 1 10 3c0 4-3 8-10 13Z"/></svg>';
  function render() {
    const words = $('packSearch').value.toLowerCase().trim().split(/\s+/);
    const recent = readPackIds('apc_recent');
    const list = guides.filter(g => {
      const inGroup = label === '推荐' || label === g.category || (label === '收藏' && favorites.has(g.pack)) || (label === '最近' && recent.includes(g.pack));
      return inGroup && words.every(w => g.keywords.includes(w));
    });
    if (label === '最近') list.sort((a,b) => recent.indexOf(a.pack) - recent.indexOf(b.pack));
    $('packEmpty').hidden = list.length !== 0;
    $('packEmpty').textContent = words[0] ? '没有匹配的镜头，试试「窗边」或「回头」' : label === '收藏' ? '点照片下方的爱心，把喜欢的拍法留在这里' : label === '我的' ? '在下方灵感库用「AI 识图入库」导入自己的照片' : '打开过的镜头包会出现在这里';
    const columns = [[],[]], heights = [0,0];
    const width = (grid.clientWidth - 10)/2;
    for (const g of list) {
      const p = lensPacks[g.pack];
      const ratio = coverRatios[g.cover] || 4/3;
      const col = heights[0] <= heights[1] ? 0 : 1;
      heights[col] += width * ratio + 84;
      columns[col].push(`<article class="guide-card">
        <button type="button" class="guide-cover" data-details="${g.pack}" aria-label="查看${p.title}" aria-haspopup="dialog" style="aspect-ratio:1/${ratio}">
          <img src="${p.src || `assets/refs/ref-${g.cover}.jpg`}" alt="" loading="lazy" decoding="async"/><span>${p.shots.length} 张</span>
        </button>
        <button type="button" class="guide-body" data-details="${g.pack}" aria-haspopup="dialog"><strong>${p.title}</strong></button>
        <div class="pack-actions"><button data-pack="${g.pack}" aria-label="直接跟拍${p.title}">${g.category} · 跟拍 ↗</button>
        <button data-save="${g.pack}" aria-label="收藏${p.title}" aria-pressed="${favorites.has(g.pack)}">${heart}</button></div>
      </article>`);
    }
    grid.innerHTML = columns.map(col => `<div class="pack-column">${col.join('')}</div>`).join('');
    reveal();
  }
  filters.onclick = e => {
    const button = e.target.closest('[data-category]');
    if (!button) return;
    label = button.dataset.category;
    for (const chip of filters.children) {
      chip.classList.toggle('active', chip === button);
      chip.setAttribute('aria-pressed', String(chip === button));
    }
    render();
  };
  $('packSearch').oninput = render;
  grid.addEventListener('click', e => {
    const btn = e.target.closest('[data-save]');
    if (!btn) return;
    const id = btn.dataset.save;
    const remove = favorites.has(id);
    if (remove) favorites.delete(id); else favorites.add(id);
    try { localStorage.setItem('apc_favorites', JSON.stringify([...favorites])); }
    catch { toast('只在本次访问中保留收藏'); }
    btn.setAttribute('aria-pressed', String(!remove));
    buzz(8);
    if (label === '收藏') render();
  });
  window.addEventListener('personalpacks', () => { sync(); render(); });
  window.addEventListener('pageshow', e => { if (e.persisted && label === '最近') render(); });
  render();
  return guides;
}