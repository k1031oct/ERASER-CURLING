import type { FiveStageStats, Owner, Vec2 } from './StationeryCatalog';

/**
 * 消しゴムカーリング（ERASER CURLING）文具カスタムカタログ
 * 企画仕様書 Section 4 準拠：消しゴム3種 × 発射ペン3種
 */

export type EraserSpecId = 'mono_new' | 'chibi_round' | 'kneaded_eraser';
export type PenSpecId = 'std_ballpen' | 'tri_color_pen' | 'daiso_worn_pen';

export interface EraserSpec {
  readonly id: EraserSpecId;
  readonly name: string;
  readonly shortName: string;
  readonly desc: string;
  /** 形状種別（rect: 角丸直方体, circle: 丸形） */
  readonly shapeKind: 'rect' | 'circle';
  /** 長さ (cm) / 円形の場合は直径 */
  readonly length: number;
  /** 幅 (cm) / 円形の場合は直径 */
  readonly width: number;
  /** 高さ・厚み (cm) */
  readonly thickness: number;
  /** 質量 (g換算係数) */
  readonly mass: number;
  /** 基本摩擦係数 */
  readonly baseFriction: number;
  /** 反発係数（消しゴム同士・障害物衝突時） */
  readonly restitution: number;
  /** 消しカス生成係数（滑走時の摩耗しやすさ） */
  readonly dustGenerationRate: number;
  /** 高密度消しカスでの角引っかかり＆カール係数 */
  readonly cornerSnagFactor: number;
  /** 気流スイープへの感応度 */
  readonly windSensitivity: number;
  /** 練り消し固有：高粘着ストッパー（着弾・低速時にエネルギーを急速吸収） */
  readonly isStickyStopper: boolean;
  /** ローカル当たり判定ポリゴン（空間パケット積分用） */
  readonly localPolygon: ReadonlyArray<Vec2>;
  /** 5段階ステータス表示用 */
  readonly stats5: FiveStageStats;
  /** 描画カラー定義 */
  readonly visual: {
    readonly bodyColor: string;
    readonly sleeveColor: string;
    readonly stripeColors: ReadonlyArray<string>;
    readonly accentColor: string;
    readonly labelText: string;
  };
}

export interface PenSpec {
  readonly id: PenSpecId;
  readonly name: string;
  readonly shortName: string;
  readonly desc: string;
  /** バネ定数 K_spring（射出速度スケール） */
  readonly springK: number;
  /** 限界ロック閾値 C_lock (0..1)。C >= C_lock でカチッとロックされ不発（0点） */
  readonly lockThreshold: number;
  /** チャージ時の押し込み感度スケール */
  readonly chargeRateScale: number;
  /** 発射時のランダム横スピン角度幅 (deg)。100均ヘタりペンは ±15 deg */
  readonly randomSpinDeg: number;
  /** 5段階ステータス表示用 */
  readonly stats5: FiveStageStats;
  /** 描画カラー定義 */
  readonly visual: {
    readonly barrelColor: string;
    readonly gripColor: string;
    readonly clipColor: string;
    readonly knockColor: string;
    readonly accentStripe: string;
    readonly hasMultiKnocks: boolean;
  };
}

export interface EraserLoadout {
  readonly eraserId: EraserSpecId;
  readonly penId: PenSpecId;
}

function buildRoundedRectPolygon(len: number, wid: number): ReadonlyArray<Vec2> {
  const hx = len * 0.5;
  const hy = wid * 0.5;
  const c = Math.min(hx, hy) * 0.24;
  return [
    { x: -hx + c, y: -hy },
    { x: hx - c, y: -hy },
    { x: hx, y: -hy + c },
    { x: hx, y: hy - c },
    { x: hx - c, y: hy },
    { x: -hx + c, y: hy },
    { x: -hx, y: hy - c },
    { x: -hx, y: -hy + c }
  ];
}

function buildCirclePolygon(radius: number, segments = 12): ReadonlyArray<Vec2> {
  const pts: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (Math.PI * 2 * i) / segments;
    pts.push({ x: Math.cos(a) * radius, y: Math.sin(a) * radius });
  }
  return pts;
}

