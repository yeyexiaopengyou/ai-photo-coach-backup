function createZoom(onChange, onFailure) {
  const panel = document.getElementById('zoomPanel');
  const range = document.getElementById('zoomRange');
  const output = document.getElementById('zoomValue');
  let session = null;
  function label(value) {
    output.textContent = `${value.toFixed(1)}×`;
    range.setAttribute('aria-valuetext', `${value.toFixed(1)}倍变焦`);
  }
  function attach(track) {
    session = null;
    panel.hidden = true;
    try {
      const caps = track?.getCapabilities?.().zoom;
      const current = track?.getSettings?.().zoom;
      if (!caps || ![caps.min, caps.max, current].every(Number.isFinite) || caps.max <= caps.min || !track.applyConstraints) return;
      session = { track, min:caps.min, max:caps.max, initial:current, value:current, busy:false };
      Object.assign(range, { min:caps.min, max:caps.max, step:caps.step > 0 ? caps.step : 0.1, value:current });
      label(current);
      panel.hidden = false;
    } catch { session = null; }
  }
  async function change(value) {
    const active = session;
    if (!active) return false;
    active.pending = value;
    label(value);
    onChange(value);
    if (active.busy) return true;
    active.busy = true;
    let ok = true;
    try {
      while (active.pending !== undefined) {
        const next = active.pending;
        delete active.pending;
        await active.track.applyConstraints({ advanced:[{zoom:next}] });
        if (active !== session) return false;
        const actual = active.track.getSettings().zoom;
        if (!Number.isFinite(actual) || (actual === active.value && Math.abs(next-actual) > 0.001)) throw new Error('Zoom ignored');
        active.value = actual;
      }
      range.value = active.value;
      label(active.value);
    } catch {
      ok = false;
      if (active === session) { attach(null); onFailure(); }
    } finally { active.busy = false; }
    return ok;
  }
  range.oninput = () => change(Number(range.value));
  document.getElementById('zoomReset').onclick = () => { if (session) { range.value=session.initial; return change(session.initial); } };
  return { attach, get busy(){return !!session?.busy;}, info(){return session && {min:session.min,max:session.max,value:session.value};},
    async set(value){if(!session || session.busy)return false;return change(Math.max(session.min,Math.min(session.max,value)));} };
}

if (typeof module !== 'undefined') module.exports = createZoom;