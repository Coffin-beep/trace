/**
 * Ядро модели данных PCB-редактора «Trace».
 *
 * Все геометрические размеры и координаты хранятся в НАНОМЕТРАХ (1 mm = 1e6 nm)
 * как целые числа. Это исключает ошибки округления при хранении геометрии
 * (по рекомендации из задания: «1 unit = 1 nm»). Конвертация в mm / mil
 * происходит только на границах: ввод, отображение, экспорт.
 */

export type Nm = number;

export type CopperLayer = 'F.Cu' | 'B.Cu';
export type LayerId = 'F.Cu' | 'B.Cu' | 'F.Silkscreen' | 'Edge.Cuts';
export type Side = 'top' | 'bottom';

export interface Pt {
  x: Nm;
  y: Nm;
}

export type PadShape = 'rect' | 'circle' | 'roundrect';
export type PadLayer = CopperLayer | 'through';

export interface Pad {
  /** Имя вывода: "1", "2", ... */
  name: string;
  /** Координаты центра относительно начала координат компонента */
  x: Nm;
  y: Nm;
  /** Ширина/высота площадки */
  w: Nm;
  h: Nm;
  shape: PadShape;
  layer: PadLayer;
  /** Диаметр сверления для THT-площадок */
  drill?: Nm;
}

export interface SilkLine {
  x1: Nm;
  y1: Nm;
  x2: Nm;
  y2: Nm;
  width: Nm;
}

export interface SilkCircle {
  cx: Nm;
  cy: Nm;
  r: Nm;
  width: Nm;
}

export interface FootprintDef {
  id: string;
  name: string;
  category: string;
  /** Префикс позиционного обозначения (R, C, U…) */
  prefix: string;
  value: string;
  description: string;
  pads: Pad[];
  silk: SilkLine[];
  silkCircles: SilkCircle[];
  courtyard: { w: Nm; h: Nm };
}

export type Rotation = 0 | 90 | 180 | 270;

export interface PlacedComponent {
  id: string;
  footprintId: string;
  /** Позиционное обозначение после размещения (R1, C3…) */
  reference: string;
  value: string;
  x: Nm;
  y: Nm;
  rotation: Rotation;
  layer: CopperLayer;
}

export interface Track {
  id: string;
  netId: string | null;
  layer: CopperLayer;
  width: Nm;
  points: Pt[];
}

export interface Via {
  id: string;
  netId: string | null;
  x: Nm;
  y: Nm;
  diameter: Nm;
  drill: Nm;
}

export interface Net {
  id: string;
  name: string;
  /** Ссылки на выводы в формате "componentId/padName" */
  members: string[];
}

/** Исходный снимок проекта — то, что попадает в undo/redo и файл .json */
export interface ProjectSnapshot {
  boardName: string;
  boardWidth: Nm;
  boardHeight: Nm;
  components: PlacedComponent[];
  tracks: Track[];
  vias: Via[];
  nets: Net[];
  refCounters: Record<string, number>;
  netCounter: number;
}

/** Сериализуемый файл проекта */
export interface ProjectFile extends ProjectSnapshot {
  format: 'trace-pcb';
  version: 1;
}

export type SelectionKind = 'component' | 'track' | 'via';
export interface Selection {
  kind: SelectionKind;
  id: string;
}

export type Tool = 'select' | 'route';

export interface RouteSegment {
  layer: CopperLayer;
  points: Pt[];
}

/** Состояние активной трассировки (не входит в историю undo) */
export interface RouteState {
  netId: string;
  netName: string;
  netIsNew: boolean;
  startPadRef: string;
  /** Все сегменты текущей дорожки, включая завершённые до via */
  segments: RouteSegment[];
  /** Позиции via, выставленных по L / * в процессе трассировки */
  viaPoints: Pt[];
  layer: CopperLayer;
  width: Nm;
  /** Текущий (ещё не завершённый) сегмент, его точки + привязанное превью */
  currentPoints: Pt[];
}
