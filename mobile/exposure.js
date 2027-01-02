// 只调整视频轨的真实曝光，不用 CSS 滤镜模拟。
function createExposure(onChange, onFailure) {
  const panel = document.getElementById('sunPanel');
  const range = document.getElementById('sunRange');
  const value = document.getElementById('sunValue');
  let current = null;
  function display(ev) {
    value.textContent = `${ev > 0 ? '+' : ''}${ev.toFixed(2)} EV`;
  }
  function attach(track) {
    current = null;
    panel.hidden = true;
    try {
      const caps = track?.getCapabilities?.().exposureCompensation ?? track?.getCapabilities?.().exposureComp;
      const ev = track?.getSettings?.().exposureCompensation;
      if (!caps || !track.applyConstraints || ![caps.min, caps.max, ev].every(Number.isFinite) || caps.max <= caps.min) return;
      current = { track, initial: ev, ev, min: caps.min, max: caps.max, busy: false };
      Object.assign(range, { min: caps.min, max: caps.max, step: caps.step > 0 ? caps.step : 0.1, value: ev });
      display(ev);
      panel.hidden = false;
    } catch { current = null; }
  }
  async function change(ev) {
    const session = current;
    if (!session) return;
    session.pending = ev;
    display(ev);
    onChange();
    if (session.busy) return;
    session.busy = true;
    try {
      while (session.pending !== undefined) {
        const desired = session.pending;
        delete session.pending;
        await session.track.applyConstraints({ advanced: [{ exposureCompensation: desired }] });
        if (session !== current) return;
        const actual = session.track.getSettings().exposureCompensation;
        if (!Number.isFinite(actual) || (actual === session.ev && Math.abs(desired - actual) > 0.001)) throw new Error('Exposure ignored');
        session.ev = actual;
      }
      range.value = session.ev;
      display(session.ev);
    } catch {
      if (session === current) { attach(null); onFailure(); }
    } finally { session.busy = false; }
  }
  range.oninput = () => change(Number(range.value));
  document.getElementById('sunReset').onclick = () => {
    if (!current) return;
    range.value = current.initial;
    return change(current.initial);
  };
  return {
    attach,
    get busy() { return !!current?.busy; },
    info: () => current && ({ ev: current.ev, min: current.min, max: current.max }),
  };
}

if (typeof module !== 'undefined') module.exports = createExposure;