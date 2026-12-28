/**
 * ============================================================
 *  外部模型（.glb / .gltf）替换配置
 * ============================================================
 *  想换成 Sketchfab 等来源的高精度免费模型时：
 *  1. 把模型文件放进 `public/models/`（例如 `public/models/monster.glb`）；
 *  2. 把下面对应字段改成相对路径，例如 `monsterUrl: 'models/monster.glb'`；
 *  3. 重新 `npm run build` 部署即可，无需改其它代码。
 *
 *  - monsterUrl：替换程序化怪物。模型原点应在脚底、朝向 +Z，
 *    程序会自动把高度缩放到约 2.6 米并贴地。
 *  - props：额外摆进场景的装饰模型（雕像、盔甲、家具等），
 *    每项给位置 / 旋转 / 缩放；加载失败会被忽略，不影响游戏。
 *  - 留空（'' / []）时全部使用内置程序化建模，零外部资源依赖。
 */
export interface PropModelConfig {
  url: string;
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}

export const MODEL_CONFIG: { monsterUrl: string; props: PropModelConfig[] } = {
  monsterUrl: '',
  props: [
    // 示例（取消注释并放入对应文件即可生效）：
    // { url: 'models/armor.glb', position: [-6.5, 0, 9.5], rotationY: Math.PI, scale: 1 },
    // { url: 'models/statue.glb', position: [6.5, 0, 9.5], rotationY: Math.PI, scale: 1 },
  ],
};

/** 构建版本号：与 public/sw.js VERSION 同步 bump，主页可见，方便确认真机拿到新版 */
export const BUILD_VERSION = 'v14';

/** 古堡尺寸常量（单位：米） */
export const CASTLE = {
  halfW: 34, // 新古堡 x: -34 .. 34（68m 宽）
  halfD: 24, // 新古堡 z: -24 .. 24（48m 深，含南护城河+外前庭；主体 z -24..16）
  floorH: 4, // 医院层高（新古堡层高 5.4 见 castle.ts castleFloorH）
  floors: 3, // 1F 大厅宴会厨房 / 2F 客房图书馆 / 3F 阁楼塔楼；每层 15 间房
  eyeH: 1.62,
  playerR: 0.3,
  totalKeys: 10, // 一共 10 把钥匙：1F 3 把 / 2F 3 把 / 3F 4 把
};

/**
 * ============================================================
 *  双地图主题配置（地图参数化核心）
 * ============================================================
 *  两张地图共用同一套引擎/怪物 AI/联机协议，差异全部收敛到这里：
 *  房间表、材质集、道具模型、文案、光影、音效集按 mapId 切换。
 *  - castle：破败欧式古堡（默认），10 把黄铜钥匙 + 木质衣柜门缝
 *  - hospital：市立现代综合医院（废弃），68×28m 三层四角楼梯，10 张门禁卡 + 铁皮更衣柜百叶缝
 */
export type MapId = 'castle' | 'hospital' | 'school' | 'house';

/** 难度：低=1 只女鬼 / 中=2 只 / 高=3 只（只改只数） */
export type Difficulty = 'low' | 'mid' | 'high';
export const DIFFICULTY_GHOSTS: Record<Difficulty, number> = { low: 1, mid: 2, high: 3 };
export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  low: '低 · 1只女鬼', mid: '中 · 2只女鬼', high: '高 · 3只女鬼',
};
export function isDifficulty(v: unknown): v is Difficulty {
  return v === 'low' || v === 'mid' || v === 'high';
}

export interface MapTheme {
  id: MapId;
  /** 地图名（选择卡片 / 大厅显示） */
  name: string;
  /** 英文副题 */
  subtitle: string;
  /** 一句话氛围描述（选择卡片） */
  tagline: string;
  /** 收集物名称：钥匙 / 门禁卡 */
  itemName: string;
  /** 收集物量词：把 / 张 */
  itemUnit: string;
  /** 躲藏点名称：衣柜 / 更衣柜 */
  hideName: string;
  /** 纸条类名称：纸条 / 病历记录 */
  noteName: string;
  /** 正门名称 */
  doorName: string;
  /** 场景雾色 / 密度 */
  fogColor: number;
  fogDensity: number;
  /** 环境光（天/地）与强度 */
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  /** 点光源池颜色（烛光暖橙 / 日光灯冷白）与基准强度 */
  lampColor: number;
  lampIntensity: number;
  /** 手电光色 */
  flashColor: number;
  /** 楼层数（古堡/医院 3，学校 5） */
  floors: number;
  // 女鬼出生点每局随机（候选池见 castle.ts ghostSpawns，种子同步见 engine.ts）
}

