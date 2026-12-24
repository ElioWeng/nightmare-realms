// 新医院（68×28 现代医院，层高 4m）云端 3 遍跑图：顺向/逆向/随机，
// 每间房走入+四向真实移动+截图，集 10 卡回急诊大门，女鬼遭遇两项。
// 用法：npm run build && vite preview (127.0.0.1:4173) && node scripts/hospital-3pass.mjs
import { runThreePass } from './pass-core.mjs';

const fails = await runThreePass({
  map: 'hospital',
  floorH: 4,
  outDir: process.env.HOME + '/workspace/your_files/hospital-3pass/',
  seed: 97531,
  // 北走廊直线：玩家 (10,0,-8)，女鬼 (4,0,-8)（大厅中央环形台会挡直追路线，改走廊）
  ghostSpot: { player: [10, 0, -8], ghost: [4, 0, -8], yaw: Math.PI / 2 },
  hideWardrobeIdx: 0, // 1F 北走廊更衣柜 (-19,-7.65)
});
process.exit(fails ? 1 : 0);
