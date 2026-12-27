/** 古堡仪式献祭 / 医院电力撤离：状态、点位、线索本（联机同步 state，种子推导一致） */
import type { JournalEntry } from './puzzle';

export interface QuestPoint { id: string; x: number; y: number; z: number; label: string }

/* ---------- 古堡仪式 ---------- */
export interface RelicDef { name: string; feature: string; color: number }
export const RELICS: RelicDef[] = [
  { name: '裂纹银杯', feature: '杯身一道竖裂，杯底刻着倒十字', color: 0xb8bcc2 },
  { name: '黑曜石匕首', feature: '通体漆黑，刃口无反光', color: 0x1a1c20 },
  { name: '锈铁钥匙串', feature: '三把钥匙锈成一团，最大一把齿断了', color: 0x7a4a30 },
  { name: '人骨念珠', feature: '珠子大小不一，绳结是头发编的', color: 0xd8d0bc },
  { name: '铜镜碎片', feature: '镜面蒙雾，照不出人脸', color: 0x8a7a52 },
  { name: '蜡封信件', feature: '黑蜡封口，封印是闭着的眼睛', color: 0x5a4a3a },
  { name: '石雕小像', feature: '无面女像，双手捧着自己的头', color: 0x6a7076 },
  { name: '银铃铛', feature: '铃舌被焊死，摇不出声', color: 0xc2c6cc },
];
/** 6 个散落点（左右翼）：种子决定哪 4 个是真遗物、对应哪件 */
export const RELIC_SPOTS: QuestPoint[] = [
  { id: 'relic0', x: -24, y: 0.9, z: -19, label: '厨房与酒窖' },
  { id: 'relic1', x: 24, y: 0.9, z: -19, label: '圣堂' },
  { id: 'relic2', x: -27, y: 0.9, z: 3.5, label: '武器库' },
  { id: 'relic3', x: 27, y: 0.9, z: 3.5, label: '马厩' },
  { id: 'relic4', x: -17, y: 6.3, z: -19, label: '2F 主卧' },
  { id: 'relic5', x: 27, y: 6.3, z: -9, label: '2F 图书馆' },
];
export function relicLayout(seed: number): { spot: number; relic: number }[] {
  let s = (seed ^ 0x9e3779b9) >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const spots = [0, 1, 2, 3, 4, 5];
  const relics = RELICS.map((_, i) => i);
  for (let i = spots.length - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0;[spots[i], spots[j]] = [spots[j], spots[i]]; }
  for (let i = relics.length - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0;[relics[i], relics[j]] = [relics[j], relics[i]]; }
  // 前 4 个 spot 是真遗物（对应 relics 前 4），后 2 个 spot 是假干扰物（relics 后 2）
  return spots.map((spot, i) => ({ spot, relic: relics[i] }));
}
export interface CastleQuest {
  stele: boolean; lighter: boolean; awake: boolean;
  carrying: number; // spot id，-1 无
  taken: number[]; purified: number[]; // spot ids
  gateProgress: number; gateOpen: boolean;
}
export const emptyCastleQuest = (): CastleQuest => ({
  stele: false, lighter: false, awake: false, carrying: -1,
  taken: [], purified: [], gateProgress: 0, gateOpen: false,
});
export const CASTLE_POINTS: QuestPoint[] = [
  { id: 'stele', x: 0, y: 1.2, z: -10.5, label: '祭坛石碑' },
  { id: 'lighter', x: 1.6, y: 0.9, z: -8, label: '仪式打火机' },
  { id: 'altar', x: 0, y: 1.0, z: -8, label: '石雕祭坛' },
  ...RELIC_SPOTS,
  { id: 'castleGate', x: 0, y: 1.2, z: 23.5, label: '外庭中央铁门' },
];
export function castleJournal(q: CastleQuest, seed: number): JournalEntry[] {
  const out: JournalEntry[] = [];
  if (q.stele) {
    const layout = relicLayout(seed);
    const trues = layout.slice(0, 4).map((l) => RELICS[l.relic]);
    out.push({
      id: 'stele', title: '祭坛石碑',
      text: '「四件真遗物，特征如下，假物焚之招祸：\n'
        + trues.map((r) => `· ${r.name}——${r.feature}`).join('\n')
        + '\n一次只能携一件回祭坛，长按点火净化。四件全净，封印石门开，外庭铁门可出。」',
    });
  }
  if (q.awake) out.push({
    id: 'awake', title: '她醒了',
    text: '拿起第一件遗物时，整座古堡的蜡烛同时矮了一截。她在三翼之间巡逻。\n每净化一件，她更快一档，并冲回中轴巡查——躲大厅两侧石棺暗格。',
  });
  if (q.purified.length >= 4) out.push({
    id: 'seal', title: '封印解除',
    text: '四簇幽蓝火焰燃起，封印石门开了。她狂暴了——冲外庭中央铁门，长按推开。',
  });
  return out;
}
export function castleObjective(q: CastleQuest): string {
  if (!q.stele) return '仪式 · 去宴会大厅祭坛读石碑';
  if (!q.lighter) return '仪式 · 拿祭坛旁的仪式打火机';
  if (q.purified.length >= 4) return '冲外庭中央铁门，长按推开！';
  if (q.carrying >= 0) return `携遗物回祭坛长按点火净化（${q.purified.length}/4）`;
  return `找真遗物搬回祭坛（已净化 ${q.purified.length}/4）`;
}