export const MAPS: Record<MapId, MapTheme> = {
  castle: {
    id: 'castle',
    name: '山字型中世纪古堡',
    subtitle: 'CASTLE ESCAPE · 68×48',
    tagline: '仪式献祭驱魔 · 四件真遗物净化 · 冷灰石堡',
    itemName: '钥匙',
    itemUnit: '把',
    hideName: '衣柜',
    noteName: '纸条',
    doorName: '正门',
    fogColor: 0x050706, // 几百年没人住：雾更冷更暗
    fogDensity: 0.023, // 写实轮雾减薄:纵深靠光池不靠雾吞 // 雾气加重（外前庭仰视塔楼仍可见；医院 0.038 不变）
    hemiSky: 0x29363a, // 冷青天光
    hemiGround: 0x0a0906,
    hemiIntensity: 0.3, // 环境光略压暗（纹理本身已加重做旧，不靠全黑；看路找钥匙不受影响）
    lampColor: 0xe6b184, // 烛火本色暖(小面积,不温馨化)
    lampIntensity: 6.5,
    flashColor: 0xdcecf5, // 手电冷白
    floors: 3,
  },
  hospital: {
    id: 'hospital',
    name: '市立现代综合医院',
    subtitle: 'MUNICIPAL GENERAL HOSPITAL',
    tagline: '电力恢复急救撤离 · B1 发电机 · 后院救护车铁门',
    itemName: '门禁卡',
    itemUnit: '张',
    hideName: '更衣柜',
    noteName: '病历记录',
    doorName: '急诊大门',
    fogColor: 0x060a08, // 医院再暗一点（Ma 14:48）：雾更黑更浓
    fogDensity: 0.031, // 写实轮:走廊纵深看得见,手电外仍暗 // 再暗一档（Ma 14:48 补充）：手电光圈外基本黑
    hemiSky: 0x3d4f47,
    hemiGround: 0x10140f,
    hemiIntensity: 0.24, // 环境光再降：手电成唯一主要光源（照到的路/卡反光看得清）
    lampColor: 0xcfe8d8,
    lampIntensity: 5.2, // 日光灯再弱（decay=2；且约四成灯管坏死只剩微光，见 engine）
    flashColor: 0xf2f7e8,
    floors: 3,
  },
  school: {
    id: 'school',
    name: '午夜废弃学校',
    subtitle: 'MIDNIGHT ABANDONED SCHOOL',
    tagline: 'U字形五层教学楼 · 11 步找线索解谜 · 操场撤离',
    itemName: '钥匙',
    itemUnit: '把',
    hideName: '储物柜',
    noteName: '纸条',
    doorName: '操场中央铁门',
    fogColor: 0x0a1116, // 青黑雾（《十四樓》式：走廊尽头被青雾吞没）
    fogDensity: 0.019, // 写实轮:中庭立面/操场全景清晰 // 雾加重：走廊纵深去饱和融化；中庭仰视 5 层立面仍可见
    hemiSky: 0x46565e, // 青绿冷天光（青橙调色阴影侧）
    hemiGround: 0x0d1214,
    hemiIntensity: 0.38, // 写实轮:中庭立面有层次不死黑;写实第三轮:暗部压暗,靠光池/手电层次：靠走廊荧光灯光池+暖窗光+手电布光
    lampColor: 0xd8ecff, // 走廊荧光灯冷白光池
    lampIntensity: 7.5, // decay=2：灯下形成一串衰减光池（原 3.4 太平）
    flashColor: 0xe4f0ff, // 手电冷白（学校）
    floors: 5,
  },
  house: {
    id: 'house',
    name: 'SHE MUST LIVE · 旧宅守夜',
    subtitle: 'SHE MUST LIVE · OLD HOUSE VIGIL',
    tagline: '逐时守夜 00:00-06:00 · 真假幻觉辨别 · 客厅祭坛驱魔',
    itemName: '理智',
    itemUnit: '点',
    hideName: '衣柜',
    noteName: '守夜须知',
    doorName: '前院铁门',
    fogColor: 0x0a1016, // 冷蓝黑雾，不染暖色
    fogDensity: 0.015, // 写实轮:室内纵深看得清,雾只吞前院远端
    hemiSky: 0x42586a, // 冷色天光填充:暗部蓝灰层次,压住烛光橙(现实夜晚白平衡)
    hemiGround: 0x161a1e,
    hemiIntensity: 0.24, // 实用光+手电布光为主,半球光只给暗部冷层次不假补光
    lampColor: 0xd6e4ec, // 实用光冷白(台灯/吊灯),暖色只留手持蜡烛小光池
    lampIntensity: 5.5,
    flashColor: 0xdcecf5,
    floors: 3,
  },
};

