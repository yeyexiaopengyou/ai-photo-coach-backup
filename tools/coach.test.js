const test = require('node:test');
const assert = require('node:assert/strict');
const coach = require('../backend-node/coach');
const { lensPacks } = require('../mobile/packs');
const createExposure = require('../mobile/exposure');
const { previewCrop, framingLines, shotLines, shotParts } = require('../mobile/framing');
const createZoom = require('../mobile/zoom');

test('取景裁切与构图线', () => {
  assert.deepEqual(previewCrop(1600, 900, 400, 600), [500, 0, 600, 900]);
  assert.deepEqual(previewCrop(900, 1600, 600, 400), [0, 500, 900, 600]);
  for (const [key, lines] of Object.entries(shotLines)) {
    assert.equal(lines.length, lensPacks[key].shots.length);
    assert.ok(lines.every(line => Object.hasOwn(framingLines, line)));
  }
});

test('保存与分析采用同一取景居中裁切', () => {
  const {x,y,w,h}=(()=>{const [x,y,w,h]=previewCrop(1920,1080,360,640);return{x,y,w,h};})();
  assert.deepEqual([x,y,w,h],[656.25,0,607.5,1080]);
});

test('位置箭头只接受当前被拍者部位的有效平移坐标', () => {
  const guide = { part: 'head', from: [45, 25], to: [45, 32] };
  const response = extra => coach.decision(JSON.stringify({ instruction: '头低一点', stage: 'pose', target: 'subject', requested_part:'head', guide, ...extra }), false, 'head');
  assert.deepEqual(response({}).guide, guide);
  assert.equal(response({ target: 'photographer' }).guide, null);
  assert.equal(response({ requested_part:'hand' }).guide, null);
  assert.equal(response({ requested_part:'person', guide:{...guide,part:'person'} }).guide, null);
  assert.equal(response({ guide: { ...guide, to: [55, 101] } }).guide, null);
  assert.equal(response({ stage: 'ready', ready_to_shoot: true }).guide, undefined);
});

test('镜头包按头部、手部和身体分配指导目标', () => {
  assert.equal(shotParts.window[1], 'head');
  assert.equal(shotParts.denim[1], 'hand');
  assert.equal(shotParts.together[0], 'person');
  assert.match(coach.context({guide_part:'hand', zoom:2}), /只指导手部姿势/);
  assert.match(coach.context({guide_part:'head', zoom:3}), /当前取景倍率 3×/);
});

test('硬件变焦滑杆受设备能力约束并支持 reset', async () => {
  const elements = {};
  global.document = {getElementById:id => elements[id]={setAttribute(k,v){this[k]=v;}}};
  let native=1, changed=0;
  const zoom=createZoom(()=>{},()=>{throw new Error('unexpected zoom fallback');});
  zoom.attach({getCapabilities:()=>({zoom:{min:1,max:3,step:.5}}),getSettings:()=>({zoom:native}),
    async applyConstraints({advanced}){native=advanced[0].zoom;}});
  assert.deepEqual(zoom.info(),{min:1,max:3,value:1});
  assert.equal(await zoom.set(2),true);
  assert.equal(native,2);
  elements.zoomRange.value=2.5;
  await elements.zoomRange.oninput();
  assert.equal(native,2.5);
  await elements.zoomReset.onclick();
  assert.equal(native,1);
  delete global.document;
});

test('新场景封面存在，拍摄提示与子镜头一致', () => {
  const covers = new Set();
  for (const [pack_id, pack] of Object.entries(lensPacks)) {
    assert.ok(pack.guide && pack.guide.cover);
    assert.ok(!covers.has(pack.guide.cover), `重复封面：${pack.guide.cover}`);
    covers.add(pack.guide.cover);
    assert.ok(require('fs').existsSync(require('path').join(__dirname, `../mobile/assets/refs/ref-${pack.guide.cover}.jpg`)));
    assert.equal(coach.shotFor({ pack_id, shot: 1 }).avoid, pack.guide.pitfall);
    assert.equal(new Set(pack.shots.map(([name]) => name)).size, pack.shots.length);
  }
  assert.match(coach.context({ pack_id: 'sunset', shot: 1 }), /以天空为准/);
  assert.match(coach.context({ pack_id: 'together', shot: 1 }), /回头对视/);
  assert.match(coach.context({ pack_id: 'park', shot: 2 }), /闭眼就是目标/);
});

test('镜头包目标和构图知识可用', () => {
  for (const [pack_id, pack] of Object.entries(lensPacks)) {
    pack.shots.forEach(([name], shot) => {
      const text = coach.context({ pack_id, shot });
      assert.ok(text.includes(name));
      assert.doesNotMatch(text, /undefined/);
    });
  }
  assert.equal(coach.shotFor({ pack_id: 'constructor', shot: 0 }), null);
});

test('鼓励、问答、非结构化结果都不点亮快门', () => {
  const raw = JSON.stringify({ instruction: '很好，头再低一点', target: 'subject', stage: 'pose', ready_to_shoot: true });
  assert.equal(coach.decision(raw).ready_to_shoot, false);
  assert.equal(coach.decision('可以按快门').ready_to_shoot, false);
  assert.equal(coach.decision('可以按快门', true).ready_to_shoot, false);
  assert.equal(coach.decision('{"stage":"ready","instruction":"拍！","ready_to_shoot":true}').overlay, 'shutter_ready');
});

test('小太阳支持检测、连续拖动、复位和失败降级', async () => {
  const elements = {};
  global.document = { getElementById: id => elements[id] = {} };
  let failed = false, ev = 0;
  const sun = createExposure(() => {}, () => { failed = true; });
  sun.attach({});
  assert.equal(sun.info(), null);
  assert.match(coach.context({}), /没有小太阳/);
  const track = {
    getCapabilities: () => ({ exposureCompensation: { min: -2, max: 2, step: 0.5 } }),
    getSettings: () => ({ exposureCompensation: ev }),
    async applyConstraints({ advanced }) { ev = advanced[0].exposureCompensation; },
  };
  sun.attach(track);
  assert.match(coach.context({ exposure: sun.info() }), /可调小太阳/);
  elements.sunRange.value = -0.5;
  const first = elements.sunRange.oninput();
  elements.sunRange.value = -1;
  await elements.sunRange.oninput();
  await first;
  assert.equal(sun.info().ev, -1);
  await elements.sunReset.onclick();
  assert.equal(ev, 0);
  track.applyConstraints = async () => {};
  elements.sunRange.value = 1;
  await elements.sunRange.oninput();
  assert.ok(failed && elements.sunPanel.hidden);
  delete global.document;
});