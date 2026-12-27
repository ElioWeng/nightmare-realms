import { useEffect, useRef, useState } from 'react';
import type { MinimapData } from './game/engine';
import { CASTLE_NEW, HOSPITAL, MAPS, SCHOOL, type MapId } from './game/config';
import { PLAYER_COLOR_CSS } from './game/net';

/**
 * 右上角小地图 + 点击放大的全屏地图（Canvas 2D，约 10Hz 低频刷新）。
 * 显示当前层房间轮廓、玩家箭头朝向、两座楼梯、正门、躲藏柜、联机队友彩色点。
 * 钥匙/门禁卡点默认不显示（每局随机藏）；仅设置里输密码开启「地图显示钥匙」后才画。
 * 女鬼默认不显示位置（进约 8m 只让小地图边框泛红脉动警告）；
 * 仅设置里输密码开启「地图显示女鬼」后才画红点（同层实心+方向，异层半透明+楼层标）。
 */

const W = CASTLE_NEW.halfW * 2; // 新古堡 68m；医院 68×28m
const D = CASTLE_NEW.halfD * 2; // 新古堡 48m（含护城河+外前庭）

export interface MapView { k: number; tx: number; ty: number } // 大图缩放/平移（tx/ty 为 CSS px）

interface DrawOpts {
  viewFloor: number;
  full: boolean; // 全屏大图（房名标注）
  mapId: MapId;
  now: number;
  view?: MapView; // 全屏大图缩放平移；小地图不传 = 1 倍居中
  showKeys?: boolean; // 地图显示钥匙（密码开启，默认关）
  showGhosts?: boolean; // 地图显示女鬼（密码开启，默认关）
}

