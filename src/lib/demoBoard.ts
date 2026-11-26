import type { PlacedComponent, ProjectSnapshot, Net, Track, Via } from '../types';
import { mm, mil, uid } from './units';
import { padAbsPosition } from './footprintGeom';
import { getFootprint } from './library';

/**
 * Пример платы «USB-C → резистор → светодиод» с намеренно
 * внесёнными проблемами для демонстрации DRC:
 *  1) зазор 4 mil между двумя параллельными дорожками разных цепей (error),
 *  2) цепь GND разорвана на два острова (unrouted net, error),
 *  3) courtyard R1 и C1 пересекаются (warning),
 *  4) «висячий» конец дорожки GND (dangling, warning).
 */

function comp(
  footprintId: string, reference: string, value: string,
  xMm: number, yMm: number, rotation: 0 | 90 | 180 | 270 = 0,
): PlacedComponent {
  return { id: uid('cmp'), footprintId, reference, value, x: mm(xMm), y: mm(yMm), rotation, layer: 'F.Cu' };
}

function padPos(c: PlacedComponent, padName: string) {
  const fp = getFootprint(c.footprintId);
  const pad = fp.pads.find((p) => p.name === padName);
  if (!pad) throw new Error(`pad ${padName} not in ${c.footprintId}`);
  return padAbsPosition(c, pad);
}

