/**
 * Рендерит демо-плату в PNG (docs/images/demo-board.png) БЕЗ браузера.
 * Использует реальные данные: buildDemoBoard() + геометрия из src/lib.
 * Пересборка: npm run render:demo
 */
import { createCanvas } from '@napi-rs/canvas';
import { buildDemoBoard } from '../src/lib/demoBoard';
import { getFootprint } from '../src/lib/library';
import { padAbsPosition, padEffectiveSize, silkLineWorld, silkCircleWorld, courtyardWorld } from '../src/lib/footprintGeom';
import { rotate90 } from '../src/lib/geometry';
import { writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';

const proj = buildDemoBoard();
const MM = 1e6;

const W = 1680, H = 1180;
const canvas = createCanvas(W, H);
const ctx = canvas.getContext('2d');

// фон
ctx.fillStyle = '#0B0F17';
ctx.fillRect(0, 0, W, H);

// вид: доска + поля
const bw = proj.boardWidth / MM, bh = proj.boardHeight / MM;
const margin = 14;
const zoom = Math.min((W - 120) / (bw + margin * 2), (H - 160) / (bh + margin * 2));
const ox = W / 2, oy = H / 2 + 8;
const sx = (nm: number) => ox + (nm / MM) * zoom;
const sy = (nm: number) => oy + (nm / MM) * zoom;
const nmPx = (nm: number) => (nm / MM) * zoom;

// заголовок
ctx.fillStyle = '#E2E8F0';
ctx.font = '700 26px Inter, system-ui, sans-serif';
ctx.textAlign = 'left';
ctx.textBaseline = 'alphabetic';
ctx.fillText('Trace — демо-плата «USB-C → светодиод»', 40, 42);
ctx.fillStyle = '#7C8DA3';
ctx.font = '400 15px Inter, system-ui, sans-serif';
ctx.fillText('Разведена вручную (две цепи, via) • намеренные ошибки для DRC: зазор 4 mil, неразведённая GND, пересечения courtyard', 40, 66);

// субстрат
const x0 = sx(-proj.boardWidth / 2), y0 = sy(-proj.boardHeight / 2);
const x1 = sx(proj.boardWidth / 2), y1 = sy(proj.boardHeight / 2);
ctx.fillStyle = '#111A22';
ctx.fillRect(x0, y0, x1 - x0, y1 - y0);

// сетка
let step = 5 * MM;
while ((step / MM) * zoom < 24) step *= 2;
ctx.fillStyle = 'rgba(148,163,184,0.22)';
for (let gx = -Math.floor(bw / 2 / 5) * 5 * MM; gx < proj.boardWidth / 2; gx += step) {
  for (let gy = -Math.floor(bh / 2 / 5) * 5 * MM; gy < proj.boardHeight / 2; gy += step) {
    ctx.fillRect(sx(gx) - 1, sy(gy) - 1, 2, 2);
  }
}

// Edge.Cuts
ctx.strokeStyle = '#FACC15';
ctx.lineWidth = 2;
ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);

// Courtyard (полупрозрачно)
ctx.save();
ctx.setLineDash([6, 4]);
ctx.strokeStyle = 'rgba(148,163,184,0.4)';
ctx.lineWidth = 1;
for (const c of proj.components) {
  const cy = courtyardWorld(c);
  ctx.strokeRect(sx(cy.cx - cy.w / 2), sy(cy.cy - cy.h / 2), nmPx(cy.w), nmPx(cy.h));
}
ctx.restore();

// Дорожки
const layerColor = (l: string) => (l === 'F.Cu' ? '#EF4444' : '#3B82F6');
for (const t of proj.tracks) {
  ctx.strokeStyle = layerColor(t.layer);
  ctx.lineWidth = Math.max(2, nmPx(t.width));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = t.layer === 'F.Cu' ? 1 : 0.85;
  ctx.beginPath();
  t.points.forEach((p, i) => {
    const px = sx(p.x), py = sy(p.y);
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// Переходные отверстия
for (const v of proj.vias) {
  ctx.fillStyle = '#FB923C';
  ctx.beginPath(); ctx.arc(sx(v.x), sy(v.y), nmPx(v.diameter) / 2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#05070B';
  ctx.beginPath(); ctx.arc(sx(v.x), sy(v.y), nmPx(v.drill) / 2, 0, Math.PI * 2); ctx.fill();
}

// Компоненты: площадки, шелкография, позиционное обозначение
for (const c of proj.components) {
  const fp = getFootprint(c.footprintId);
  const compLayerColor = c.layer === 'F.Cu' ? '#EF4444' : '#3B82F6';
  for (const pad of fp.pads) {
    const pos = padAbsPosition(c, pad);
    const { w, h } = padEffectiveSize(pad, c.rotation);
    ctx.fillStyle = pad.layer === 'through' ? '#FB923C' : compLayerColor;
    if (pad.shape === 'circle') {
      ctx.beginPath(); ctx.arc(sx(pos.x), sy(pos.y), nmPx(w) / 2, 0, Math.PI * 2); ctx.fill();
    } else {
      const px = sx(pos.x), py = sy(pos.y);
      const pw = nmPx(w), ph = nmPx(h);
      const r = Math.min(pw, ph) * (pad.shape === 'roundrect' ? 0.25 : 0);
      ctx.beginPath();
      const rr = (ctx as unknown as { roundRect?: (x: number, y: number, w: number, h: number, r: number) => void }).roundRect;
      if (typeof rr === 'function') { ctx.roundRect(px - pw / 2, py - ph / 2, pw, ph, r); } else { ctx.rect(px - pw / 2, py - ph / 2, pw, ph); }
      ctx.fill();
    }
    if (pad.drill) {
      ctx.fillStyle = '#05070B';
      ctx.beginPath(); ctx.arc(sx(pos.x), sy(pos.y), nmPx(pad.drill) / 2, 0, Math.PI * 2); ctx.fill();
    }
  }
  // шелкография
  ctx.strokeStyle = '#E8EAED';
  for (const sl of fp.silk) {
    const { a, b, width } = silkLineWorld(c, sl);
    ctx.lineWidth = Math.max(1, nmPx(width));
    ctx.beginPath(); ctx.moveTo(sx(a.x), sy(a.y)); ctx.lineTo(sx(b.x), sy(b.y)); ctx.stroke();
  }
  for (const sc of fp.silkCircles) {
    const { c: cc, r, width } = silkCircleWorld(c, sc);
    ctx.lineWidth = Math.max(1, nmPx(width));
    ctx.beginPath(); ctx.arc(sx(cc.x), sy(cc.y), nmPx(r), 0, Math.PI * 2); ctx.stroke();
  }
  // reference designator
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '600 13px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(c.reference, sx(c.x), sy(c.y) - nmPx(courtyardWorld(c).h / 2) - 6);
}

// легенда
const lgY = H - 54;
const items: Array<[string, string]> = [
  ['#EF4444', 'F.Cu (верх)'],
  ['#3B82F6', 'B.Cu (низ)'],
  ['#FB923C', 'Переходные / THT'],
  ['#FACC15', 'Edge.Cuts'],
];
let lx = 40;
ctx.font = '400 13px Inter, system-ui, sans-serif';
for (const [color, label] of items) {
  ctx.fillStyle = color;
  ctx.fillRect(lx, lgY, 26, 10);
  ctx.fillStyle = '#A8B7C9';
  ctx.textAlign = 'left';
  ctx.fillText(label, lx + 34, lgY + 10);
  lx += 34 + ctx.measureText(label).width + 36;
}

const out = 'docs/images/demo-board.png';
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, canvas.toBuffer('image/png'));
console.log('saved', out);
