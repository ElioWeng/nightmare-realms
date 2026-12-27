/** 学校 11 步解谜（1-5F 链）：状态、每局随机密码、线索本文本
 * 联机只同步 flags，密码由房主种子全队推导一致。线索本只收录原始线索，
 * 不合成最终真相密码、无任务箭头。 */
export interface PuzzleFlags {
  duty: boolean; // 1 读值班记录 -> 101 解锁
  uv: boolean; // 2 拿 UV 紫光灯 -> 102 解锁
  diary: boolean; // 3 日记（密码A后两位）
  uvSeen: boolean; // 3 UV 照墙（密码A前两位）
  fuse: boolean; // 3 铁皮箱开 -> 保险丝 -> 104 解锁
  power: boolean; // 4 合闸 -> 应急灯+警报+2F解锁+女鬼激活
  medical: boolean; // 5 病历单（日期密码B）
  safe204: boolean; // 6 204保险箱开 -> 3F门禁卡+残缺校报 -> 3F/305解锁
  chemSeen: boolean; // 7 305 UV照隐藏编号C
  chemOpen: boolean; // 7 输编号开柜门（撬棍/钥匙在柜内可见，尚未拾取）
  chem: boolean; // 7 拾取撬棍+4F钥匙 -> 4F解锁
  pry: boolean; // 8 撬棍破402门
  broadcast: boolean; // 8 402撬门录音日志 -> 5F锁具密码+真相线索 -> 5F解锁
  principal: boolean; // 9 输5F锁具密码开501
  tape: boolean; // 9 501暗格真相录音带+操场解锁卡（触发熄灯女鬼逼近）-> 侧门解锁
  sideOpen: boolean; // 10 推操场侧门 -> 警报+狂暴
  gateCodeOk: boolean; // 11 中央铁门刷卡+真相密码(A前2+B后2)
  gateProgress: number;
  gateOpen: boolean;
}
export const emptyPuzzle = (): PuzzleFlags => ({
  duty: false, uv: false, diary: false, uvSeen: false, fuse: false,
  power: false, medical: false, safe204: false, chemSeen: false, chemOpen: false, chem: false, pry: false,
  broadcast: false, principal: false, tape: false, sideOpen: false,
  gateCodeOk: false, gateProgress: 0, gateOpen: false,
});

export interface PuzzleCodes {
  fuse: string; date: string; chem: string; lock5: string; truth: string;
  month: number; day: number;
}

export function puzzleCodes(seed: number): PuzzleCodes {
  let s = (seed ^ 0x5eed1234) >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const d = () => Math.floor(rnd() * 10);
  const fuse = `${d()}${d()}${d()}${d()}`; // 密码A
  const month = 1 + Math.floor(rnd() * 12);
  const day = 1 + Math.floor(rnd() * 28);
  const date = `${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`; // 密码B
  const chem = `${d()}${d()}${d()}${d()}`; // 编号C
  const lock5 = `${d()}${d()}${d()}${d()}`; // 5F锁具密码
  const truth = fuse.slice(0, 2) + date.slice(2, 4); // A前2+B后2（线索本不合成显示）
  return { fuse, date, chem, lock5, truth, month, day };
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
    text: '铁皮箱里是一根保险丝。104 配电房的配电柜缺的正是这个——装上合闸，应急灯会亮，2-5F 楼梯门全解锁、每一层都可以去（推进房间仍各自上锁）。\n但警报声会把她惊醒，引到 1F。',
  });
  if (f.power) out.push({
    id: 'power', title: '合闸（104 配电房）',
    text: '应急灯亮了，2F 门禁解锁，她醒了。\n教务处在 204，校医室在 207——先去校医室翻病历。',
  });
  if (f.medical) out.push({
    id: 'medical', title: '病历单（207 校医室）',
    text: `病历日期：${c.month} 月 ${c.day} 日。\n页脚小字：「保险箱密码就是我入院那天，月日四位。」`,
  });
  if (f.safe204) out.push({
    id: 'safe204', title: '3F 门禁卡 + 残缺校报（204 教务处）',
    text: '保险箱里是 3F 门禁卡和一张残缺校报。\n校报残文：「……305 实验室危化品柜的编号只有紫光下才看得全，柜里存着 4F 的钥匙和维修撬棍……校长把真相锁进了 501 暗格……」\n步骤：上 3F 进 305 → 点「UV」紫光照柜门 → 交互记录编号 → 再交互输编号开柜 → 柜门开后交互拾取里面的撬棍和 4F 钥匙。',
  });
  if (f.chemSeen) out.push({
    id: 'chemSeen', title: '危化品柜隐藏编号（305 实验室）',
    text: `紫光下柜门浮出编号：「${c.chem}」。\n对着危化品柜交互，输入这个编号开柜；柜门打开后，再交互一次拾取柜里的撬棍和 4F 钥匙。`,
  });
  if (f.chem) out.push({
    id: 'chem', title: '4F 钥匙 + 撬棍（305 危化品柜）',
    text: '拿到 4F 钥匙和撬棍。402 广播室的门被木板钉死了——撬棍能撬开。',
  });
  if (f.broadcast) out.push({
    id: 'broadcast', title: '录音日志（402 广播室）',
    text: `录音摘要：「501 校长室的锁具密码是 ${c.lock5}，暗格里有真相录音带和操场解锁卡。\n操场中央铁门的真相密码，拼法是：铁皮箱密码的前两位，加上病历日期的后两位。自己拼，我不能直接说出来。」`,
  });
  if (f.tape) out.push({
    id: 'tape', title: '真相录音带 + 操场解锁卡（501 校长室暗格）',
    text: '拿到了。顶楼灯灭了，她在逼近——逃回 1F，推侧门去操场。\n操场没有柜子，只能绕篮球架和看台，冲中央铁门刷卡输真相密码。',
  });
  if (f.sideOpen) out.push({
    id: 'side', title: '操场',
    text: '警报响了，她狂暴了。冲到操场中央铁门，刷卡输真相密码，长按开门——读条时不能停，她就在身后。',
  });
  return out;
}

export function puzzleObjective(f: PuzzleFlags): string {
  if (!f.duty) return '1/11 · 去 108 门卫室读值班记录';
  if (!f.uv) return '2/11 · 去 101 储物间拿 UV 紫光灯';
  if (!f.fuse) return '3/11 · 102 档案室拼密码开铁皮箱';
  if (!f.power) return '4/11 · 去 104 配电房装保险丝合闸';
  if (!f.medical) return '5/11 · 上 2F，207 校医室翻病历单';
  if (!f.safe204) return '6/11 · 204 教务处开保险箱';
  if (!f.chem) return f.chemOpen ? '7/11 · 305 危化品柜已开——交互拾取撬棍和 4F 钥匙' : '7/11 · 刷卡上 3F，305 实验室开危化品柜';
  if (!f.broadcast) return '8/11 · 上 4F，撬棍破 402 广播室门';
  if (!f.tape) return '9/11 · 上 5F，501 校长室暗格';
  if (!f.sideOpen) return '10/11 · 逃回 1F，侧门去操场';
  if (!f.gateOpen) return '11/11 · 操场中央铁门刷卡开门';
  return '冲出铁门！';
}
