// 首页、相机和 Node 服务共用同一份拍摄目标。每项为 [镜头名, 动作与完成条件]。
const compositionTips = {
  三分: '眼睛靠近上三分线，视线前方留空间',
  留白: '在视线方向留干净空间，不强求居中',
  对称: '中轴竖直，两边结构平衡',
  引导线: '让走廊或路边线条指向主体，避开车道',
  三角形: '三个视觉重点错开，不必等边；道具不够就用对角线',
  对角线: '沿桌面或栏杆自然斜线取景，不强行歪手机',
  框式: '门窗框住人物，边线不要穿过脸',
  前景: '让近处的花叶从边角入画，不挡主体',
  水平线: '用网格校平水面或地平线，避免横线穿过眼睛',
  大景小人: '保留环境尺度，人物轮廓与背景分开',
  倒影: '从干燥处降低机位，保留主体和反射之间的连接',
  双人: '两张脸都可见，避免前后距离过大或互相遮挡',
  重复: '寻找重复的窗格或柱列，让边缘干净收尾',
};

const lensPacks = {
  bloom: {
    title: '花海里，手也能当主角', comps: ['前景', '三分'],
    guide: { kicker:'静物 · 花季', cover:'bloom', when:'公园、花市、花束', light:'清晨散射光', pitfall:'别摘花，手掌轻托花朵下方即可' },
    shots: [['掌心花朵','双手围出小碗，镜头从正上方取景'],['花瓣特写','斜侧面靠近，让一朵花清晰，避开手机阴影']],
  },
  sunset: {
    title: '落日里的剪影', comps: ['水平线', '大景小人'],
    guide: { kicker: '旅行 · 日落', cover: 'dusk', when: '海边、湖畔、开阔草地', light: '夕阳侧逆光', pitfall: '剪影允许脸暗，别为提亮脸丢掉晚霞' },
    shots: [
      ['天空留白', '手机扶平，地平线靠下，给云层留出空间'],
      ['侧脸剪影', '人侧向亮天空，下巴微抬，让鼻尖轮廓离开暗背景'],
      ['伸手接光', '手掌轻抬到余晖下方，手指和脸之间留出空隙'],
    ],
  },
  together: {
    title: '两个人的散步', comps: ['双人', '引导线'],
    guide: { kicker: '双人 · 情侣', cover: 'pair', when: '海边、校园、公园小路', light: '傍晚柔光', pitfall: '摄影者站定，不要边倒退边拍' },
    shots: [
      ['并肩出发', '两人并排站，一人向前迈小半步停住，双脚入画'],
      ['回头对视', '前面的人回头看同伴，后面的人看回来，脸别重叠'],
      ['一起看远方', '肩膀靠近些，两人看向同一处，视线前方留白'],
    ],
  },
  park: {
    title: '树影里的风', comps: ['前景', '留白'],
    guide: { kicker: '人像 · 户外', cover: 'outdoor', when: '公园、庭院、校园树下', light: '明亮的树荫边缘', pitfall: '斑驳光点落在眼睛上时换到整片阴影里' },
    shots: [
      ['叶间半身', '镜头靠近枝叶，让叶子从画面边缘入镜，露出整张脸'],
      ['耳边的风', '肩膀放松，指尖轻碰耳侧，眼睛看向树梢'],
      ['闭眼听风', '脸转向柔光，轻轻闭眼，嘴角放松，闭眼就是目标'],
    ],
  },
  landmark: {
    title: '和地标合个影', comps: ['大景小人', '框式'],
    guide: { kicker: '旅行 · 打卡', cover: 'minimal', when: '展馆、广场、古城', light: '阴天或清晨侧光', pitfall: '地标尖顶不要从人物头顶长出来' },
    shots: [
      ['人在景中', '竖握手机，地标顶部拍全，人物靠画面下方一侧'],
      ['抬头看展', '身体斜向建筑，抬头看细节，手自然垂下'],
      ['框里回眸', '借门框或柱子收住边缘，人物只转头看镜头'],
    ],
  },
  city: {
    title: '城市几何练习', comps: ['对角线', '重复', '倒影'],
    guide: { kicker: '建筑 · 街景', cover: 'arch-diag', when: '街角、露台、玻璃幕墙', light: '清晨或傍晚斜射光', pitfall: '室内拍玻璃时避开自己的反光' },
    shots: [
      ['斜线入画', '手机保持竖直，让楼梯或屋檐从画面一角延伸'],
      ['窗格节奏', '正对立面，网格对齐窗框，两侧尽量保留完整窗格'],
      ['镜中楼宇', '侧移找玻璃或水面倒影，没有反射就拍墙面光影分界'],
    ],
  },
  desk: {
    title: '一杯咖啡的静物照', comps: ['对角线', '留白'],
    guide: { kicker: '美食 · 静物', cover: 'latte', when: '咖啡馆、书桌、窗台', light: '侧窗自然光', pitfall: '杯沿反光刺眼时先转杯子或换角度' },
    shots: [
      ['桌面俯拍', '手机和桌面平行，杯子偏一侧，避开手和手机的影子'],
      ['杯沿侧光', '镜头降到杯沿稍上方，双肘贴身稳住，保留杯口弧线'],
      ['手边细节', '手指轻搭杯柄，无杯柄就扶杯身，侧面取景保留指尖'],
    ],
  },
  outfit: {
    guide: { kicker:'人像 · 穿搭', cover:'street', when:'街区、广场、台阶前', light:'顺光或柔和天光', pitfall:'低机位不要过度仰拍' },
    title: '低机位全身照', comps: ['三分', '引导线'],
    shots: [['全身穿搭', '腰部高度平拍，头脚完整，重心放在后脚'], ['迈半步', '保持机位，一脚向前，手轻扶衣角'], ['侧身回望', '侧身回头看镜头，放松肩膀']],
  },
  window: {
    guide: { kicker:'人像 · 窗边', cover:'window', when:'咖啡馆、茶室、家中窗边', light:'侧窗散射光', pitfall:'室内光线混杂时先关掉顶灯' },
    title: '窗边侧光肖像', comps: ['三分', '留白', '框式'],
    shots: [['望向窗外', '半身侧转朝窗，脸有柔光，看向窗外'], ['午后咖啡', '低头看手中杯子，无杯就看桌面或垂眸'], ['安静托腮', '有支撑时指尖轻托脸侧，不挡眼；否则轻歪头'], ['不经意回眸', '身体不动，转头看镜头'], ['自然微笑', '近景放松肩膀，轻轻笑，不要求露齿']],
  },
  corridor: {
    guide: { kicker:'建筑 · 对称', cover:'arch-sym', when:'寺庙、美术馆、长廊', light:'均匀天光', pitfall:'检查两侧边缘宽度和水平线' },
    title: '中轴对称拍法', comps: ['对称', '引导线'],
    shots: [['中轴对齐', '对齐建筑中轴，左右结构均衡'], ['走廊纵深', '降低机位，让线条向远端汇聚，有人时引向人']],
  },
  food: {
    guide: { kicker:'美食 · 探店', cover:'food-tri', when:'餐厅、咖啡馆', light:'靠窗自然光', pitfall:'避开手机投下的阴影' },
    title: '餐桌四十五度俯拍', comps: ['三角形', '对角线'],
    shots: [['餐桌全景', '斜俯拍餐盘，主菜清楚，配菜错落'], ['侧光特写', '靠近主菜，侧光突出纹理，避开手机阴影']],
  },
  neon: {
    guide: { kicker:'夜景 · 港风', cover:'night', when:'夜市、橱窗前', light:'招牌灯与路灯', pitfall:'双肘贴身，按快门前停一下' },
    title: '霓虹夜景人像', comps: ['三分', '留白'],
    shots: [['霓虹侧脸', '招牌在侧后方，脸转向柔光，保留肤色'], ['回头看我', '身体侧向街边，回头看镜头，稳住手机']],
  },
  selfie: {
    guide: { kicker:'自拍 · 柔光', cover:'smile', when:'室内、咖啡馆、街边', light:'面朝柔光', pitfall:'保持一臂距离，脸别贴近画面边缘' },
    title: '柔光自拍', comps: ['三分', '留白'],
    shots: [['柔光正脸', '手机略高于眼睛，面向柔光，看镜头'], ['轻松侧脸', '脸朝亮处微转，手自然整理头发，手不可见则忽略']],
  },
  denim: {
    title:'一面彩墙，拍出街头感', comps:['三分','留白'],
    guide:{ kicker:'人像 · 街拍', cover:'denim', when:'纯色墙前、街角', light:'阴天或背阴处', pitfall:'保持人物和背景有一点距离' },
    shots:[['插袋侧望','放松肩膀，一手插袋，朝空白处看'],['整理领口','手搭衣领，下巴微收，眼睛看镜头']],
  },
  hike: {
    title:'山野里的摄影师', comps:['大景小人','三分'],
    guide:{ kicker:'旅行 · 男生人像', cover:'hike', when:'登山步道、观景台', light:'阴天柔光', pitfall:'在平坦安全处站定，不靠近崖边' },
    shots:[['镜头相遇','双手举起相机或手机，像在互拍'],['放下相机','相机留在胸前，肩膀转向远山']],
  },
  friends: {
    title:'和朋友留一张背影', comps:['水平线','留白'],
    guide:{ kicker:'合照 · 闺蜜', cover:'friends', when:'草坪、海边、操场', light:'日落前柔光', pitfall:'最边上的人别紧贴画框' },
    shots:[['肩并肩','横握手机，大家并排背对镜头，肩膀自然靠近'],['一起挥手','保持站位，朝远处挥手，头顶多留一点空间']],
  },
  road: {
    title:'公路尽头的山谷', comps:['引导线','水平线'],
    guide:{ kicker:'旅行 · 风景', cover:'road', when:'观景台、步道', light:'傍晚斜光', pitfall:'只在安全观景点取景，不进入车道' },
    shots:[['通向远山','在安全位置用路缘线引向山谷'],['层叠山影','镜头微抬，保留山脊和天空的明暗层次']],
  },
};