/* ---------- 医院撤离 ---------- */
export interface HospitalQuest {
  guide: boolean; toolbox: boolean; battery: boolean; power: boolean;
  badge: boolean; chip: boolean; console_: boolean;
  gateProgress: number; gateOpen: boolean;
}
export const emptyHospitalQuest = (): HospitalQuest => ({
  guide: false, toolbox: false, battery: false, power: false,
  badge: false, chip: false, console_: false, gateProgress: 0, gateOpen: false,
});
/** 房间映射：B1 锅炉房/太平间 = 1F 深处西侧（急诊观察/影像区改造），后院 = 1F 南侧救护车区 */
export const HOSPITAL_POINTS: QuestPoint[] = [
  { id: 'guide', x: 0, y: 1.0, z: 0, label: '导诊台疏散指引' },
  { id: 'toolbox', x: 2.5, y: 0.9, z: 1.5, label: '工具箱' },
  { id: 'battery', x: -24, y: 0.9, z: -11.5, label: 'B1 太平间备用电池' },
  { id: 'generator', x: -19, y: 1.0, z: -11.5, label: 'B1 锅炉房发电机' },
  { id: 'badge', x: -13, y: 0.9, z: 3.5, label: '1F 药房化验室院长工牌' },
  { id: 'chip', x: 20, y: 4.9, z: -11.5, label: '2F ICU 电梯主控芯片' },
  { id: 'console', x: 0, y: 4.9, z: 0, label: '2F 护士站疏散控制台' },
  { id: 'hospGate', x: 20, y: 1.2, z: 12.8, label: '后院救护车铁门' },
];
export function hospitalJournal(q: HospitalQuest): JournalEntry[] {
  const out: JournalEntry[] = [];
  if (q.guide) out.push({
    id: 'guide', title: '疏散指引（导诊台）',
    text: '停电时：拿工具箱去 B1（1F 深处西侧锅炉房/太平间），备用电池装发电机拉闸恢复基础电力。\n然后 1F 药房化验室取院长工牌，刷卡上 2F 手术室/ICU 取保险丝与电梯主控芯片，插 2F 护士站控制台启动疏散程序，后院逃生门解锁。',
  });
  if (q.power) out.push({
    id: 'power', title: '基础电力恢复',
    text: '发电机轰鸣，应急灯转冷绿。1F 药房与 2F 楼梯解锁。\n轰鸣惊动了她——她在巡逻。躲病床底和储物柜，隔帘轮椅能挡视线。',
  });
  if (q.chip) out.push({
    id: 'chip', title: '电梯主控芯片',
    text: '拔下芯片时监护仪长鸣，她听见了。去 2F 护士站插芯片启动疏散程序。',
  });
  if (q.console_) out.push({
    id: 'console', title: '疏散程序启动',
    text: '冷红警示广播响起，她狂暴了。1F 后院逃生门已解锁——冲后院救护车铁门，刷工牌长按卷帘门。',
  });
  return out;
}
export function hospitalObjective(q: HospitalQuest): string {
  if (!q.guide) return '撤离 · 1F 导诊台看疏散指引';
  if (!q.toolbox) return '撤离 · 拿导诊台旁工具箱';
  if (!q.battery) return '撤离 · 去 B1 太平间拿备用电池';
  if (!q.power) return '撤离 · B1 锅炉房装电池拉闸';
  if (!q.badge) return '撤离 · 1F 药房化验室拿院长工牌';
  if (!q.chip) return '撤离 · 刷卡上 2F ICU 取主控芯片';
  if (!q.console_) return '撤离 · 2F 护士站插芯片启动疏散';
  if (!q.gateOpen) return '冲 1F 后院救护车铁门，刷工牌长按卷帘门！';
  return '冲出去！';
}