export const ERASER_CATALOG: Record<EraserSpecId, EraserSpec> = {
  mono_new: {
    id: 'mono_new',
    name: '新品MONO',
    shortName: '新品MONO',
    desc: '標準的な質量と摩擦。直進性が高いが、角が消しカスに引っかかると大きくカーブする。',
    shapeKind: 'rect',
    length: 4.3,
    width: 2.3,
    thickness: 1.1,
    mass: 1.8,
    baseFriction: 0.24,
    restitution: 0.52,
    dustGenerationRate: 1.0,
    cornerSnagFactor: 1.45,
    windSensitivity: 1.0,
    isStickyStopper: false,
    localPolygon: buildRoundedRectPolygon(4.3, 2.3),
    stats5: { weight: 3, glide: 3, flex: 3, spin: 4, gripResist: 3 },
    visual: {
      bodyColor: '#F5F4F0',
      sleeveColor: '#1E242B',
      stripeColors: ['#0088D1', '#1A1E24', '#F4F4F2'],
      accentColor: '#00A2E8',
      labelText: 'MONO'
    }
  },
  chibi_round: {
    id: 'chibi_round',
    name: 'ちび消しゴム（丸形）',
    shortName: 'ちび丸消し',
    desc: '軽量かつ接地面積が小さく低摩擦。角の引っかかりが少なく素直で予測しやすい軌道を描く。',
    shapeKind: 'circle',
    length: 2.5,
    width: 2.5,
    thickness: 1.0,
    mass: 1.05,
    baseFriction: 0.16,
    restitution: 0.62,
    dustGenerationRate: 0.68,
    cornerSnagFactor: 0.45,
    windSensitivity: 1.38,
    isStickyStopper: false,
    localPolygon: buildCirclePolygon(1.25, 12),
    stats5: { weight: 2, glide: 5, flex: 4, spin: 2, gripResist: 4 },
    visual: {
      bodyColor: '#FFF0F5',
      sleeveColor: '#F29CB8',
      stripeColors: ['#F29CB8', '#FFFFFF', '#F7C6D7'],
      accentColor: '#EC4899',
      labelText: 'CHIBI'
    }
  },
  kneaded_eraser: {
    id: 'kneaded_eraser',
    name: '練り消し',
    shortName: '練り消し',
    desc: '高粘着。着弾・減速時に運動エネルギーを瞬時に吸収し、ターゲット上で固定ストッパーとなる。',
    shapeKind: 'rect',
    length: 3.6,
    width: 2.8,
    thickness: 1.25,
    mass: 2.35,
    baseFriction: 0.44,
    restitution: 0.14,
    dustGenerationRate: 0.25,
    cornerSnagFactor: 0.6,
    windSensitivity: 0.55,
    isStickyStopper: true,
    localPolygon: buildRoundedRectPolygon(3.6, 2.8),
    stats5: { weight: 5, glide: 1, flex: 5, spin: 1, gripResist: 5 },
    visual: {
      bodyColor: '#E5DFCE',
      sleeveColor: '#A89F8B',
      stripeColors: ['#B6AC96', '#D4CCB9', '#8E8470'],
      accentColor: '#D97706',
      labelText: 'NERI'
    }
  }
};

export const PEN_CATALOG: Record<PenSpecId, PenSpec> = {
  std_ballpen: {
    id: 'std_ballpen',
    name: '標準ボールペン',
    shortName: '標準ペン',
    desc: 'バランス型。限界ロック閾値 C_lock = 0.92 で扱いやすく、精密ショットに向く。',
    springK: 58.0,
    lockThreshold: 0.92,
    chargeRateScale: 1.0,
    randomSpinDeg: 0,
    stats5: { weight: 3, glide: 3, flex: 3, spin: 3, gripResist: 4 },
    visual: {
      barrelColor: '#2B5B9E',
      gripColor: '#1B2D47',
      clipColor: '#D6DEE8',
      knockColor: '#E2E8F0',
      accentStripe: '#60A5FA',
      hasMultiKnocks: false
    }
  },
  tri_color_pen: {
    id: 'tri_color_pen',
    name: '3色ボールペン',
    shortName: '3色ペン',
    desc: '高反発バネで超遠投・弾き飛ばしが可能だが、C_lock = 0.85 とロック判定が非常にシビア。',
    springK: 76.0,
    lockThreshold: 0.85,
    chargeRateScale: 1.12,
    randomSpinDeg: 0,
    stats5: { weight: 4, glide: 5, flex: 5, spin: 3, gripResist: 2 },
    visual: {
      barrelColor: '#E8ECEF',
      gripColor: '#334155',
      clipColor: '#94A3B8',
      knockColor: '#E05A47',
      accentStripe: '#EF4444',
      hasMultiKnocks: true
    }
  },
  daiso_worn_pen: {
    id: 'daiso_worn_pen',
    name: '100均ヘタりペン',
    shortName: '100均ペン',
    desc: 'バネが不安定で発射時にランダムな横スピン（±15 deg）が付与される曲者。ロック閾値は0.90。',
    springK: 62.0,
    lockThreshold: 0.9,
    chargeRateScale: 0.96,
    randomSpinDeg: 15,
    stats5: { weight: 2, glide: 3, flex: 4, spin: 5, gripResist: 2 },
    visual: {
      barrelColor: '#D97706',
      gripColor: '#78350F',
      clipColor: '#FDE68A',
      knockColor: '#FEF3C7',
      accentStripe: '#F59E0B',
      hasMultiKnocks: false
    }
  }
};

export const ERASER_LIST: ReadonlyArray<EraserSpec> = [
  ERASER_CATALOG.mono_new,
  ERASER_CATALOG.chibi_round,
  ERASER_CATALOG.kneaded_eraser
];

export const PEN_LIST: ReadonlyArray<PenSpec> = [
  PEN_CATALOG.std_ballpen,
  PEN_CATALOG.tri_color_pen,
  PEN_CATALOG.daiso_worn_pen
];

export const DEFAULT_ERASER_LOADOUT: EraserLoadout = {
  eraserId: 'mono_new',
  penId: 'std_ballpen'
};

export const CURLING_OWNER_COLOR: Record<Owner, { readonly primary: string; readonly badgeBg: string; readonly label: string }> = {
  P1: { primary: '#4CC9F0', badgeBg: '#0E4F6E', label: '1P' },
  P2: { primary: '#F97316', badgeBg: '#7C2D12', label: '2P' },
  P3: { primary: '#52B788', badgeBg: '#1B4332', label: '3P' },
  P4: { primary: '#F472B6', badgeBg: '#701A75', label: '4P' }
};