export function isMapId(v: unknown): v is MapId {
  return v === 'castle' || v === 'hospital' || v === 'school' || v === 'house';
}

/** 旧蓝图古堡两条楼梯平面范围（已停用，保留兼容） */
export const STAIRS = {
  west: { xMin: -22, xMax: -17.6, zMin: -10, zMax: 6 },
  east: { xMin: 17.6, xMax: 22, zMin: -6, zMax: 10 },
};

/**
 * 新古堡（山字型 68×48m，主体 z -24..16，层高 5.4m）平面范围（小地图绘制用）：
 * 四角塔楼梯 + 北侧中央大楼梯（双跑折返贯通三层）、东西双庭院、
 * 南护城河 z16..19.6 + 吊桥 + 外前庭 z19.6..24（出生点）。
 */
export const CASTLE_NEW = {
  halfW: 34,
  halfD: 24,
  floorH: 5.4,
  stairs: [
    { xMin: -34, xMax: -26.8, zMin: -24, zMax: -15.4 }, // 西北塔楼梯
    { xMin: 26.8, xMax: 34, zMin: -24, zMax: -15.4 }, // 东北塔楼梯
    { xMin: -34, xMax: -26.8, zMin: 7.4, zMax: 16 }, // 西南塔楼梯
    { xMin: 26.8, xMax: 34, zMin: 7.4, zMax: 16 }, // 东南塔楼梯
    { xMin: -4.6, xMax: 4.6, zMin: -24, zMax: -15.4 }, // 中央大楼梯
  ],
  courtyards: [
    { xMin: -20, xMax: -8, zMin: -14, zMax: 6 }, // 西庭院
    { xMin: 8, xMax: 20, zMin: -14, zMax: 6 }, // 东庭院
  ],
  moat: { xMin: -34, xMax: 34, zMin: 16, zMax: 19.6 },
  bridge: { xMin: -1.9, xMax: 1.9, zMin: 15.4, zMax: 20.2 },
  forecourt: { xMin: -34, xMax: 34, zMin: 19.6, zMax: 24 },
  spawn: { x: 0, z: 22.6 },
};

/** 新医院尺寸（68×28m）与四角安全楼梯平面范围（小地图绘制用） */
export const HOSPITAL = {
  halfW: 34,
  halfD: 14,
  stairs: [
    { xMin: -34, xMax: -28, zMin: -14, zMax: -7 },
    { xMin: 28, xMax: 34, zMin: -14, zMax: -7 },
    { xMin: -34, xMax: -28, zMin: 7, zMax: 14 },
    { xMin: 28, xMax: 34, zMin: 7, zMax: 14 },
  ],
};

/** 午夜废弃学校：U字形 60×38m 五层（北主楼+东西翼，中庭南校门） */
export const SCHOOL = {
  halfW: 30, halfD: 19, floorH: 4, floors: 5,
  stairs: [
    { xMin: -30, xMax: -23, zMin: 9, zMax: 15 }, // 西端楼梯
    { xMin: 23, xMax: 30, zMin: 9, zMax: 15 }, // 东端楼梯
    { xMin: -4, xMax: 4, zMin: -19, zMax: -11.5 }, // 北中央楼梯
  ],
};