/* ---------- SHE MUST LIVE 旧宅守夜 ---------- */
export interface HouseQuest {
  stage: number; // 0..6 逐时阶段 00:00->06:00
  stageT: number; sanity: number; exorcised: boolean;
  gateProgress: number; gateOpen: boolean; illusion: string; events: number;
  fuse: boolean; // B1 备用保险丝（驱魔前置）
  supply: number; // 厨房符咒/蜡烛补给剩余次数
  windows: number[]; // 已打开的窗 id（门窗状态联机同步）
  checked: number; // 女儿卧室安抚/检查次数
}
export const emptyHouseQuest = (): HouseQuest => ({
  stage: 0, stageT: 0, sanity: 100, exorcised: false,
  gateProgress: 0, gateOpen: false, illusion: '', events: 0,
  fuse: false, supply: 3, windows: [], checked: 0,
});
export const HOUSE_POINTS: QuestPoint[] = [
  { id: 'houseNote', x: 0, y: 4.9, z: -4.2, label: '玄关守夜须知' },
  { id: 'exorcise', x: -5.2, y: 4.9, z: -4.6, label: '客厅驱魔石雕祭坛' },
  { id: 'houseGate', x: 0, y: 5.1, z: -20.5, label: '前院铁门刷卡密码锁' },
  { id: 'fakeDoor', x: 0, y: 5.1, z: -5.9, label: '玄关锁死大门' },
  { id: 'monitor', x: -6, y: 5.3, z: 5.5, label: '书房CCTV监控台' },
  { id: 'radio', x: -7.4, y: 5.2, z: 4.3, label: '书房收音机' },
  { id: 'supply', x: 6.2, y: 5.3, z: 3.3, label: '厨房蜡烛符咒盒' },
  { id: 'fuse', x: 0.4, y: 1.5, z: 0.6, label: 'B1总电箱备用保险丝' },
  { id: 'daughter', x: -6, y: 9.0, z: -3.4, label: '女儿卧室安抚检查' },
  { id: 'win0', x: -6, y: 6.0, z: 5.9, label: '书房窗' },
  { id: 'win1', x: -5.2, y: 6.0, z: -5.9, label: '客厅窗' },
  { id: 'win2', x: -6, y: 10.0, z: -5.9, label: '女儿卧室加固窗' },
];
export const HOUSE_CLOCK = ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00'];
export function houseObjective(q: HouseQuest): string {
  if (q.gateOpen) return '守夜 · 铁门已开';
  if (q.stage >= 6 && q.exorcised) return '守夜 06:00 · 冲前院铁门长按推开';
  if (q.stage >= 6) return '守夜 06:00 · 去地下室完成驱魔节点';
  return `守夜 ${HOUSE_CLOCK[q.stage]} · 撑过这一小时（理智 ${Math.round(q.sanity)}）${q.exorcised ? ' · 驱魔已完成' : q.fuse ? ' · 去客厅祭坛驱魔' : ' · B1拿保险丝'}`;
}
export function houseJournal(q: HouseQuest): JournalEntry[] {
  const out: JournalEntry[] = [{
    id: 'houseNote', title: '守夜须知',
    text: '00:00 守到 06:00。她会敲门、学人影、让灯闪——多半是假的，去书房看监控能辨真假。\n真威胁有心跳和脚步声；对假象互动会掉理智，厨房有符咒蜡烛补给。\n女儿卧室要时常安抚检查，但别久留。B1 总电箱拿备用保险丝，装上才能在客厅祭坛驱魔，06:00 前院铁门解锁。',
  }];
  if (q.exorcised) out.push({ id: 'exorcise', title: '驱魔节点', text: '祭台冷火已燃。撑到 06:00，冲前院铁门。' });
  return out;
}
