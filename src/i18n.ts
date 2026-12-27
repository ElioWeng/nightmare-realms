// 语言切换（Ma 12-27:主页加语言选项中文/English,记住选择）
// DOM 文本节点词典翻译:覆盖主页/设置/HUD横幅/提示/线索本等 React 渲染文案;
// 3D 贴图文字(门牌等)保持中文。切回中文靠原文 WeakMap 还原。
export type Lang = 'zh' | 'en';
export const loadLang = (): Lang => {
  try { return localStorage.getItem('nightmare-lang') === 'en' ? 'en' : 'zh'; } catch { return 'zh'; }
};
export const saveLang = (l: Lang) => {
  try { localStorage.setItem('nightmare-lang', l); } catch { /* ignore */ }
};

const DICT: Record<string, string> = {
  '梦魇领域': 'NIGHTMARE REALMS', '开始游戏': 'START GAME', '联机合作逃生': 'CO-OP ESCAPE',
  '基础设置': 'Settings', '难度': 'Difficulty', '低': 'Low', '中': 'Mid', '高': 'High', '最高': 'Max',
  '已选择': 'Selected', '点击选择': 'Tap to select', '（房主决定）': '(host decides)',
  '随机一层巡逻': 'Patrols one floor', '分居两层': 'Two floors', '分居三层': 'Three floors', '每层一只': 'One per floor',
  '戴上耳机以获得最佳体验': 'Headphones recommended',
  '昵称': 'Nickname', '你的昵称': 'Your nickname', '创建房间': 'Create Room', '加入房间': 'Join Room',
  '创建中…': 'Creating…', '连接中…': 'Connecting…', '房间号 · 点按复制': 'Room code · tap to copy',
  '等待房主开始…': 'Waiting for host…', '等待房主重开': 'Waiting for host to restart', '等待房主重开…': 'Waiting for host…',
  '准备': 'Ready', '取消准备': 'Unready', '离开房间': 'Leave Room', '复制邀请链接': 'Copy Invite Link',
  '退出到主菜单': 'Exit to Menu', '退出房间回主菜单': 'Leave to Menu', '重新开始': 'Restart',
  '已暂停': 'Paused', '菜单': 'Menu', '一键重开': 'Restart', '再来一局': 'Play Again',
  '用时': 'Time', '地图': 'Map', '点击开启音乐': 'Tap to enable music', '音乐已开启 · 点按静音': 'Music on · tap to mute',
  '点按重试开启音乐': 'Tap to retry music', '女鬼在追你': 'She is chasing you', '女鬼听见你了': 'She heard you',
  '队友': 'Teammate', '房主': 'Host', '探险者': 'Explorer', '你倒地了——等待队友救援': 'You are down — wait for rescue',
  '全员倒地——全队失败': 'Everyone is down — team failed', '队友正在救你…': 'Teammate is reviving you…',
  '等待队友救援': 'Waiting for rescue', '长按复活': 'Hold to revive', '蹲下': 'Crouch', '站起': 'Stand',
  '跳跃': 'Jump', '交互': 'Interact', '线索本': 'Journal', '线索': 'Clues', '收起': 'Close',
  '还没有线索。先去 108 门卫室看看。': 'No clues yet. Check Room 108 first.',
  '视角灵敏度': 'Look Sensitivity', '开场动画': 'Intro Animation', '帧率显示': 'FPS Display',
  '画质': 'Quality', '帧率上限': 'FPS Cap', '输入密码': 'Enter Password', '密码不对，未开启': 'Wrong password',
  '地图显示钥匙': 'Show keys on map', '地图显示女鬼': 'Show ghost on map',
  '地图显示钥匙密码': 'Key-map password', '地图显示女鬼密码': 'Ghost-map password',
  '键盘键位对电脑端生效，手机用摇杆 + 按钮操作。': 'Keybinds apply on desktop; use joystick + buttons on phone.',
  '改动自动保存，刷新页面也不会丢': 'Changes save automatically',
  '请按下新键…': 'Press a new key…', '清': 'Clear', '退': 'Back', '手动': 'Manual',
  '邀请码': 'Invite code', '回码': 'Reply code', '粘贴回码后点这里连接': 'Paste reply code, then tap to connect',
  '已在房间中，地图由房主决定：': 'In a room — host picks the map: ',
  '每层四处藏身处': '4 hiding spots per floor', '听心跳': 'Listen', '越急促，它越近': 'Faster = closer',
  '找': 'Find ', '躲': 'Hide in ',
  '午夜废弃学校': 'Abandoned School', '市立综合医院': 'General Hospital', '古堡': 'Castle', '医院': 'Hospital', '学校': 'School',
  '钥匙': 'keys', '门禁卡': 'access cards', '把': '', '张': '',
  '紫光开': 'UV on', '紫光': 'UV', '铁皮箱密码': 'Iron Box Code', '保险箱密码': 'Safe Code',
  '危化品柜编号': 'Chemical Cabinet Code', '501 锁具密码': '501 Lock Code', '刷卡 · 真相密码': 'Card · Truth Code',
  '读的时候她不会停——听见心跳就赶紧收起躲柜子': 'She will not stop while you read — hide when you hear the heartbeat',
  '输码时她不会停——听见心跳就关掉躲柜子': 'She will not stop while you type — hide when you hear the heartbeat',
  '线索 · 已记进线索本': 'Clue · saved to journal',
  '确定离开房间？房主退出后整局结束，队友都会回到主菜单。': 'Leave room? As host, the game ends for everyone.',
  '确定离开房间？队友会收到通知，游戏继续。': 'Leave room? Teammates will be notified.',
  '确定退出本局？当前进度不会保存。': 'Quit this run? Progress will not be saved.',
  '取消': 'Cancel', '确定': 'Confirm', '关闭': 'Close', '返回': 'Back',
  '语言': 'Language', '中文': '中文', '添加到主屏幕': 'Add to Home Screen',
  '左侧摇杆移动（轻推慢走更安静，推满奔跑）· 滑动转视角 · 点一下衣柜躲藏、躲藏中点屏幕出来 · 右下按钮交互 / 跳跃 / 蹲下（手电常亮）':
    'Left stick to move (gentle = quiet, full = run) · swipe to look · tap a cabinet to hide · buttons: interact / jump / crouch',
  '跑动和跳跃会被女鬼听见；蹲下脚步更轻，躲在柜台/病床后她看不见，站着不动最安全':
    'Running and jumping make noise; crouch to stay quiet, hide behind counters/beds, standing still is safest',
  '联机中打开菜单不会暂停全队，女鬼和队友都在继续行动': 'Menu does not pause co-op — she keeps moving',
  '2–4 人一起找 10': '2–4 players, find 10', '（房主选图）。被抓倒地等队友长按复活，全员倒地才全队失败。':
    ' (host picks map). Hold to revive downed teammates; team fails only when all are down.',
  'U字形五层教学楼共 40 间教室，门牌 101-508 发光，每间都有门可开可关；西端/东端/北中央三组楼梯贯通五层，走廊护栏能翻跳下中庭。钥匙在指定教室里、具体位置每局随机，地图默认不标位置；躲储物柜、讲台下和厕所隔间，手电常亮、无限电量。':
    'A U-shaped five-floor school, 40 rooms (101-508), three staircases. Solve the clue chain floor by floor; hide in lockers and under podiums. Flashlight never dies.',
  '医院很大、科室很多，四角都有安全楼梯，3F 中央天井能翻栏杆跳回 2F。门禁卡每局随机藏在推车、办公桌、床旁柜和更衣柜里，留意微弱反光，地图默认不标位置；手电常亮、无限电量。':
    'A large hospital with corner staircases. Restore power, find the director badge and control chip, then evacuate through the rear yard.',
  '城堡很大：四角塔楼梯加中央大楼梯贯通三层，东西双庭院上空有观景连廊，护栏能翻跳下庭院。钥匙每局随机藏在家具上，其中三把藏在衣柜里（交互开柜搜索、点按柜体躲藏），地图默认不标钥匙位置；纸条记录着这里发生过的事，手电常亮、无限电量。':
    'A vast castle, three floors, twin courtyards. Read the altar stele, identify the four true relics, and burn them one by one to break the seal.',
  '你站在午夜废弃学校的中庭升旗台下，南校门焊死了。整栋楼层层上锁，只能': 'You stand in the school courtyard. The south gate is welded shut. ',
  '一节节找线索解锁': 'Follow the clues, floor by floor',
  '院长工牌与主控芯片': 'Director badge & control chip', '四件真遗物': 'Four true relics',
  '山字型中世纪': 'Medieval ', '市立现代综合': 'Municipal General ', '午夜废弃': 'Abandoned ',
  '仪式献祭驱魔': 'Ritual exorcism', '净化': 'purify', '冷灰石堡': 'cold stone castle',
  '电力恢复急救': 'Restore power & evacuate', '后院救护车铁门': 'rear ambulance gate',
  'U字形五层教学楼': 'U-shaped five-floor school', '11 步找': '11-step ',
  '操场撤离': 'playground escape', '值班记录': 'duty log', '灯': ' light',
  '密码箱': 'code box', '保险箱': 'safe', '最后冲过': 'then rush ', '中央铁门': 'central gate',
  '但': 'but', '只': '', '正在走廊里飘荡': 'drifts the corridors', '时她不会停': ' — she never stops',
  '低 · 1': 'Low · 1', '中 · 2': 'Mid · 2', '高 · 3': 'High · 3',
  '仪式': 'Ritual', '撤离': 'Evacuation', '解谜': 'Puzzle',
  '合闸': 'Power on', '楼梯': 'Stairs', '北': 'N', '小': 'S', '大': 'L',
  '女鬼': 'Ghost', '她': 'she', '门卫室': 'Guard Room', '储物间': 'Storage', '档案室': 'Archive',
  '配电房': 'Power Room', '教务处': 'Office', '校医室': 'Infirmary', '实验室': 'Lab',
  '广播室': 'Broadcast Room', '校长室': 'Principal Office', '操场': 'Playground', '中庭': 'Courtyard',
  '宴会大厅': 'Banquet Hall', '祭坛': 'Altar', '石碑': 'Stele', '遗物': 'relic',
  '导诊台': 'Triage Desk', '疏散指引': 'Evacuation Guide', '急诊大门': 'Emergency Gate',
  '长按': 'Hold', '推开': 'push', '关门': 'close door', '开门': 'open door',
  '锁着': 'locked', '推不开': 'will not budge',
};
const KEYS = Object.keys(DICT).filter((k) => k.length > 1).sort((a, b) => b.length - a.length);
// 每节点记 {原文, 我们写入的译文}。React 更新动态文本(FPS/楼层/计时)后
// t.data 不等于我们写入的值 => 是新原文,更新记录,绝不还原旧值
// (旧版把首次文本存死并在每次 mutation 还原,FPS--/999ms、楼层2F全冻住,Ma真机截图)
const originals = new WeakMap<Text, { orig: string; applied: string }>();