const floorLabel = (mapId: MapId, f: number) => mapId === 'house' ? (['B1', '1F', '2F'][f] ?? `${f}F`) : `${f + 1}F`;
function drawMap(ctx: CanvasRenderingContext2D, w: number, h: number, data: MinimapData, opts: DrawOpts) {
  const { viewFloor, full, mapId, now, showKeys, showGhosts } = opts;
  const hospital = mapId === 'hospital';
  const school = mapId === 'school';
  const zoom = opts.view?.k ?? 1;
  ctx.clearRect(0, 0, w, h);
  const pad = full ? 14 : 5;
  const ms = 1; // 新古堡真实坐标，不再缩放
  const halfW = hospital ? HOSPITAL.halfW : school ? SCHOOL.halfW : mapId === 'house' ? 8.5 : CASTLE_NEW.halfW;
  const halfD = hospital ? HOSPITAL.halfD : school ? SCHOOL.halfD : mapId === 'house' ? 14.5 : CASTLE_NEW.halfD;
  // 学校小地图默认只框教学楼 z[-19,19]（操场占位大片黑已裁掉）；
  // 玩家进操场或看大图时才展开到 z56
  const showPlayground = school && (full || data.player.z > 16);
  const zMin = school ? -19 : mapId === 'house' ? -21.5 : -halfD;
  const MW = halfW * 2, MD = school ? (showPlayground ? 75 : 38) : halfD * 2;
  // 按缩放重绘（文字/线条/标记都重新画，不拉伸位图，放大不糊）
  const scale = Math.min((w - pad * 2) / MW, (h - pad * 2) / MD) * zoom;
  const ox = (w - MW * scale) / 2 + (opts.view?.tx ?? 0);
  const oy = (h - MD * scale) / 2 + (opts.view?.ty ?? 0);
  const X = (x: number) => ox + (x + halfW) * scale;
  const Y = (z: number) => oy + (z - zMin) * scale; // 北（-z）在上

  // 楼板底
  ctx.fillStyle = hospital ? 'rgba(13,24,20,0.88)' : school ? 'rgba(14,17,28,0.88)' : 'rgba(22,16,12,0.88)';
  ctx.fillRect(X(-halfW), Y(zMin), MW * scale, MD * scale);
  if (showPlayground) { // 操场区底色+跑道圈，不再纯黑
    ctx.fillStyle = 'rgba(46,52,58,0.55)';
    ctx.fillRect(X(-22), Y(15), 44 * scale, 41 * scale);
    ctx.strokeStyle = 'rgba(180,120,90,0.5)';
    ctx.lineWidth = Math.max(1, 1.6 * scale);
    ctx.strokeRect(X(-16), Y(22), 32 * scale, 28 * scale);
    if (full) {
      ctx.fillStyle = 'rgba(255,246,226,0.8)';
      ctx.font = '600 11px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('操场', X(0), Y(26));
    }
  }

  // 房间轮廓
  for (const r of data.rooms) {
    if (r.floor !== viewFloor) continue;
    const rx = X(r.x0), ry = Y(r.z0);
    const rw = (r.x1 - r.x0) * scale, rh = (r.z1 - r.z0) * scale;
    const isHall = r.name.includes('大厅') || (rw > 17 * scale && rh > 17 * scale);
    const isCurrent = data.player.floor === viewFloor
      && data.player.x >= r.x0 && data.player.x <= r.x1
      && data.player.z >= r.z0 && data.player.z <= r.z1;
    const special = hospital ? null : (
      r.name === '护城河' ? 'rgba(56,130,170,0.42)'
        : r.name === '吊桥' ? 'rgba(160,110,60,0.55)'
          : r.name === '城堡外前庭' ? 'rgba(90,110,70,0.30)'
            : r.name.includes('庭院') ? 'rgba(70,110,70,0.28)'
              : r.name.includes('连廊') ? 'rgba(190,160,110,0.20)'
                : r.name === '顶层石质露台' ? 'rgba(170,170,180,0.30)'
                  : null);
    ctx.fillStyle = isCurrent
      ? (hospital ? 'rgba(52,211,153,0.20)' : 'rgba(251,191,36,0.20)')
      : special
        ?? (isHall
          ? (hospital ? 'rgba(120,180,150,0.13)' : 'rgba(220,180,120,0.13)')
          : 'rgba(255,255,255,0.07)');
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = isCurrent ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.52)';
    ctx.lineWidth = isCurrent ? (full ? 2.4 : 1.8) : (full ? 1.7 : 1.25);
    ctx.strokeRect(rx, ry, rw, rh);
    if (full) {
      // 房名：按房间宽度自适应字号 + 深色描边，长名不与邻房叠字
      // 长房名缩写显示，避免窄房与邻房叠字
      const label = ({ '病房/隔离间': '隔离间', '日间活动室/食堂': '活动食堂', '停尸间冷藏': '停尸间',
        '储物柜/洗衣房': '洗衣房', '正门大厅/接待': '正门大厅', '西南塔楼房': '西南塔楼',
        '东南塔楼房': '东南塔楼', '标本收藏室': '标本室', '电休克治疗室': '电休克室',
        '现代急诊大厅与中央预检分诊': '急诊大厅', '数字化层流手术室一': '层流手术室一',
        '重症监护室ICU-A': 'ICU-A', '重症监护室ICU-B': 'ICU-B', '数字化中央监控室': '中央监控室',
        '正门大厅/预检分诊': '正门大厅', '住院部中央大厅': '住院部大厅', '2F医技中心大厅': '医技中心大厅',
        '西北安全楼梯': '楼梯', '东北安全楼梯': '楼梯', '西南安全楼梯': '楼梯', '东南安全楼梯': '楼梯',
        '北走廊': '走廊', '南走廊': '走廊', '急诊大厅西侧': '西厅',
        '城堡议事大厅/领主书房': '议事大厅', '领主宴会大厅': '宴会大厅', '城堡正门大厅': '正门大厅',
        '城堡主门厅': '主门厅', '城堡大图书馆': '大图书馆', '圣堂/礼拜堂': '圣堂',
        '西北塔楼梯': '塔梯', '东北塔楼梯': '塔梯', '西南塔楼梯': '塔梯', '东南塔楼梯': '塔梯',
        '中央大楼梯': '中央梯', '西观景连廊': '连廊', '东观景连廊': '连廊',
        '西庭院上空': '西庭院', '东庭院上空': '东庭院', '西侧庭院上空': '西庭院', '东侧庭院上空': '东庭院',
        '顶层石质露台': '露台', '城堡外前庭': '外前庭', '厨房与酒窖': '厨房酒窖' } as Record<string, string>)[r.name] ?? r.name;
      let fs = Math.max(10, Math.min(15 + Math.max(0, zoom - 1) * 5, scale * 0.72));
      ctx.font = `600 ${fs}px sans-serif`;
      const tw = ctx.measureText(label).width;
      if (tw > rw - 4) {
        fs = Math.max(8, fs * (rw - 4) / tw);
        ctx.font = `600 ${fs}px sans-serif`;
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.72)';
      ctx.strokeText(label, rx + rw / 2, ry + rh / 2);
      ctx.fillStyle = isCurrent ? '#ffffff' : 'rgba(255,246,226,0.94)';
      ctx.fillText(label, rx + rw / 2, ry + rh / 2);
    }
  }

  // 楼梯（斜纹 + 标注）：古堡四角塔梯+中央大楼梯 / 医院四角安全楼梯
  for (const s0 of (hospital ? HOSPITAL.stairs : school ? SCHOOL.stairs : CASTLE_NEW.stairs)) {
    const s = { xMin: s0.xMin * ms, xMax: s0.xMax * ms, zMin: s0.zMin * ms, zMax: s0.zMax * ms };
    const sx = X(s.xMin), sy = Y(s.zMin);
    const sw = (s.xMax - s.xMin) * scale, sh = (s.zMax - s.zMin) * scale;
    ctx.fillStyle = 'rgba(140,175,225,0.26)';
    ctx.fillRect(sx, sy, sw, sh);
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, sw, sh);
    ctx.clip();
    ctx.strokeStyle = 'rgba(190,210,240,0.45)';
    ctx.lineWidth = 1;
    for (let i = -sh; i < sw + sh; i += Math.max(4, scale * 0.9)) {
      ctx.beginPath();
      ctx.moveTo(sx + i, sy + sh);
      ctx.lineTo(sx + i + sh, sy);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(200,222,255,0.9)';
    ctx.lineWidth = full ? 1.8 : 1.4;
    ctx.strokeRect(sx, sy, sw, sh);
    ctx.fillStyle = 'rgba(210,228,255,0.9)';
    ctx.font = `bold ${full ? 14 : 10}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(full ? '楼梯' : '梯', sx + sw / 2, sy + sh / 2);
  }

  // 躲藏柜
  for (const wb of data.wardrobes) {
    if (wb.floor !== viewFloor) continue;
    const s = full ? 11 : 6.5;
    ctx.fillStyle = 'rgba(167,155,250,0.98)';
    ctx.fillRect(X(wb.x) - s / 2, Y(wb.z) - s / 2, s, s);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1;
    ctx.strokeRect(X(wb.x) - s / 2, Y(wb.z) - s / 2, s, s);
  }

  // 正门 / 急诊大门（只在 1F）
  if (viewFloor === 0) {
    const dx = X(data.door.x), dy = Y(data.door.z);
    const dw = (full ? 26 : 14), dh = full ? 8 : 5;
    ctx.fillStyle = hospital ? '#34d399' : '#fbbf24';
    ctx.fillRect(dx - dw / 2, dy - dh / 2, dw, dh);
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.strokeRect(dx - dw / 2, dy - dh / 2, dw, dh);
    if (full) {
      const label = hospital ? '急诊大门（出口）' : school ? '操场中央铁门（出口）' : '正门（出口）';
      ctx.font = 'bold 13px sans-serif';
      const lw = ctx.measureText(label).width + 12;
      const lx = Math.max(pad + lw / 2, Math.min(w - pad - lw / 2, dx));
      const ly = dy - dh / 2 - 11;
      ctx.fillStyle = 'rgba(0,0,0,0.78)';
      ctx.beginPath();
      ctx.roundRect(lx - lw / 2, ly - 9, lw, 18, 9);
      ctx.fill();
      ctx.fillStyle = hospital ? '#6ee7b7' : '#fcd34d';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx, ly + 0.5);
    }
  }

  // 本层未收集钥匙/门禁卡（脉动光点）：仅密码开启「地图显示钥匙」时绘制，默认不显示
  const pulse = 0.5 + 0.5 * Math.sin(now / 280);
  for (const k of showKeys ? data.keys : []) {
    if (k.taken || k.floor !== viewFloor) continue;
    const kx = X(k.x), ky = Y(k.z);
    ctx.beginPath();
    ctx.arc(kx, ky, (full ? 11 : 7.5) + pulse * 3.5, 0, Math.PI * 2);
    ctx.fillStyle = hospital ? `rgba(52,211,153,${0.24 + pulse * 0.18})` : `rgba(251,191,36,${0.24 + pulse * 0.18})`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(kx, ky, full ? 6 : 4.2, 0, Math.PI * 2);
    ctx.fillStyle = hospital ? '#6ee7b7' : '#fcd34d';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // 联机队友：彩色圆点+朝向箭头+昵称首字；同层高亮实心，异层半透明空心+楼层标；
  // 躲柜微暗+小锁；倒地闪烁红十字+脉冲圈（无视楼层强提示）；救援中绿色进度环
  for (const m of data.mates) {
    const mx = X(m.x), my = Y(m.z);
    const same = m.floor === viewFloor;
    const color = PLAYER_COLOR_CSS[m.color] ?? '#fff';
    if (m.downed) {
      const blink = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(now / 180));
      // 脉冲扩散圈（两圈错相）
      for (const ph of [0, 0.5]) {
        const rr = ((now / 900 + ph) % 1);
        ctx.beginPath();
        ctx.arc(mx, my, (full ? 10 : 7) + rr * (full ? 16 : 11), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(248,60,60,${((1 - rr) * 0.55 * blink).toFixed(2)})`;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      const s = full ? 7 : 5;
      ctx.strokeStyle = `rgba(255,90,80,${blink.toFixed(2)})`;
      ctx.lineWidth = full ? 3.6 : 2.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(mx - s, my); ctx.lineTo(mx + s, my);
      ctx.moveTo(mx, my - s); ctx.lineTo(mx, my + s);
      ctx.stroke();
      // 救援中：绿色进度环
      if (m.reviveProgress > 0) {
        ctx.beginPath();
        ctx.arc(mx, my, full ? 13 : 9.5, -Math.PI / 2,
          -Math.PI / 2 + m.reviveProgress * Math.PI * 2);
        ctx.strokeStyle = 'rgba(74,222,128,0.95)';
        ctx.lineWidth = full ? 3.4 : 2.8;
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,190,180,0.98)';
      ctx.font = `bold ${full ? 12 : 9}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(same ? `急 · ${m.name.slice(0, 4)}` : `急 · ${floorLabel(mapId, m.floor)}`, mx, my - (full ? 16 : 12));
      continue;
    }
    const alpha = same ? 1 : 0.45;
    ctx.save();
    ctx.globalAlpha = m.hidden ? alpha * 0.55 : alpha;
    // 朝向箭头（小三角，指向队友面朝方向）
    const fx = -Math.sin(m.yaw), fz = -Math.cos(m.yaw);
    const ang = Math.atan2(fz, fx);
    const ar = full ? 13 : 9.5;
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(ar, 0);
    ctx.lineTo(ar * 0.45, ar * 0.34);
    ctx.lineTo(ar * 0.45, -ar * 0.34);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
    // 彩色圆点（同层实心高亮 / 异层空心虚影）
    ctx.beginPath();
    ctx.arc(mx, my, full ? 7.5 : 5.5, 0, Math.PI * 2);
    if (same) {
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    // 昵称首字代号
    ctx.fillStyle = same ? 'rgba(255,255,255,0.98)' : 'rgba(255,255,255,0.85)';
    ctx.font = `bold ${full ? 10 : 8}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((m.name.trim()[0] ?? '?'), mx, my + 0.5);
    ctx.restore();
    if (!same) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = `bold ${full ? 11 : 8}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(floorLabel(mapId, m.floor), mx, my - (full ? 10 : 8));
    } else if (full) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(m.name.slice(0, 6), mx, my - 11);
    }
    if (m.hidden) {
      // 躲柜中：小锁标记
      const lx = mx + (full ? 9 : 7), ly = my - (full ? 9 : 7);
      ctx.strokeStyle = 'rgba(220,215,255,0.95)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(lx, ly - 2, 2.6, Math.PI, 0);
      ctx.stroke();
      ctx.fillStyle = 'rgba(170,160,240,0.95)';
      ctx.fillRect(lx - 3.4, ly - 2, 6.8, 5.4);
    }
  }

  // 女鬼（仅密码开启「地图显示女鬼」时绘制）：同层实心红点+朝向三角+脉动圈，
  // 异层半透明空心+楼层标；多只全显示。追击中红点更亮更快脉动。
  if (showGhosts) {
    for (const gh of data.ghosts) {
      const gx = X(gh.x), gy = Y(gh.z);
      const same = gh.floor === viewFloor;
      const chase = gh.state === 'chase';
      const gp = 0.5 + 0.5 * Math.sin(now / (chase ? 130 : 260));
      ctx.save();
      ctx.globalAlpha = same ? 1 : 0.5;
      // 脉动警告圈
      ctx.beginPath();
      ctx.arc(gx, gy, (full ? 13 : 9.5) + gp * (full ? 5 : 3.5), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(248,60,60,${(same ? 0.35 + gp * 0.4 : 0.25).toFixed(2)})`;
      ctx.lineWidth = full ? 2.4 : 1.8;
      ctx.stroke();
      // 朝向三角
      const gfx = -Math.sin(gh.yaw), gfz = -Math.cos(gh.yaw);
      const gang = Math.atan2(gfz, gfx);
      const gr = full ? 15 : 11;
      ctx.save();
      ctx.translate(gx, gy);
      ctx.rotate(gang);
      ctx.beginPath();
      ctx.moveTo(gr, 0);
      ctx.lineTo(gr * 0.45, gr * 0.36);
      ctx.lineTo(gr * 0.45, -gr * 0.36);
      ctx.closePath();
      ctx.fillStyle = chase ? '#ff3b30' : 'rgba(248,80,80,0.9)';
      ctx.fill();
      ctx.restore();
      // 红点（同层实心 / 异层空心）
      ctx.beginPath();
      ctx.arc(gx, gy, full ? 7.5 : 5.5, 0, Math.PI * 2);
      if (same) {
        ctx.fillStyle = chase ? '#ff2015' : '#e8322a';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        // 鬼字代号
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${full ? 9 : 7}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('鬼', gx, gy + 0.5);
      } else {
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
      if (!same) {
        ctx.fillStyle = 'rgba(255,170,160,0.95)';
        ctx.font = `bold ${full ? 11 : 8}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(floorLabel(mapId, gh.floor), gx, gy - (full ? 12 : 9));
      } else if (full) {
        ctx.fillStyle = 'rgba(255,170,160,0.95)';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(chase ? '女鬼·追击' : '女鬼', gx, gy - 13);
      }
    }
  }

  // 玩家箭头（带朝向；查看层不是玩家层时只标楼层）
  const px = X(data.player.x), py = Y(data.player.z);
  if (data.player.floor === viewFloor) {
    const fx = -Math.sin(data.player.yaw), fz = -Math.cos(data.player.yaw);
    const ang = Math.atan2(fz, fx);
    const r = full ? 11 : 8;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(-r * 0.72, r * 0.62);
    ctx.lineTo(-r * 0.38, 0);
    ctx.lineTo(-r * 0.72, -r * 0.62);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(px, py, full ? 16 : 11, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(74,222,128,0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
  } else if (full) {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`你在 ${floorLabel(mapId, data.player.floor)}`, px, py);
  }

  // 外墙边框
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = full ? 2.6 : 1.8;
  ctx.strokeRect(X(-halfW), Y(-halfD), MW * scale, MD * scale);

  // 楼层标 + 北向
  ctx.font = `bold ${full ? 16 : 12}px sans-serif`;
  ctx.textBaseline = 'top';
  for (const [txt, tx, align] of [[floorLabel(mapId, viewFloor), pad + 2, 'left'], ['北↑', w - pad - 2, 'right']] as const) {
    const tw = ctx.measureText(txt).width;
    const bx = align === 'left' ? tx - 3 : tx - tw - 3;
    ctx.fillStyle = 'rgba(0,0,0,0.66)';
    ctx.beginPath();
    ctx.roundRect(bx, pad - 1, tw + 6, full ? 21 : 17, 5);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = align;
    ctx.fillText(txt, tx, pad + 1);
  }
}

function useMapCanvas(
  canvasRef: React.RefObject<HTMLCanvasElement>,
  getData: () => MinimapData | null,
  viewFloor: number | null, // null = 跟随玩家楼层
  full: boolean,
  view?: MapView,
  showKeys = false,
  showGhosts = false,
) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const data = getData();
      if (!data) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 10) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.round(rect.width * dpr);
      const ch = Math.round(rect.height * dpr);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawMap(ctx, rect.width, rect.height, data, {
        viewFloor: viewFloor ?? data.player.floor,
        full,
        mapId: data.mapId,
        now: performance.now(),
        view,
        showKeys,
        showGhosts,
      });
      // 女鬼进约 8m：边框泛红脉动（不显示位置）
      if (data.ghostDist < 8) {
        const a = 0.35 + 0.4 * (0.5 + 0.5 * Math.sin(performance.now() / 160));
        canvas.style.boxShadow = `0 0 0 2px rgba(248,60,60,${a.toFixed(2)}), 0 0 18px rgba(220,30,30,${(a * 0.8).toFixed(2)})`;
      } else {
        canvas.style.boxShadow = '';
      }
    };
    draw(); // 缩放/平移变化时立即重绘，不等 10Hz 定时器
    const timer = window.setInterval(draw, 100); // 约 10Hz，不影响帧率
    return () => window.clearInterval(timer);
  }, [canvasRef, getData, viewFloor, full, view, showKeys, showGhosts]);
}

/**
 * 小地图三档尺寸：小 / 中（默认，比旧版小一号不挡画面）/ 大（展开档 = 旧版尺寸）。
 * 用新键 v2 存档，旧值不读，刷新默认中档。
 */
const MINI_SIZE_KEY = 'nightmare-minimap-size-v2';
const MINI_SIZES = [
  { label: '小', castle: 'clamp(98px, 25vw, 142px)', hospital: 'clamp(114px, 32vw, 170px)' },
  { label: '中', castle: 'clamp(114px, 29vw, 166px)', hospital: 'clamp(132px, 37vw, 198px)' },
  { label: '大', castle: 'clamp(132px, 34vw, 196px)', hospital: 'clamp(150px, 42vw, 230px)' },
] as const;

function loadMiniSize(): number {
  try {
    const v = parseInt(localStorage.getItem(MINI_SIZE_KEY) ?? '', 10);
    return v === 0 || v === 1 || v === 2 ? v : 1; // 无存档/旧值 → 默认中档
  } catch { return 1; }
}

/** 右上角小地图（点地图开全屏大图；下方 −/+ 展开缩小三档） */
export function Minimap({ getData, onOpen, showKeys = false, showGhosts = false }: {
  getData: () => MinimapData | null;
  onOpen: () => void;
  showKeys?: boolean;
  showGhosts?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<number>(loadMiniSize);
  useMapCanvas(canvasRef, getData, null, false, undefined, showKeys, showGhosts);
  const mapId = getData()?.mapId ?? 'castle';
  const hospital = mapId === 'hospital';
  const changeSize = (next: number) => {
    const v = Math.max(0, Math.min(2, next));
    setSize(v);
    try { localStorage.setItem(MINI_SIZE_KEY, String(v)); } catch { /* ignore */ }
  };
  const btnCls = 'glass-soft pointer-events-auto flex h-9 w-11 items-center justify-center rounded-full text-lg font-bold leading-none text-white/92 active:scale-95 disabled:opacity-30';
  return (
    <div className="pointer-events-none flex flex-col items-end gap-1.5">
      <button
        aria-label="小地图，点开看全图"
        data-minimap="1"
        data-minimap-size={size}
        onClick={(e) => { e.currentTarget.blur(); onOpen(); }}
        className="glass-soft pointer-events-auto block touch-none overflow-hidden rounded-2xl p-0 active:scale-[0.98]"
        style={hospital
          ? { width: MINI_SIZES[size].hospital, aspectRatio: '68 / 28' }
          : mapId === 'school'
            ? { width: MINI_SIZES[size].hospital, aspectRatio: '60 / 38' }
            : { width: MINI_SIZES[size].castle, aspectRatio: '68 / 48' }}
      >
        <canvas ref={canvasRef} className="block h-full w-full rounded-2xl" />
      </button>
      <div className="flex items-center gap-1.5" aria-label="小地图展开缩小">
        <button
          aria-label="小地图缩小"
          data-minimap-shrink="1"
          disabled={size === 0}
          onClick={(e) => { e.currentTarget.blur(); changeSize(size - 1); }}
          className={btnCls}
        >
          −
        </button>
        <span className="glass-soft pointer-events-none flex h-9 min-w-9 items-center justify-center rounded-full px-1 text-[13px] font-bold text-white/85">
          {MINI_SIZES[size].label}
        </span>
        <button
          aria-label="小地图展开"
          data-minimap-expand="1"
          disabled={size === 2}
          onClick={(e) => { e.currentTarget.blur(); changeSize(size + 1); }}
          className={btnCls}
        >
          +
        </button>
      </div>
    </div>
  );
}

const MAP_K_MIN = 0.6;
const MAP_K_MAX = 4;
const clampK = (k: number) => Math.max(MAP_K_MIN, Math.min(MAP_K_MAX, k));

/** 全屏大图：三层切换 + 房名 + 图例 + 捏合/拖动/滚轮缩放平移 */
export function FullMap({ getData, mapId, itemName, hideName, inMp, onClose, showKeys = false, showGhosts = false }: {
  getData: () => MinimapData | null;
  mapId: MapId;
  itemName: string;
  hideName: string;
  inMp: boolean;
  onClose: () => void;
  showKeys?: boolean;
  showGhosts?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [viewFloor, setViewFloor] = useState<number | null>(null); // null=玩家当前层
  const [view, setView] = useState<MapView>({ k: 1, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  // 同步提交：捏合时两个 pointermove 背靠背触发，第二个必须读到第一个的新缩放，
  // 不能等 React 重渲染才更新 ref，否则缩放增量被吞
  const commitView = (v: MapView) => { viewRef.current = v; setView(v); };
  useMapCanvas(canvasRef, getData, viewFloor, true, view, showKeys, showGhosts);
  const hospital = mapId === 'hospital';
  const playerFloor = getData()?.player.floor ?? 0;
  const shown = viewFloor ?? playerFloor;

  // 平移钳制：地图不拖出画面消失（至少留一半在框内）
  const clampPan = (v: MapView, rect: DOMRect): MapView => {
    const mx = (rect.width * v.k) / 2;
    const my = (rect.height * v.k) / 2;
    return {
      k: v.k,
      tx: Math.max(-mx, Math.min(mx, v.tx)),
      ty: Math.max(-my, Math.min(my, v.ty)),
    };
  };
  // 以 (cx,cy)（相对地图框左上角的 CSS px）为锚点缩放到 nk，锚点下的地图点不动
  const zoomAt = (nk: number, cx: number, cy: number, rect: DOMRect) => {
    const v = viewRef.current;
    const k = clampK(nk);
    const ratio = k / v.k;
    const px = cx - rect.width / 2;
    const py = cy - rect.height / 2;
    commitView(clampPan({
      k,
      tx: px - (px - v.tx) * ratio,
      ty: py - (py - v.ty) * ratio,
    }, rect));
  };
  const zoomStep = (factor: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    zoomAt(viewRef.current.k * factor, rect.width / 2, rect.height / 2, rect);
  };

  // 桌面滚轮缩放（原生监听 passive:false 才能 preventDefault，不滚页面）
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAt(viewRef.current.k * Math.exp(-e.deltaY * 0.0016),
        e.clientX - rect.left, e.clientY - rect.top, rect);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 指针手势：单指拖动平移、双指捏合缩放；轻点（几乎没动）才关闭，拖/捏不误关
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef({ moved: 0, pinched: false, startT: 0 });
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 1) {
      gestureRef.current = { moved: 0, pinched: false, startT: performance.now() };
    } else {
      gestureRef.current.pinched = true;
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pts = pointersRef.current;
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (pts.size === 1) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      gestureRef.current.moved += Math.hypot(dx, dy);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gestureRef.current.moved > 6) {
        const v = viewRef.current;
        commitView(clampPan({ k: v.k, tx: v.tx + dx, ty: v.ty + dy }, rect));
      }
    } else if (pts.size === 2) {
      const [a, b] = [...pts.entries()];
      const other = a[0] === e.pointerId ? b[1] : a[1];
      const oldDist = Math.hypot(prev.x - other.x, prev.y - other.y);
      const oldMid = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const newDist = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      const newMid = { x: (e.clientX + other.x) / 2, y: (e.clientY + other.y) / 2 };
      gestureRef.current.moved += Math.hypot(e.clientX - prev.x, e.clientY - prev.y);
      if (oldDist > 0) {
        // 先按双指中点平移，再以新中点为锚缩放
        const v = viewRef.current;
        const panned = clampPan({
          k: v.k,
          tx: v.tx + (newMid.x - oldMid.x),
          ty: v.ty + (newMid.y - oldMid.y),
        }, rect);
        viewRef.current = panned;
        zoomAt(panned.k * (newDist / oldDist),
          newMid.x - rect.left, newMid.y - rect.top, rect);
      }
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasSingle = pointersRef.current.size === 1;
    pointersRef.current.delete(e.pointerId);
    const g = gestureRef.current;
    // 轻点地图关闭（原行为）：单指、几乎没动、没捏合、短按
    if (wasSingle && !g.pinched && g.moved <= 6 && performance.now() - g.startT < 500) {
      onClose();
    }
  };
  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
  };
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/72 p-3" data-fullmap="1">
      <div className="glass fade-up w-full max-w-[1040px] rounded-[26px] p-3 sm:p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold tracking-[0.3em] text-red-50">地图</h2>
          <div className="flex gap-1.5" role="tablist" aria-label="楼层切换">
            {Array.from({ length: MAPS[mapId].floors }, (_, f) => f).map((f) => (
              <button
                key={f}
                role="tab"
                aria-selected={shown === f}
                onClick={(e) => { e.currentTarget.blur(); setViewFloor(f); }}
                className={`rounded-full px-4 py-1.5 text-sm font-bold tracking-widest active:scale-95 ${
                  shown === f
                    ? 'bg-white/25 text-white ring-1 ring-white/60'
                    : 'bg-white/5 text-white/55 ring-1 ring-white/15'
                }`}
              >
                {floorLabel(mapId, f)}{f === playerFloor ? ' ·你' : ''}
              </button>
            ))}
          </div>
          <button
            aria-label="关闭地图"
            onClick={(e) => { e.currentTarget.blur(); onClose(); }}
            className="glass-soft flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/90 active:scale-95"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M5 5l14 14M19 5L5 19" />
            </svg>
          </button>
        </div>
        <div
          ref={stageRef}
          role="application"
          aria-label="地图，可双指捏合缩放、拖动平移，轻点关闭"
          data-fullmap-stage="1"
          data-zoom={view.k.toFixed(3)}
          data-pan-x={Math.round(view.tx)}
          data-pan-y={Math.round(view.ty)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          className="relative mx-auto mt-3 block touch-none select-none overflow-hidden rounded-2xl"
          style={hospital
          ? { aspectRatio: '68 / 28', width: 'min(100%, calc((100dvh - 152px) * 68 / 28))' }
          : mapId === 'school'
            ? { aspectRatio: '60 / 38', width: 'min(100%, calc((100dvh - 152px) * 60 / 38))' }
            : { aspectRatio: '68 / 48', width: 'min(100%, calc((100dvh - 152px) * 68 / 48))' }}
        >
          <canvas ref={canvasRef} className="block h-full w-full rounded-2xl bg-black/40" />
          <div
            className="absolute bottom-2 right-2 flex items-center gap-1.5"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              aria-label="地图缩小"
              data-map-zoom-out="1"
              disabled={view.k <= MAP_K_MIN + 0.001}
              onClick={(e) => { e.currentTarget.blur(); zoomStep(1 / 1.4); }}
              className="glass-soft flex h-10 w-11 items-center justify-center rounded-full text-xl font-bold leading-none text-white/92 active:scale-95 disabled:opacity-30"
            >
              −
            </button>
            <span className="glass-soft flex h-10 min-w-12 items-center justify-center rounded-full px-1 text-[13px] font-bold text-white/85">
              {Math.round(view.k * 100)}%
            </span>
            <button
              aria-label="地图放大"
              data-map-zoom-in="1"
              disabled={view.k >= MAP_K_MAX - 0.001}
              onClick={(e) => { e.currentTarget.blur(); zoomStep(1.4); }}
              className="glass-soft flex h-10 w-11 items-center justify-center rounded-full text-xl font-bold leading-none text-white/92 active:scale-95 disabled:opacity-30"
            >
              +
            </button>
            <button
              aria-label="地图复位"
              data-map-zoom-reset="1"
              onClick={(e) => { e.currentTarget.blur(); commitView({ k: 1, tx: 0, ty: 0 }); }}
              className="glass-soft flex h-10 items-center justify-center rounded-full px-3 text-[13px] font-bold text-white/92 active:scale-95"
            >
              复位
            </button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[13px] font-medium text-white/88">
          <span className="flex items-center gap-1.5"><span className="inline-block h-0 w-0 border-y-[5px] border-l-[9px] border-y-transparent border-l-white" />你（箭头朝向）</span>
          {showKeys && <span className="flex items-center gap-1.5"><span className={`inline-block h-2.5 w-2.5 rounded-full ${hospital ? 'bg-emerald-300' : 'bg-amber-300'}`} />未收集{itemName}</span>}
          {showGhosts && <span className="flex items-center gap-1.5 text-red-300"><span className="inline-block h-2.5 w-2.5 rounded-full bg-red-500 ring-1 ring-white/80" />女鬼（异层半透明+楼层标）</span>}
          <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 bg-violet-300/90" />{hideName}</span>
          <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-4 bg-sky-200/50 ring-1 ring-sky-200/70" />楼梯</span>
          <span className="flex items-center gap-1.5"><span className={`inline-block h-1.5 w-5 ${hospital ? 'bg-emerald-400' : 'bg-amber-400'}`} />出口（1F）</span>
          {inMp && <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-400 ring-1 ring-white/80" />队友</span>}
          {inMp && <span className="flex items-center gap-1.5 text-red-300"><span className="font-sans font-black">✚</span>倒地队友（救援）</span>}
        </div>
        <p className="mt-2 text-center text-xs text-white/45">
          {inMp
            ? '联机中看地图不会暂停全队，女鬼和队友都在继续行动；双指捏合缩放、拖动平移，轻点地图或关闭按钮返回'
            : '看地图时游戏已暂停；双指捏合缩放、拖动平移，轻点地图或关闭按钮返回'}
        </p>
      </div>
    </div>
  );
}