export function buildDemoBoard(): ProjectSnapshot {
  const J1 = comp('USB_C', 'J1', 'USB-C', -22, -8);
  const R1 = comp('R0805', 'R1', '330', -8, -12);
  const C1 = comp('C0805', 'C1', '100nF', -8, -10.7); // courtyard пересекается с R1 (dy = 1.3 < 2.2)
  const D1 = comp('LED0805', 'D1', 'LED', 8, -12);
  const D2 = comp('LED_THT5', 'D2', 'LED', 24, -14);
  const U1 = comp('DIP8', 'U1', 'ATtiny85', 12, 8);
  const SW1 = comp('BTN_6x6', 'SW1', 'Button', -22, 12);
  const H1 = comp('MH_M3', 'H1', 'M3', -27, -19.5);
  const H2 = comp('MH_M3', 'H2', 'M3', 27, -20.5);
  const H3 = comp('MH_M3', 'H3', 'M3', -27, 19.5);
  const H4 = comp('MH_M3', 'H4', 'M3', 27, 19.5);

  const components = [J1, R1, C1, D1, D2, U1, SW1, H1, H2, H3, H4];

  const net1 = 'net_demo_1'; // 5V: J1.A4 → R1.1
  const netLed = 'net_demo_led'; // LED: R1.2 → D1.1
  const net2 = 'net_demo_2'; // GND — разорвана на 2 острова
  const net3 = 'net_demo_3'; // SW1.1 → D2.1 (параллельно Net-4 с зазором 4 mil)
  const net4 = 'net_demo_4'; // C1.2 → U1.7

  const via1: Via = { id: uid('via'), netId: net1, x: mm(-16), y: mm(-5), diameter: mm(1.0), drill: mm(0.5) };
  const via2: Via = { id: uid('via'), netId: net1, x: mm(-11.5), y: mm(-12), diameter: mm(1.0), drill: mm(0.5) };
  const viaB1: Via = { id: uid('via'), netId: net2, x: mm(22), y: mm(-6), diameter: mm(1.0), drill: mm(0.5) };
  const viaB2: Via = { id: uid('via'), netId: net2, x: mm(10), y: mm(1.5), diameter: mm(1.0), drill: mm(0.5) };
  const viaC1: Via = { id: uid('via'), netId: net4, x: mm(-4), y: mm(-8), diameter: mm(1.0), drill: mm(0.5) };
  const viaC2: Via = { id: uid('via'), netId: net4, x: mm(6), y: mm(-4.5), diameter: mm(1.0), drill: mm(0.5) };

  const jA4 = padPos(J1, 'A4');
  const r1p1 = padPos(R1, '1');
  const r1p2 = padPos(R1, '2');
  const d1p1 = padPos(D1, '1');
  const sw1p1 = padPos(SW1, '1');
  const d2p1 = padPos(D2, '1');
  const d2p2 = padPos(D2, '2');
  const c1p2 = padPos(C1, '2');
  const u1p4 = padPos(U1, '4');
  const u1p7 = padPos(U1, '7');
  const u1p8 = padPos(U1, '8');

  const tracks: Track[] = [
    // Net-1 часть 1 (верх): J1.A4 → via1
    { id: uid('trk'), netId: net1, layer: 'F.Cu', width: mil(10), points: [jA4, { x: mm(-16), y: mm(-6.45) }, { x: via1.x, y: via1.y }] },
    // Net-1 часть 2 (низ, через via1 → via2): via1 → via2
    { id: uid('trk'), netId: net1, layer: 'B.Cu', width: mil(10), points: [{ x: via1.x, y: via1.y }, { x: mm(-16), y: mm(-12) }, { x: via2.x, y: via2.y }] },
    // Net-1 часть 3 (верх): via2 → R1.1
    { id: uid('trk'), netId: net1, layer: 'F.Cu', width: mil(10), points: [{ x: via2.x, y: via2.y }, r1p1] },
    // Net-1 часть 3 (верх): R1.2 → D1.1
    { id: uid('trk'), netId: netLed, layer: 'F.Cu', width: mil(20), points: [r1p2, { x: mm(3), y: mm(-12) }, d1p1] },

    // Net-2 «GND» остров A: U1.4 → 16.5 mm (висячий конец)
    { id: uid('trk'), netId: net2, layer: 'F.Cu', width: mil(20), points: [u1p4, { x: mm(8.19), y: mm(16.5) }, { x: mm(3), y: mm(16.5) }] },
    // Net-2 «GND» остров B: D2.2 → viaB1 (верх)
    { id: uid('trk'), netId: net2, layer: 'F.Cu', width: mil(20), points: [d2p2, { x: mm(24), y: mm(-6) }, { x: viaB1.x, y: viaB1.y }] },
    // Net-2 «GND» остров B: viaB1 → viaB2 (низ)
    { id: uid('trk'), netId: net2, layer: 'B.Cu', width: mil(20), points: [{ x: viaB1.x, y: viaB1.y }, { x: mm(10), y: mm(-6) }, { x: viaB2.x, y: viaB2.y }] },
    // Net-2 «GND» остров B: viaB2 → U1.8 (верх)
    { id: uid('trk'), netId: net2, layer: 'F.Cu', width: mil(20), points: [{ x: viaB2.x, y: viaB2.y }, u1p8] },

    // Net-3: SW1.1 → D2.1 — длинный пролёт на y = -2.0 mm
    { id: uid('trk'), netId: net3, layer: 'F.Cu', width: mil(10), points: [sw1p1, { x: mm(-24), y: mm(9.75) }, { x: mm(-24), y: mm(-2.0) }, { x: mm(21), y: mm(-2.0) }, { x: mm(21), y: mm(-11) }, d2p1] },
    // Net-4: C1.2 → viaC1 (верх)
    { id: uid('trk'), netId: net4, layer: 'F.Cu', width: mil(10), points: [c1p2, { x: mm(-4), y: mm(-10.7) }, { x: viaC1.x, y: viaC1.y }] },
    // Net-4: viaC1 → viaC2 (низ)
    { id: uid('trk'), netId: net4, layer: 'B.Cu', width: mil(10), points: [{ x: viaC1.x, y: viaC1.y }, { x: mm(6), y: mm(-8) }, { x: viaC2.x, y: viaC2.y }] },
    // Net-4: viaC2 → параллельный Net-3 пролёт на y = -2.3556 mm (зазор 4 mil!) → U1.7
    { id: uid('trk'), netId: net4, layer: 'F.Cu', width: mil(10), points: [{ x: viaC2.x, y: viaC2.y }, { x: mm(6), y: mm(-2.3556) }, { x: mm(21.5), y: mm(-2.3556) }, { x: mm(21.5), y: mm(6.73) }, u1p7] },
  ];

  const nets: Net[] = [
    { id: net1, name: '5V', members: [`${J1.id}/A4`, `${R1.id}/1`] },
    { id: netLed, name: 'LED', members: [`${R1.id}/2`, `${D1.id}/1`] },
    { id: net2, name: 'GND', members: [`${U1.id}/4`, `${D2.id}/2`, `${U1.id}/8`] },
    { id: net3, name: 'NET-3', members: [`${SW1.id}/1`, `${D2.id}/1`] },
    { id: net4, name: 'NET-4', members: [`${C1.id}/2`, `${U1.id}/7`] },
  ];

  return {
    boardName: 'Демо-плата Trace',
    boardWidth: mm(60),
    boardHeight: mm(45),
    components,
    tracks,
    vias: [via1, via2, viaB1, viaB2, viaC1, viaC2],
    nets,
    refCounters: { R: 2, C: 2, D: 3, U: 2, J: 2, SW: 2, H: 5 },
    netCounter: 6,
  };
}

/** Пустой проект по умолчанию */
export function blankProject(): ProjectSnapshot {
  return {
    boardName: 'Моя плата',
    boardWidth: mm(80),
    boardHeight: mm(60),
    components: [],
    tracks: [],
    vias: [],
    nets: [],
    refCounters: {},
    netCounter: 0,
  };
}