function translateText(s: string): string {
  let out = s;
  for (const k of KEYS) {
    if (out.includes(k)) out = out.split(k).join(DICT[k]);
  }
  return out;
}

let observer: MutationObserver | null = null;
export function applyLang(lang: Lang) {
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  const walk = () => {
    observer?.disconnect(); // 自己写 DOM 不触发自己,防循环
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = tw.nextNode())) {
      const t = n as Text;
      const rec = originals.get(t);
      if (!rec || t.data !== rec.applied) {
        // 首次见到,或 React 已写入新值:当前文本就是原文
        originals.set(t, { orig: t.data, applied: t.data });
      }
      const cur = originals.get(t)!;
      const next = lang === 'en' ? translateText(cur.orig) : cur.orig;
      if (t.data !== next) t.data = next;
      cur.applied = next;
    }
    observer?.observe(document.body, { childList: true, subtree: true, characterData: true });
    document.querySelectorAll<HTMLInputElement>('input[placeholder]').forEach((el) => {
      const orig = el.dataset.zhPlaceholder ?? el.placeholder;
      el.dataset.zhPlaceholder = orig;
      el.placeholder = lang === 'en' ? translateText(orig) : orig;
    });
  };
  walk();
  observer?.disconnect();
  observer = new MutationObserver(() => walk());
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}
