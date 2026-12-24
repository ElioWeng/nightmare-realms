// 新古堡（山字型 68×48，层高 5.4m）云端 3 遍跑图：顺向/逆向/随机，
// 出生外前庭过吊桥、每间房走入+四向真实移动+截图，五梯与双庭院连廊
// 含在房间矩形内，集 10 钥匙回正门，女鬼遭遇两项。
// 用法：npm run build && vite preview (127.0.0.1:4173) && node scripts/castle-3pass.mjs
import { runThreePass } from './pass-core.mjs';

const fails = await runThreePass({
  map: 'castle',
  floorH: 5.4,
  outDir: process.env.HOME + '/workspace/your_files/castle-3pass/',
  seed: 86420,
  // 领主宴会大厅：玩家 (0,0,-3)，女鬼 (0,0,-9.5) 长桌侧无遮挡直线
  ghostSpot: { player: [2.8, 0, -3], ghost: [2.8, 0, -9.5], yaw: 0 },
  hideWardrobeIdx: 3, // 1F 正门大厅东墙衣柜 (7.38,13.8)
});
process.exit(fails ? 1 : 0);
