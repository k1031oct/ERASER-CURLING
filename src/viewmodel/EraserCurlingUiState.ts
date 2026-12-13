import type { SpatialPacketGrid } from '../core/SpatialPacketGrid';
import type { EraserLoadout, EraserSpec, EraserSpecId, PenSpec, PenSpecId } from '../data/EraserCatalog';
import type { StageConfig } from '../data/StageData';
import type { Owner, Vec2, Vec3 } from '../data/StationeryCatalog';

/**
 * 消しゴムカーリング（ERASER CURLING）単一イミュータブル UI 状態ツリー
 * DATA_FLOW.md 準拠
 */

export type CurlingRoute = 'HOME' | 'PLAYING';

export type CurlingGameMode = 'TARGET_SOLO' | 'BATTLE_NPC' | 'BATTLE_2P';

export type CurlingTurnPhase =
  | 'AIM'
  | 'CHARGING'
  | 'MISFIRE_LOCK'
  | 'SIMULATING'
  | 'NPC_THINKING'
  | 'NPC_CHARGING'
  | 'RESULT';

export interface EraserRenderItem {
  readonly id: string;
  readonly owner: Owner;
  readonly spec: EraserSpec;
  readonly shotIndex: number;
  readonly position: Vec3;
  readonly yaw: number;
  readonly speed: number;
  readonly isFallen: boolean;
  readonly isActiveShooter: boolean;
  readonly isStickyLocked: boolean;
  readonly bearingRatio: number;
  readonly snagRatio: number;
  readonly inHouse: boolean;
  readonly distanceMm: number;
}

export interface SweepTrailSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly vx: number;
  readonly vy: number;
  readonly age: number;
  readonly maxAge: number;
}

export interface CurlingFloatingCallout {
  readonly id: number;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly age: number;
  readonly maxAge: number;
}

export interface TargetShotScoreEntry {
  readonly shotNumber: number;
  readonly distanceMm: number | null;
  readonly isJustBonus: boolean;
  readonly isMisfire: boolean;
  readonly isOut: boolean;
  readonly score: number;
}

export interface BattleScoreBreakdown {
  readonly p1InHouse: number;
  readonly p2InHouse: number;
  readonly p1Knockouts: number;
  readonly p2Knockouts: number;
  readonly p1Total: number;
  readonly p2Total: number;
  readonly winner: 'P1' | 'P2' | 'DRAW';
}

export interface EraserCurlingUiState {
  readonly route: CurlingRoute;
  readonly mode: CurlingGameMode;
  readonly phase: CurlingTurnPhase;
  readonly stage: StageConfig;
  readonly stageIndex: number;
  readonly totalStages: number;
  readonly packetGrid: SpatialPacketGrid;
  /** ハウス（ターゲット円陣）の中心と半径 (cm) */
  readonly house: {
    readonly x: number;
    readonly y: number;
    readonly outerRadius: number;
    readonly midRadius: number;
    readonly innerRadius: number;
    /** Just Bonus (x2.0) 圏内半径 (cm) */
    readonly justRadius: number;
  };
  /** 発射エリア（ハック）のX位置・上下可動範囲 (cm) */
  readonly hackZone: {
    readonly x: number;
    readonly minY: number;
    readonly maxY: number;
  };
  readonly currentTurnOwner: Owner;
  readonly turnNumber: number;
  readonly totalTurns: number;
  readonly p1ShotsLeft: number;
  readonly p2ShotsLeft: number;
  readonly p1Loadout: EraserLoadout;
  readonly p2Loadout: EraserLoadout;
  readonly activeEraserSpec: EraserSpec;
  readonly activePenSpec: PenSpec;
  readonly allErasers: ReadonlyArray<EraserSpec>;
  readonly allPens: ReadonlyArray<PenSpec>;
  readonly erasers: ReadonlyArray<EraserRenderItem>;
  /** 現在の狙い＆ノック圧縮状態 */
  readonly aim: {
    readonly activeEraserId: string | null;
    readonly eraserPos: Vec2;
    readonly launchDir: Vec2;
    /** 圧縮率 C ∈ [0, 1.0] */
    readonly compressionRatio: number;
    /** 限界ロック閾値 C_lock */
    readonly lockThreshold: number;
    readonly isCharging: boolean;
    readonly isLockedMisfire: boolean;
  };
  /** 滑走中スワイプ気流の軌跡 */
  readonly sweepTrails: ReadonlyArray<SweepTrailSegment>;
  readonly callouts: ReadonlyArray<CurlingFloatingCallout>;
  /** ターゲットモードのスコア詳細 */
  readonly targetScores: ReadonlyArray<TargetShotScoreEntry>;
  readonly targetTotalScore: number;
  readonly bestTargetScore: number;
  readonly isNewBest: boolean;
  /** バトルモードのスコア詳細 */
  readonly battleScore: BattleScoreBreakdown;
  readonly battleWins: number;
  /** 画面上のステータスバナー／ヒント */
  readonly statusMessage: string;
  readonly isMuted: boolean;
  readonly pointerWorld: Vec2;
  readonly pointerScreen: Vec2;
  /** 画面揺れ強度 (0..1) */
  readonly screenShake: number;
}

export type CurlingUiAction =
  | { readonly type: 'START_MODE'; readonly mode: CurlingGameMode }
  | { readonly type: 'SELECT_ERASER'; readonly eraserId: EraserSpecId }
  | { readonly type: 'SELECT_PEN'; readonly penId: PenSpecId }
  | { readonly type: 'CYCLE_STAGE'; readonly delta: number }
  | { readonly type: 'RETURN_HOME' }
  | { readonly type: 'RESTART_MATCH' }
  | { readonly type: 'TOGGLE_MUTE' }
  | { readonly type: 'TOGGLE_FULLSCREEN' };
