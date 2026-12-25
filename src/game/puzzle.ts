/** 学校 5 节点解谜：状态、每局随机密码、线索本文本（联机只同步 flags，密码由房主种子全队推导一致） */
export interface PuzzleFlags {
  duty: boolean; // 节点1 读值班记录 -> 101 解锁
  uv: boolean; // 拿到 UV 紫光灯 -> 102 解锁
  diary: boolean; // 残缺日记（密码后两位）
  uvSeen: boolean; // UV 照出隐藏数字（密码前两位）
  fuse: boolean; // 铁皮箱开 -> 保险丝 -> 104 解锁
  power: boolean; // 合闸 -> 应急灯+警报+2F 门禁解锁
  medical: boolean; // 病历单（日期密码）
  tape: boolean; // 保险箱开 -> 真相录音带+大门解锁卡 -> 操场侧门解锁
  sideOpen: boolean; // 推开操场侧门 -> 警报+女鬼狂暴
  gateCodeOk: boolean; // 中央铁门刷卡+真相密码正确
  gateProgress: number; // 开门进度 0..1（长按 4 秒，不暂停）
  gateOpen: boolean;
}
export const emptyPuzzle = (): PuzzleFlags => ({
  duty: false, uv: false, diary: false, uvSeen: false, fuse: false,
  power: false, medical: false, tape: false, sideOpen: false,
  gateCodeOk: false, gateProgress: 0, gateOpen: false,
});

export interface PuzzleCodes { fuse: string; date: string; truth: string; month: number; day: number }

/** 每局随机密码（防背板）：种子与女鬼/钥匙共用房主种子，联机全队一致 */
export function puzzleCodes(seed: number): PuzzleCodes {
  let s = (seed ^ 0x5eed1234) >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const d = () => Math.floor(rnd() * 10);
  const fuse = `${d()}${d()}${d()}${d()}`;
  const month = 1 + Math.floor(rnd() * 12);
  const day = 1 + Math.floor(rnd() * 28);
  const date = `${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  // 真相密码 = 铁皮箱密码前两位 + 病历日期后两位（录音带里交代拼法）
  const truth = fuse.slice(0, 2) + date.slice(2, 4);
  return { fuse, date, truth, month, day };
}

export interface JournalEntry { id: string; title: string; text: string }

export function journalEntries(f: PuzzleFlags, c: PuzzleCodes): JournalEntry[] {
  const out: JournalEntry[] = [];
  if (f.duty) out.push({
    id: 'duty', title: '值班记录（108 门卫室）',
    text: '封楼那晚我把 UV 紫光灯锁进了 101 储物间。\n102 档案室的墙上有人用荧光笔写了东西，普通光看不见。\n——老陈，最后一班。',
  });
  if (f.uv) out.push({
    id: 'uv', title: 'UV 紫光灯',
    text: '拿到了紫光灯。点「UV」按钮切换紫光模式，照墙面/黑板能显出隐藏字迹。',
  });
  if (f.diary) out.push({
    id: 'diary', title: '残缺日记（102 档案室）',
    text: `……铁皮箱的密码我只记得后两位是「${c.fuse.slice(2)}」。\n前两位写在墙上，只有紫光能看见。她不喜欢紫光。`,
  });
  if (f.uvSeen) out.push({
    id: 'uvSeen', title: '墙面荧光数字（102）',
    text: `紫光下墙面浮出两个数字：「${c.fuse.slice(0, 2)}」。\n和日记里的后两位拼起来，就是铁皮箱的四位密码。`,
  });
  if (f.fuse) out.push({
    id: 'fuse', title: '保险丝',
    text: '铁皮箱里是一根保险丝。104 配电房的配电柜缺的正是这个——装上合闸，全校应急灯会亮，2F 门禁也会解锁。\n但警报声会把她引到 1F。',
  });
  if (f.power) out.push({
    id: 'power', title: '合闸（104 配电房）',
    text: '应急灯亮了，2F 门禁解锁。\n教务处在 204，校医室在 207——真相应该锁在教务处的保险箱里。',
  });
  if (f.medical) out.push({
    id: 'medical', title: '病历单（207 校医室）',
    text: `病历日期：${c.month} 月 ${c.day} 日。\n页脚小字：「保险箱密码就是我入院那天，月日四位。」`,
  });
  if (f.tape) out.push({
    id: 'tape', title: '真相录音带 + 大门解锁卡（204 教务处）',
    text: '录音摘要：「南校门早就封死了。想出去只能走 1F 侧门去操场，操场中央铁门刷卡，再输真相密码——铁皮箱密码前两位，加上病历日期后两位。\n推开侧门警报就会响，她会发疯。操场没有柜子，只能绕篮球架和看台。」',
  });
  if (f.sideOpen) out.push({
    id: 'side', title: '操场',
    text: '警报响了，她狂暴了。冲到操场中央铁门，刷卡输真相密码，长按开门——读条时不能停，她就在身后。',
  });
  return out;
}

export function puzzleObjective(f: PuzzleFlags): string {
  if (!f.duty) return '线索 1/5 · 去 108 门卫室读值班记录';
  if (!f.uv) return '线索 1/5 · 去 101 储物间拿 UV 紫光灯';
  if (!f.fuse) return '线索 2/5 · 102 档案室拼密码开铁皮箱';
  if (!f.power) return '线索 3/5 · 去 104 配电房装保险丝合闸';
  if (!f.tape) return '线索 4/5 · 2F 校医室找病历，开教务处保险箱';
  if (!f.sideOpen) return '线索 5/5 · 1F 侧门去操场';
  if (!f.gateOpen) return '线索 5/5 · 操场中央铁门刷卡开门';
  return '冲出铁门！';
}
