const { lensPacks, compositionTips } = require('../mobile/packs');

function shotFor(body) {
  if (!Object.hasOwn(lensPacks, body.pack_id) || !Number.isInteger(body.shot)) return null;
  const pack = lensPacks[body.pack_id];
  const shot = pack.shots[body.shot];
  return shot && { title: pack.title, shot, light: pack.guide?.light, avoid: pack.guide?.pitfall,
    tips: pack.comps.map(key => `${key}：${compositionTips[key]}`) };
}

function context(body) {
  const shot = shotFor(body);
  const ev = body.exposure;
  const support = ev && [ev.ev, ev.min, ev.max].every(Number.isFinite) && ev.min <= ev.ev && ev.ev <= ev.max;
  const silhouette = body.pack_id === 'sunset' && body.shot > 0 && shot;
  return `\n${shot ? `镜头包目标：${JSON.stringify(shot)}。构图建议按需选一个，沿用已合适的机位，缺道具换简单动作。` : ''}
只指导可执行的机位、握持和光线动作，不要求切焦段、锁焦或操作未提供的相机控件。双人照要指明谁动。不要让用户直视太阳。
${body.facing_mode === 'user' ? '前置自拍' : '后置拍摄'}，分析图、屏幕和保存方向一致，未镜像。移动手机用屏幕方向，人物优先用环境参照，无法确定人物自身左右时不猜。看不清手和眼睛时不要声称已看清。
${support ? `可调小太阳，当前${ev.ev} EV，范围${ev.min}至${ev.max}。仅主体足够亮且高光丢细节时说“小太阳往下拉一格”；过暗可上拉。不越界，不反复调。` : '没有小太阳，禁止建议调曝光、拖滑杆；改为转向柔光或避开强光。'}${silhouette ? '目标是剪影，主体亮度以天空为准，不必提亮脸。' : '逆光脸暗不要压曝光。'}`;
}

const schema = `\n主动模式只返回JSON对象，15字限制只针对instruction。格式：{"instruction":"很好，头再低一点","target":"subject","stage":"pose","ready_to_shoot":false}。target为subject人物或photographer摄影者，stage为composition/light/pose/gaze/ready。先核对上一条是否完成，已完成就不重复。每次只给一个动作，可具体肯定已做好的部分。主体、构图、光线和当前核心动作都合适时立即停止微调，stage=ready且ready_to_shoot=true，instruction只提示拍摄。`;

const guideSchema = `可选字段guide：只在需要移动人物、头或手时返回{"part":"person","from":[42,45],"to":[60,45]}。part可为person/head/hand。坐标是取景图百分比，左上[0,0]右下[100,100]，from是当前位置，to是目标位置。只表示画面平移，不表示转头、视线、旋转或移动手机；不确定位置就省略。`;

function validGuide(g) {
  const point = p => Array.isArray(p) && p.length === 2 && p.every(v => Number.isFinite(v) && v >= 0 && v <= 100);
  if (!['person', 'head', 'hand'].includes(g?.part) || !point(g.from) || !point(g.to)) return null;
  if (Math.hypot(g.to[0] - g.from[0], g.to[1] - g.from[1]) < 3) return null;
  return { part: g.part, from: g.from, to: g.to };
}

function decision(raw, qa = false) {
  const neutral = { overlay: 'none', overlay_label: '', pet_mood: 'guide', ready_to_shoot: false };
  if (qa) return { ...neutral, instruction: raw };
  let result;
  try { result = JSON.parse(raw.replace(/^\s*```(?:json)?|```\s*$/gi, '').trim()); } catch { result = null; }
  if (!result || typeof result.instruction !== 'string' || !result.instruction.trim()) {
    return { ...neutral, instruction: '请稳住手机，再看一眼' };
  }
  if (result.stage === 'ready' && result.ready_to_shoot === true) {
    return { instruction: '就是现在，拍！', stage: 'ready', target: 'photographer', ready_to_shoot: true,
      overlay: 'shutter_ready', overlay_label: '可以拍了', pet_mood: 'happy' };
  }
  const stage = ['composition', 'light', 'pose', 'gaze'].includes(result.stage) ? result.stage : 'composition';
  return { ...neutral, instruction: result.instruction.trim(), stage,
    guide: result.target === 'subject' && ['pose', 'composition'].includes(stage) ? validGuide(result.guide) : null,
    target: result.target === 'subject' ? 'subject' : 'photographer', pet_mood: 'encourage' };
}

module.exports = { shotFor, context, schema: schema + guideSchema, decision };