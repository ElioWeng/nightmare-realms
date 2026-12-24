// 键位配置：用 KeyboardEvent.code 存储（物理键位，兼容不同键盘布局），localStorage 持久化。

export type KeyAction =
  | 'forward' | 'back' | 'left' | 'right'
  | 'jump' | 'interact' | 'sprint' | 'sneak' | 'crouch'; // 手电常亮无开关；躲藏改点按衣柜，无躲藏键

export type Keybinds = Record<KeyAction, string>;

export const KEY_ACTIONS: { action: KeyAction; label: string }[] = [
  { action: 'forward', label: '前进' },
  { action: 'back', label: '后退' },
  { action: 'left', label: '左移' },
  { action: 'right', label: '右移' },
  { action: 'jump', label: '跳跃' },
  { action: 'interact', label: '交互 / 拾取' },
  { action: 'sprint', label: '奔跑（脚步声大）' },
  { action: 'sneak', label: '静步慢走（无声）' },
  { action: 'crouch', label: '蹲下 / 站起（切换）' },
];

export const DEFAULT_KEYBINDS: Keybinds = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  interact: 'KeyE',
  sprint: 'ShiftLeft',
  sneak: 'ControlLeft',
  crouch: 'KeyZ',
};

const STORAGE_KEY = 'castle-escape-keybinds-v1';

/** 左右修饰键归一：按左/右 Shift 都算 Shift，绑定与判定一致。 */
export function normalizeCode(code: string): string {
  switch (code) {
    case 'ShiftRight': return 'ShiftLeft';
    case 'ControlRight': return 'ControlLeft';
    case 'AltRight': return 'AltLeft';
    case 'MetaRight': return 'MetaLeft';
    default: return code;
  }
}

export function loadKeybinds(): Keybinds {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KEYBINDS };
    const parsed = JSON.parse(raw) as Partial<Record<KeyAction, unknown>>;
    const result = { ...DEFAULT_KEYBINDS };
    const used = new Set<string>();
    // 逐项校验：非字符串/空/与已占键冲突的回退默认，避免坏数据导致双绑或无键可用
    for (const { action } of KEY_ACTIONS) {
      const v = parsed[action];
      if (typeof v === 'string' && v.length > 0 && v !== 'Escape') {
        const code = normalizeCode(v);
        if (!used.has(code)) {
          result[action] = code;
          used.add(code);
          continue;
        }
      }
      // 回退默认；若默认已被占用（用户把别的动作改到了这个默认键），保留占用者，
      // 本动作暂用默认会形成双绑——此时改用一个未占用的兜底键
      if (used.has(result[action])) {
        const fallback = ['KeyQ', 'KeyR', 'KeyT', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'KeyZ', 'KeyX', 'KeyV', 'KeyB', 'KeyN', 'KeyM']
          .find((c) => !used.has(c));
        if (fallback) result[action] = fallback;
      }
      used.add(result[action]);
    }
    return result;
  } catch {
    return { ...DEFAULT_KEYBINDS };
  }
}

export function saveKeybinds(binds: Keybinds): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(binds));
  } catch {
    // 隐私模式等写不进去时静默：本次会话内仍生效
  }
}

/** e.code → 友好显示名 */
export function keyLabel(code: string): string {
  const c = normalizeCode(code);
  if (c.startsWith('Key')) return c.slice(3);
  if (c.startsWith('Digit')) return c.slice(5);
  if (c.startsWith('Numpad')) return `小键盘${c.slice(6)}`;
  const map: Record<string, string> = {
    Space: 'Space',
    ShiftLeft: 'Shift',
    ControlLeft: 'Ctrl',
    AltLeft: 'Alt',
    MetaLeft: 'Meta',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Enter: 'Enter',
    Tab: 'Tab',
    Backspace: '⌫',
    CapsLock: 'Caps',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backslash: '\\',
    BracketLeft: '[',
    BracketRight: ']',
    Minus: '-',
    Equal: '=',
    Backquote: '`',
  };
  return map[c] ?? c;
}
