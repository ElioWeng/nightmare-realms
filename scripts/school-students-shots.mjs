// 教室坐满学生审计+竖屏截图：逐间座位占用率/实例数/点门回归
// 先 npm run build，再 node scripts/school-students-shots.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = 4237;
const OUT = process.env.HOME + '/workspace/your_files/school-students/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// [name, x, y, z, yaw, pitch] 201 教室 x[-30,-16] z[-19,-11.5] 门 (-20.5,-11.5)
const SHOTS = [
  ['doorway-201', -20.5, 4, -10.9, 0.06, -0.1],
  ['inside-201', -28.6, 4, -12.4, -0.62, -0.14],
  ['corridor-door-201', -20.5, 4, -10.1, 0, -0.04],
  ['inside-505', -29.2, 16, 0.8, -0.85, -0.12],
];
let failed = false;
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 200)));
  await page.addInitScript((v) => { window.__auditOnly = v; }, !!process.env.AUDIT_ONLY);
  await page.goto(`http://127.0.0.1:${PORT}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.setQualityMode?.(window.__auditOnly ? 'low' : 'max');
    g.setDifficulty('low'); g.start(0, 4242);
  });
  await page.waitForTimeout(5000);
  const audit = await page.evaluate(async () => {
    const sleep2 = (ms) => new Promise((r) => setTimeout(r, ms));
    const g = window.__game;
    const stats = g.castle.studentStats;
    let instMeshes = 0, instTotal = 0, tris = 0;
    g.castle.group.traverse((o) => {
      if (o.name.startsWith('school-students')) {
        o.traverse((c) => {
          if (c.isInstancedMesh) {
            instMeshes++; instTotal += c.count;
            const idx = c.geometry.index;
            tris += ((idx ? idx.count : c.geometry.attributes.position.count) / 3) * c.count;
          }
        });
      }
    });
    // 点门回归：101 锁门点不开；普通门点开/点关
    const lockedId = g.castle.puzzle.doorIdByCode['101'];
    const lockedDoor = g.castle.roomDoors[lockedId];
    g.player.set(lockedDoor.x + lockedDoor.nx * 1.6, 0, lockedDoor.z + lockedDoor.nz * 1.6);
    g.yaw = Math.atan2(lockedDoor.nx, lockedDoor.nz); g.pitch = 0; g.grounded = true;
    await sleep2(300);
    const lockedTapped = g.tapDoor(0, 0);
    const lockedOpen = g.roomDoorState.get(lockedId)?.open ?? false;
    const d2 = g.castle.roomDoors.find((d) => !g.doorLocked(d.id) && d.floor === 1 && !(g.roomDoorState.get(d.id)?.open));
    g.player.set(d2.x + d2.nx * 1.6, 4, d2.z + d2.nz * 1.6);
    g.yaw = Math.atan2(d2.nx, d2.nz);
    await sleep2(300);
    const before = g.roomDoorState.get(d2.id)?.open ?? false;
    g.tapDoor(0, 0);
    const after1 = g.roomDoorState.get(d2.id)?.open ?? false;
    g.tapDoor(0, 0);
    const after2 = g.roomDoorState.get(d2.id)?.open ?? false;
    // 真走教室过道：201 门内沿列间过道向北走到讲台前（真实 movePlayer 物理）
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    g.player.set(-20.4, 4, -11.0); g.yaw = 0; g.pitch = 0; g.grounded = true; g.vy = 0;
    g.keysDown.add('ArrowUp');
    let minZ = 0;
    for (let i = 0; i < 360; i++) { g.movePlayer(1 / 60); minZ = Math.min(minZ, g.player.z); }
    g.keysDown.delete('ArrowUp');
    const walk = { endX: +g.player.x.toFixed(2), endZ: +g.player.z.toFixed(2), minZ: +minZ.toFixed(2) };
    return {
      stats, instMeshes, instTotal, tris: Math.round(tris),
      colliders: g.castle.colliders.length,
      lockedDoorTap: { tapped: lockedTapped, open: lockedOpen, locked: g.doorLocked(lockedId) },
      normalDoorTap: { before, after1, after2 },
      classroomWalk: walk,
    };
  });
  console.log('AUDIT', JSON.stringify(audit, null, 1));
  writeFileSync(OUT + 'audit.json', JSON.stringify(audit, null, 1));
  const rooms = audit.stats?.rooms ?? [];
  if (rooms.length !== 9) { console.log('FAIL 教室数 != 9'); failed = true; }
  for (const r of rooms) {
    if (r.seats === 0 || r.students !== r.seats) {
      console.log('FAIL 空座', r); failed = true;
    }
  }
  if (audit.stats.totalStudents !== audit.stats.totalSeats) failed = true;
  // 躯干实例数应等于学生总数（instTotal 含全部部件，只查 > 总数）
  if (audit.instTotal < audit.stats.totalStudents * 8) { console.log('FAIL 实例部件过少'); failed = true; }
  if (audit.lockedDoorTap.open) { console.log('FAIL 锁门被点开'); failed = true; }
  const nd = audit.normalDoorTap;
  if (!(nd.after1 !== nd.before && nd.after2 === nd.before)) { console.log('FAIL 普通门点开/关'); failed = true; }
  if (audit.classroomWalk.minZ > -16.5) { console.log('FAIL 教室过道走不通', audit.classroomWalk); failed = true; }
  for (const [name, x, y, z, yaw, pitch] of (process.env.AUDIT_ONLY ? [] : SHOTS)) {
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.vy = 0;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(2200);
    const dataUrl = await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      g.camY = g.player.y + 1.62;
      g.camera.position.set(g.player.x, g.camY, g.player.z);
      g.camera.rotation.order = 'YXZ';
      g.camera.rotation.y = g.yaw; g.camera.rotation.x = g.pitch; g.camera.rotation.z = 0;
      g.prevCamYaw = g.yaw; g.prevCamPitch = g.pitch;
      const right = { x: Math.cos(g.yaw), z: -Math.sin(g.yaw) };
      const fwd = { x: -Math.sin(g.yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(g.yaw) * Math.cos(pitch) };
      g.flashlight.position.set(g.camera.position.x + right.x * 0.22, g.camera.position.y - 0.18, g.camera.position.z + right.z * 0.22);
      g.flashTarget.position.set(g.camera.position.x + fwd.x * 11, g.camera.position.y + fwd.y * 11 - 0.35, g.camera.position.z + fwd.z * 11);
      g.flashTarget.updateMatrixWorld();
      if (g.volCone) g.volCone.visible = false;
      g.updateCulling();
      g.renderFrame(performance.now() / 1000);
      return g.renderer.domElement.toDataURL('image/png');
    }, [x, y, z, yaw, pitch]);
    writeFileSync(`${OUT}${name}.png`, Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log('SHOT', name);
  }
  await browser.close();
} finally { server.kill(); }
console.log(failed ? 'RESULT FAIL' : 'RESULT PASS');
process.exit(failed ? 1 : 0);