// 从本机参考图生成跟拍步骤；服务端仅接收当前选中的参考图及目标。
function syncPersonalPacks(refs) {
  for (const [id, p] of Object.entries(lensPacks)) if (p.personal) delete lensPacks[id];
  for (const ref of refs) {
    if (!/^user-[a-z0-9-]+$/.test(ref.id) || !/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(ref.src)) continue;
    const clean = value => String(value || '').replace(/[<>"'&]/g, '').slice(0,32);
    const comp = clean(ref.comp) || '构图';
    const light = clean(ref.lighting) || '参照照片的明暗关系';
    lensPacks[ref.id] = {
      title:clean(ref.title) || '我的参考图', personal:true, src:ref.src, comps:[comp],
      guide:{ kicker:'我的 · 跟拍', when:clean(ref.scene) || '参考图场景', light, pitfall:'以现场环境为准，忽略无法复现的元素' },
      guide_parts:ref.scene === '人像' ? ['person','head','hand'] : ['person','hand','person'],
      shots:[['找机位',`参考原图的${comp}，对齐主体位置和景别`],['找光线',`观察参考图的${light}，让主体靠近相似光源`],
        ['复刻细节',ref.scene === '人像' ? '对照参考图的身体方向、手势和视线，优先调整最明显的差异' : '对照原图的前后层次、角度和留白，完成拍摄']],
    };
  }
}

if (typeof window !== 'undefined') {
  try { syncPersonalPacks(JSON.parse(localStorage.getItem('apc_custom_refs') || '[]')); } catch {}
}

function readPackIds(key) {
  try {
    const ids = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(ids) ? ids.filter(id => Object.hasOwn(lensPacks, id)) : [];
  } catch { return []; }
}

if (typeof module !== 'undefined') module.exports = { lensPacks, compositionTips };