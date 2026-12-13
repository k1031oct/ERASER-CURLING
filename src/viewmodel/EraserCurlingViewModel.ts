import * as CANNON from 'cannon-es';
import { FIXED_DT, PhysicsWorld, extractEulerAndFlip, type EraserBodyEntity } from '../core/PhysicsWorld';
import { PRNG, freshSeed } from '../core/PRNG';
import { SoundEngine } from '../core/SoundEngine';
import { SpatialPacketGrid } from '../core/SpatialPacketGrid';
import {
  ERASER_CATALOG,
  PEN_CATALOG,
  type EraserLoadout,
  type EraserSpec,
  type PenSpec
} from '../data/EraserCatalog';
import type { StageConfig } from '../data/StageData';
import type { Owner, Vec2 } from '../data/StationeryCatalog';
import type { EraserEquipmentRepository } from '../repository/EraserEquipmentRepository';
import type { StageEnvironmentRepository } from '../repository/StageEnvironmentRepository';
import type {
  BattleScoreBreakdown,
  CurlingGameMode,
  CurlingRoute,
  CurlingTurnPhase,
  CurlingUiAction,
  EraserCurlingUiState,
  EraserRenderItem,
  TargetShotScoreEntry
} from './EraserCurlingUiState';

const SOLO_TOTAL_SHOTS = 3;
const BATTLE_SHOTS_PER_PLAYER = 3;
const HOUSE_OUTER_RADIUS = 10.0; // 10cm = 100mm（Score = 1000 - distMm * 10 が 0..1000 に一致）
const HOUSE_MID_RADIUS = 6.6;
const HOUSE_INNER_RADIUS = 3.2;
const HOUSE_JUST_RADIUS = 0.5; // 中心ボタン半径 5mm（中心誤差1mm以内で Just Bonus x2.0）

interface MutableSweepTrail {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
}

interface MutableCallout {
  id: number;
  text: string;
  x: number;
  y: number;
  color: string;
  age: number;
  maxAge: number;
}

interface NpcPlan {
  targetY: number;
  dir: Vec2;
  targetCompression: number;
  willMisfire: boolean;
  thinkTimer: number;
}

/**
 * 消しゴムカーリング（ERASER CURLING）ルート ViewModel
 * DATA_FLOW.md の単方向データフロー（UDF）に従い、全ゲームロジックを統括する。
 */
export class EraserCurlingViewModel {
  private route: CurlingRoute = 'HOME';
  private mode: CurlingGameMode = 'TARGET_SOLO';
  private phase: CurlingTurnPhase = 'AIM';
  private stageIndex = 0; // 0-based (Stage 1..5 などを切替可能)
  private stage!: StageConfig;
  private packetGrid!: SpatialPacketGrid;
  private physicsWorld!: PhysicsWorld;
  private rng = new PRNG(freshSeed());

  private p1Loadout: EraserLoadout;
  private p2Loadout: EraserLoadout = { eraserId: 'mono_new', penId: 'std_ballpen' };

  private currentTurnOwner: Owner = 'P1';
  private turnNumber = 1;
  private totalTurns = SOLO_TOTAL_SHOTS;
  private p1ShotsLeft = SOLO_TOTAL_SHOTS;
  private p2ShotsLeft = 0;

  private activeEraserId: string | null = null;
  private launchDir: Vec2 = { x: 1, y: 0 };
  private compressionRatio = 0;
  private isCharging = false;
  private isLockedMisfire = false;
  private misfireTimer = 0;
  private simElapsedSec = 0;

  private keyCharging = false;
  private readonly keysHeld = new Set<string>();

  private npcPlan: NpcPlan | null = null;

  private targetScores: TargetShotScoreEntry[] = [];
  private isNewBest = false;

  private sweepTrails: MutableSweepTrail[] = [];
  private callouts: MutableCallout[] = [];
  private calloutSeq = 1;
  private sweepSoundCooldown = 0;

  private statusMessage = 'ボールペンを引いてショット！限界ラインを超えるとロック不発';
  private pointerWorld: Vec2 = { x: 0, y: 0 };
  private pointerScreen: Vec2 = { x: 0, y: 0 };
  private screenShake = 0;
  private accumulator = 0;

  public constructor(
    private readonly stageRepo: StageEnvironmentRepository,
    private readonly equipRepo: EraserEquipmentRepository,
    private readonly soundEngine: SoundEngine
  ) {
    this.p1Loadout = this.equipRepo.getLoadout();
    this.initStageWorld(this.stageIndex);
  }

  public onFirstInteraction(): void {
    this.soundEngine.unlockAndResume();
  }

  public onPointerMove(worldPos: Vec2, screenPos: Vec2): void {
    this.pointerWorld = worldPos;
    this.pointerScreen = screenPos;
  }

  public handleKeyDown(key: string): void {
    this.keysHeld.add(key);
    if (this.route !== 'PLAYING') return;
    if (this.phase === 'AIM' && key === ' ') {
      this.startCharge();
      this.keyCharging = true;
    } else if (key === 'r' || key === 'R') {
      this.startMatch(this.mode);
    }
  }

  public handleKeyUp(key: string): void {
    this.keysHeld.delete(key);
    if (key === ' ' && this.keyCharging) {
      this.keyCharging = false;
      if (this.phase === 'CHARGING') {
        this.releaseCharge();
      }
    }
  }

  public onUiAction(action: CurlingUiAction): void {
    this.soundEngine.unlockAndResume();
    switch (action.type) {
      case 'START_MODE':
        this.soundEngine.playPurchase();
        this.startMatch(action.mode);
        break;
      case 'SELECT_ERASER':
        this.soundEngine.playUiClick();
        this.p1Loadout = this.equipRepo.setEraser(action.eraserId);
        if (this.route === 'HOME') {
          this.initStageWorld(this.stageIndex);
        }
        break;
      case 'SELECT_PEN':
        this.soundEngine.playUiClick();
        this.p1Loadout = this.equipRepo.setPen(action.penId);
        break;
      case 'CYCLE_STAGE': {
        this.soundEngine.playUiClick();
        const total = Math.min(10, this.stageRepo.getTotalStages());
        this.stageIndex = (this.stageIndex + action.delta + total) % total;
        if (this.route === 'HOME') {
          this.initStageWorld(this.stageIndex);
        } else {
          this.startMatch(this.mode);
        }
        break;
      }
      case 'RETURN_HOME':
        this.soundEngine.playUiClick();
        this.route = 'HOME';
        this.phase = 'AIM';
        this.initStageWorld(this.stageIndex);
        break;
      case 'RESTART_MATCH':
        this.soundEngine.playPurchase();
        this.startMatch(this.mode);
        break;
      case 'TOGGLE_MUTE':
        this.soundEngine.toggleMute();
        break;
      case 'TOGGLE_FULLSCREEN':
        if (typeof document !== 'undefined') {
          if (!document.fullscreenElement) {
            void document.documentElement.requestFullscreen?.().catch(() => undefined);
          } else {
            void document.exitFullscreen?.().catch(() => undefined);
          }
        }
        break;
    }
  }

  /**
   * 現在の操作可能な消しゴム情報を InputController へ提供
   */
  public queryActiveShooter(): {
    readonly canAim: boolean;
    readonly canSweep: boolean;
    readonly eraserPos: Vec2;
    readonly hackZone: { readonly x: number; readonly minY: number; readonly maxY: number };
    readonly penSpec: PenSpec;
  } {
    const active = this.getActiveEraser();
    const canAim =
      this.route === 'PLAYING' &&
      (this.phase === 'AIM' || this.phase === 'CHARGING') &&
      !(this.mode === 'BATTLE_NPC' && this.currentTurnOwner === 'P2') &&
      active !== null;
    const canSweep = this.route === 'PLAYING' && this.phase === 'SIMULATING';
    return {
      canAim,
      canSweep,
      eraserPos: active ? { x: active.body.position.x, y: active.body.position.y } : { x: this.getHackX(), y: 0 },
      hackZone: this.getHackZone(),
      penSpec: this.getActivePenSpec()
    };
  }

  /**
   * 発射前の縦位置（Y座標）調整
   */
  public adjustHackPosition(targetY: number): void {
    if (this.phase !== 'AIM') return;
    const active = this.getActiveEraser();
    if (!active) return;
    const hack = this.getHackZone();
    const clampedY = Math.max(hack.minY, Math.min(hack.maxY, targetY));
    active.body.position.y = clampedY;
    active.body.position.x = hack.x;
    active.body.velocity.set(0, 0, 0);
  }

  public startCharge(): void {
    if (this.phase !== 'AIM') return;
    if (this.mode === 'BATTLE_NPC' && this.currentTurnOwner === 'P2') return;
    this.phase = 'CHARGING';
    this.isCharging = true;
    this.isLockedMisfire = false;
    this.compressionRatio = 0.04;
    this.statusMessage = '限界ライン手前で離して発射！押し込みすぎ注意！';
  }

  /**
   * ドラッグによる狙い方向と圧縮率 C ∈ [0, 1.0] の更新
   */
  public updateCharge(launchDir: Vec2, compressionRatio: number): void {
    if (this.phase !== 'CHARGING') return;
    const len = Math.hypot(launchDir.x, launchDir.y);
    if (len > 1e-4) {
      // ハウス側（右側）方向を基本としつつ自由角度で狙える
      this.launchDir = { x: launchDir.x / len, y: launchDir.y / len };
    }

    const active = this.getActiveEraser();
    if (active) {
      const yaw = Math.atan2(this.launchDir.y, this.launchDir.x);
      active.body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), yaw);
    }

    const pen = this.getActivePenSpec();
    const nextC = Math.max(0, Math.min(1.0, compressionRatio));
    if (nextC > this.compressionRatio + 0.045) {
      this.soundEngine.playPenCompressTick(nextC / pen.lockThreshold);
    }
    this.compressionRatio = nextC;

    // 企画書 Section 3: C >= C_lock となった瞬間にロックフラグ作動（0点・不発）
    if (this.compressionRatio >= pen.lockThreshold) {
      this.triggerLockMisfire();
    }
  }

  public cancelCharge(): void {
    if (this.phase !== 'CHARGING') return;
    this.phase = 'AIM';
    this.isCharging = false;
    this.compressionRatio = 0;
    this.statusMessage = '消しゴム後方へ引いてチャージ！';
  }

  public releaseCharge(): void {
    if (this.phase !== 'CHARGING') return;
    const pen = this.getActivePenSpec();
    if (this.compressionRatio >= pen.lockThreshold) {
      this.triggerLockMisfire();
      return;
    }
    if (this.compressionRatio < 0.08) {
      this.cancelCharge();
      return;
    }
    this.executeLaunch(this.compressionRatio);
  }

  /**
   * 企画書 Section 3: 滑走中の画面スワイプによる気流スイープ（定規・下敷き扇ぎ）
   */
  public applyAirSweep(x1: number, y1: number, x2: number, y2: number, dtSec: number): void {
    if (this.route !== 'PLAYING' || this.phase !== 'SIMULATING') return;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.35) return;

    const invDt = 1 / Math.max(0.016, Math.min(0.1, dtSec));
    const vx = (dx * invDt) * 0.42;
    const vy = (dy * invDt) * 0.42;
    const midX = (x1 + x2) * 0.5;
    const midY = (y1 + y2) * 0.5;

    this.packetGrid.applyAirSweepImpulse(midX, midY, vx, vy, 10.5);
    this.sweepTrails.push({
      x1,
      y1,
      x2,
      y2,
      vx,
      vy,
      age: 0,
      maxAge: 0.48
    });
    if (this.sweepTrails.length > 36) {
      this.sweepTrails.shift();
    }

    if (this.sweepSoundCooldown <= 0) {
      const strength = Math.min(1.0, Math.hypot(vx, vy) / 22.0);
      this.soundEngine.playAirSweepWhoosh(strength);
      this.sweepSoundCooldown = 0.16;
    }
  }

  /**
   * メインループから毎フレーム呼ばれる更新処理
   */
  public update(dt: number): EraserCurlingUiState {
    this.soundEngine.updateSchoolAmbient(dt, this.stage.theme);
    this.sweepSoundCooldown = Math.max(0, this.sweepSoundCooldown - dt);
    this.screenShake = Math.max(0, this.screenShake - dt * 3.4);

    // 軌跡・コールアウトの寿命更新
    for (let i = this.sweepTrails.length - 1; i >= 0; i--) {
      this.sweepTrails[i].age += dt;
      if (this.sweepTrails[i].age >= this.sweepTrails[i].maxAge) {
        this.sweepTrails.splice(i, 1);
      }
    }
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      this.callouts[i].age += dt;
      this.callouts[i].y -= dt * 3.2;
      if (this.callouts[i].age >= this.callouts[i].maxAge) {
        this.callouts.splice(i, 1);
      }
    }

    if (this.route === 'PLAYING') {
      this.updateKeyboardControls(dt);
      this.updatePhaseLogic(dt);
    }

    return this.buildUiState();
  }

  private updateKeyboardControls(dt: number): void {
    if (this.mode === 'BATTLE_NPC' && this.currentTurnOwner === 'P2') return;
    if (this.phase === 'AIM') {
      const active = this.getActiveEraser();
      if (!active) return;
      const moveSpeed = 16.0;
      if (this.keysHeld.has('ArrowUp') || this.keysHeld.has('w') || this.keysHeld.has('W')) {
        this.adjustHackPosition(active.body.position.y - moveSpeed * dt);
      }
      if (this.keysHeld.has('ArrowDown') || this.keysHeld.has('s') || this.keysHeld.has('S')) {
        this.adjustHackPosition(active.body.position.y + moveSpeed * dt);
      }
      if (this.keysHeld.has('ArrowLeft') || this.keysHeld.has('a') || this.keysHeld.has('A')) {
        const ang = Math.atan2(this.launchDir.y, this.launchDir.x) - 1.1 * dt;
        this.launchDir = { x: Math.cos(ang), y: Math.sin(ang) };
      }
      if (this.keysHeld.has('ArrowRight') || this.keysHeld.has('d') || this.keysHeld.has('D')) {
        const ang = Math.atan2(this.launchDir.y, this.launchDir.x) + 1.1 * dt;
        this.launchDir = { x: Math.cos(ang), y: Math.sin(ang) };
      }
    } else if (this.phase === 'CHARGING' && this.keyCharging) {
      const pen = this.getActivePenSpec();
      const next = this.compressionRatio + dt * 0.62 * pen.chargeRateScale;
      this.updateCharge(this.launchDir, next);
    }
  }

  private updatePhaseLogic(dt: number): void {
    if (this.phase === 'MISFIRE_LOCK') {
      this.misfireTimer -= dt;
      if (this.misfireTimer <= 0) {
        this.completeTurn(true);
      }
      return;
    }

    if (this.phase === 'NPC_THINKING') {
      if (!this.npcPlan) {
        this.npcPlan = this.computeNpcShotPlan();
      }
      this.npcPlan.thinkTimer -= dt;
      const active = this.getActiveEraser();
      if (active) {
        active.body.position.y += (this.npcPlan.targetY - active.body.position.y) * Math.min(1, dt * 6);
      }
      if (this.npcPlan.thinkTimer <= 0) {
        this.phase = 'NPC_CHARGING';
        this.isCharging = true;
        this.compressionRatio = 0.05;
        this.launchDir = this.npcPlan.dir;
        this.statusMessage = 'NPC ボールペン圧縮中…';
      }
      return;
    }

    if (this.phase === 'NPC_CHARGING' && this.npcPlan) {
      const pen = this.getActivePenSpec();
      this.compressionRatio += dt * 0.58;
      if (this.npcPlan.willMisfire && this.compressionRatio >= pen.lockThreshold) {
        this.npcPlan = null;
        this.triggerLockMisfire();
        return;
      }
      if (!this.npcPlan.willMisfire && this.compressionRatio >= this.npcPlan.targetCompression) {
        const c = Math.min(pen.lockThreshold - 0.02, this.npcPlan.targetCompression);
        this.npcPlan = null;
        this.executeLaunch(c);
      }
      return;
    }

    if (this.phase === 'SIMULATING') {
      this.simElapsedSec += dt;
      this.accumulator += dt;
      let maxSpeed = 0;

      while (this.accumulator >= FIXED_DT) {
        this.accumulator -= FIXED_DT;
        const events = this.physicsWorld.stepFixed();
        for (const imp of events.impacts) {
          this.soundEngine.playEraserImpact(imp.intensity);
          this.screenShake = Math.max(this.screenShake, imp.intensity * 0.55);
        }
      }

      for (const e of this.physicsWorld.erasers) {
        if (!e.isFallen) {
          const sp = Math.hypot(e.body.velocity.x, e.body.velocity.y);
          if (sp > maxSpeed) maxSpeed = sp;
        }
      }
      this.soundEngine.updateSlide(maxSpeed, 0.25);

      if (this.physicsWorld.areAllBodiesSettled() || this.simElapsedSec >= 9.0) {
        this.soundEngine.updateSlide(0, 0);
        this.completeTurn(false);
      }
    }
  }

  private startMatch(mode: CurlingGameMode): void {
    this.route = 'PLAYING';
    this.mode = mode;
    this.rng = new PRNG(freshSeed());
    this.initStageWorld(this.stageIndex);

    this.targetScores = [];
    this.isNewBest = false;
    this.sweepTrails = [];
    this.callouts = [];

    if (mode === 'TARGET_SOLO') {
      this.totalTurns = SOLO_TOTAL_SHOTS;
      this.p1ShotsLeft = SOLO_TOTAL_SHOTS;
      this.p2ShotsLeft = 0;
      this.currentTurnOwner = 'P1';
    } else {
      this.totalTurns = BATTLE_SHOTS_PER_PLAYER * 2;
      this.p1ShotsLeft = BATTLE_SHOTS_PER_PLAYER;
      this.p2ShotsLeft = BATTLE_SHOTS_PER_PLAYER;
      this.currentTurnOwner = 'P1';
      // NPC の装備をランダムに選出
      const eraserIds: ReadonlyArray<EraserLoadout['eraserId']> = ['mono_new', 'chibi_round', 'kneaded_eraser'];
      const penIds: ReadonlyArray<EraserLoadout['penId']> = ['std_ballpen', 'tri_color_pen', 'daiso_worn_pen'];
      this.p2Loadout =
        mode === 'BATTLE_NPC'
          ? {
              eraserId: eraserIds[Math.floor(this.rng.next() * eraserIds.length)],
              penId: penIds[Math.floor(this.rng.next() * penIds.length)]
            }
          : { ...this.p1Loadout };
    }

    this.turnNumber = 1;
    this.spawnNextTurnEraser();
  }

  private initStageWorld(idx: number): void {
    this.stage = this.stageRepo.getStageConfig(idx + 1);
    this.packetGrid = new SpatialPacketGrid(this.stage);
    this.packetGrid.clearEraserDust();
    this.physicsWorld = new PhysicsWorld(this.stage, this.packetGrid, 'COM');
    this.packetGrid.warmUp([], 16);

    // ホーム画面プレビュー用のサンプル消しゴムを配置
    if (this.route === 'HOME') {
      const spec = this.equipRepo.getEraser(this.p1Loadout.eraserId);
      const e = this.physicsWorld.addEraser('preview_1', 'P1', spec, { x: this.getHackX(), y: 0 }, 0, 1);
      this.activeEraserId = e.id;
      this.launchDir = { x: 1, y: 0 };
      this.compressionRatio = 0;
    }
  }

  private spawnNextTurnEraser(): void {
    const owner = this.currentTurnOwner;
    const loadout = owner === 'P1' ? this.p1Loadout : this.p2Loadout;
    const spec = ERASER_CATALOG[loadout.eraserId];
    const startX = this.getHackX();
    // すでに発射位置付近に他消しゴムがある場合は少し上下にずらしてスポーン
    let startY = 0;
    for (const existing of this.physicsWorld.erasers) {
      if (!existing.isFallen && Math.hypot(existing.body.position.x - startX, existing.body.position.y - startY) < 4.8) {
        startY = startY >= 0 ? -6.5 : 6.5;
      }
    }
    const id = `eraser_${owner}_${this.turnNumber}`;
    const entity = this.physicsWorld.addEraser(id, owner, spec, { x: startX, y: startY }, 0, this.turnNumber);
    this.activeEraserId = entity.id;
    this.launchDir = { x: 1, y: 0 };
    this.compressionRatio = 0;
    this.isCharging = false;
    this.isLockedMisfire = false;
    this.simElapsedSec = 0;
    this.npcPlan = null;

    if (this.mode === 'BATTLE_NPC' && owner === 'P2') {
      this.phase = 'NPC_THINKING';
      this.statusMessage = `第${this.turnNumber}投：NPC がコースを計算中…`;
    } else {
      this.phase = 'AIM';
      const who = this.mode === 'BATTLE_2P' ? (owner === 'P1' ? '1P' : '2P') : 'あなた';
      this.statusMessage = `第${this.turnNumber}投（${who}）：消しゴムを引いてショット！限界ライン手前で離せ！`;
    }
  }

  private triggerLockMisfire(): void {
    this.isCharging = false;
    this.isLockedMisfire = true;
    this.phase = 'MISFIRE_LOCK';
    this.misfireTimer = 1.15;
    this.screenShake = 0.45;
    this.soundEngine.playPenLockClick();
    this.statusMessage = 'カチッ！！ペン芯がロックされ不発（0pt）…';

    const active = this.getActiveEraser();
    const pos = active ? { x: active.body.position.x, y: active.body.position.y } : { x: this.getHackX(), y: 0 };
    this.pushCallout('カチッ！ロック不発 (0pt)', pos.x, pos.y - 3.5, '#E05A47');
  }

  private executeLaunch(compressionC: number): void {
    const active = this.getActiveEraser();
    if (!active) return;

    const pen = this.getActivePenSpec();
    // 企画書 Section 3: F_launch = K_spring * C
    let launchSpeed = pen.springK * compressionC;
    // 質量差を軽く補正して操作感を統一しつつ個性を残す
    launchSpeed *= Math.sqrt(1.8 / active.spec.mass) * 0.86 + 0.14;

    let dirX = this.launchDir.x;
    let dirY = this.launchDir.y;
    let spinRad = 0;

    // 企画書 Section 4: 100均ヘタりペンは発射時にランダム横スピン（±15 deg）付与
    if (pen.randomSpinDeg > 0) {
      const jitterDeg = this.rng.range(-pen.randomSpinDeg, pen.randomSpinDeg);
      const jitterRad = (jitterDeg * Math.PI) / 180;
      const cosJ = Math.cos(jitterRad);
      const sinJ = Math.sin(jitterRad);
      const nx = dirX * cosJ - dirY * sinJ;
      const ny = dirX * sinJ + dirY * cosJ;
      dirX = nx;
      dirY = ny;
      spinRad = (jitterDeg / 15) * 6.5;
      this.pushCallout(`ヘタりスピン ${jitterDeg >= 0 ? '+' : ''}${Math.round(jitterDeg)}°`, active.body.position.x, active.body.position.y - 3, '#F2B705');
    }

    this.physicsWorld.launchEraser(active.id, dirX, dirY, launchSpeed, spinRad);
    this.soundEngine.playPenLaunchRelease(compressionC);
    this.isCharging = false;
    this.phase = 'SIMULATING';
    this.simElapsedSec = 0;
    this.statusMessage = '滑走中！画面をスワイプして気流スイープ（扇ぎ）で軌道調整！';
  }

  private completeTurn(wasMisfire: boolean): void {
    const active = this.getActiveEraser();

    // 不発時は当該消しゴムを机外扱いで除去（盤面の邪魔にならないように）
    if (wasMisfire && active) {
      active.isFallen = true;
      active.body.position.set(this.getHackX() - 25, 0, -20);
    }

    // ターゲットモード：この投球のスコアを記録
    if (this.mode === 'TARGET_SOLO') {
      const entry = this.evaluateTargetShot(this.turnNumber, active, wasMisfire);
      this.targetScores.push(entry);
      if (!wasMisfire && active) {
        if (entry.isOut) {
          this.pushCallout('OUT! 0pt', active.body.position.x, active.body.position.y - 2, '#E05A47');
        } else if (entry.isJustBonus) {
          this.soundEngine.playPurchase();
          this.pushCallout(`JUST BONUS x2! +${entry.score}pt`, active.body.position.x, active.body.position.y - 3, '#F2B705');
        } else {
          this.pushCallout(`${entry.distanceMm?.toFixed(1)}mm / +${entry.score}pt`, active.body.position.x, active.body.position.y - 2.5, '#52B788');
        }
      }
    }

    // 残弾更新
    if (this.currentTurnOwner === 'P1') {
      this.p1ShotsLeft = Math.max(0, this.p1ShotsLeft - 1);
    } else {
      this.p2ShotsLeft = Math.max(0, this.p2ShotsLeft - 1);
    }

    if (this.turnNumber >= this.totalTurns) {
      this.finishMatch();
      return;
    }

    this.turnNumber++;
    if (this.mode !== 'TARGET_SOLO') {
      this.currentTurnOwner = this.currentTurnOwner === 'P1' ? 'P2' : 'P1';
    }
    this.spawnNextTurnEraser();
  }

  private evaluateTargetShot(shotNumber: number, eraser: EraserBodyEntity | null, wasMisfire: boolean): TargetShotScoreEntry {
    if (wasMisfire || !eraser) {
      return { shotNumber, distanceMm: null, isJustBonus: false, isMisfire: true, isOut: false, score: 0 };
    }
    if (eraser.isFallen) {
      return { shotNumber, distanceMm: null, isJustBonus: false, isMisfire: false, isOut: true, score: 0 };
    }
    const house = this.getHouse();
    const distCm = Math.hypot(eraser.body.position.x - house.x, eraser.body.position.y - house.y);
    // 中心ボタン半径(0.4cm)からの実距離をmm換算（ボタン上にほぼ一致すれば <= 1.0mm）
    const distMm = Math.max(0, Math.round(Math.max(0, distCm - 0.4) * 10 * 10) / 10);
    const isJustBonus = distMm <= 1.0;
    const bonus = isJustBonus ? 2.0 : 1.0;
    // 企画書 Section 4: Score = max(0, 1000 - DynamicDistance(mm) * 10) * Bonus
    const base = Math.max(0, 1000 - distMm * 10);
    const score = Math.round(base * bonus);
    return { shotNumber, distanceMm: distMm, isJustBonus, isMisfire: false, isOut: false, score };
  }

  private finishMatch(): void {
    this.phase = 'RESULT';
    this.activeEraserId = null;
    this.soundEngine.playPurchase();

    if (this.mode === 'TARGET_SOLO') {
      const total = this.targetScores.reduce((acc, s) => acc + s.score, 0);
      this.isNewBest = this.equipRepo.recordTargetScore(total);
      this.statusMessage = `全${SOLO_TOTAL_SHOTS}投終了！ 合計スコア ${total} pt`;
    } else {
      const b = this.computeBattleScore();
      if (b.winner === 'P1') {
        this.equipRepo.recordBattleWin();
        this.statusMessage = `試合終了！ 1P WIN (${b.p1Total} vs ${b.p2Total})`;
      } else if (b.winner === 'P2') {
        this.statusMessage = `試合終了！ ${this.mode === 'BATTLE_NPC' ? 'NPC' : '2P'} WIN (${b.p2Total} vs ${b.p1Total})`;
      } else {
        this.statusMessage = `試合終了！ DRAW (${b.p1Total} vs ${b.p2Total})`;
      }
    }
  }

  /**
   * 企画書 Section 4: バトルモード得点計算
   * ・ハウス内残存自機数 × 500pt
   * ・相手機ノックアウト（机外落下）数 × 300pt
   */
  private computeBattleScore(): BattleScoreBreakdown {
    const house = this.getHouse();
    let p1InHouse = 0;
    let p2InHouse = 0;
    let p1Knockouts = 0;
    let p2Knockouts = 0;

    for (const e of this.physicsWorld.erasers) {
      if (e.isFallen) {
        // 発射された上で落ちた相手機をノックアウトとして加算
        if (e.hasBeenLaunched) {
          if (e.owner === 'P2') p1Knockouts++;
          else if (e.owner === 'P1') p2Knockouts++;
        }
        continue;
      }
      const dist = Math.hypot(e.body.position.x - house.x, e.body.position.y - house.y);
      if (dist <= house.outerRadius) {
        if (e.owner === 'P1') p1InHouse++;
        else if (e.owner === 'P2') p2InHouse++;
      }
    }

    const p1Total = p1InHouse * 500 + p1Knockouts * 300;
    const p2Total = p2InHouse * 500 + p2Knockouts * 300;
    const winner: 'P1' | 'P2' | 'DRAW' = p1Total > p2Total ? 'P1' : p2Total > p1Total ? 'P2' : 'DRAW';
    return { p1InHouse, p2InHouse, p1Knockouts, p2Knockouts, p1Total, p2Total, winner };
  }

  private computeNpcShotPlan(): NpcPlan {
    const house = this.getHouse();
    const pen = this.getActivePenSpec();
    const spec = this.getActiveEraserSpec();

    // ハウス内にP1の消しゴムがあればそれを狙って弾き飛ばすか、ハウス中心を狙う
    let aimX = house.x + this.rng.range(-2.2, 2.2);
    let aimY = house.y + this.rng.range(-2.2, 2.2);
    let wantsKnockout = false;

    const p1InHouse = this.physicsWorld.erasers.filter(
      (e) => !e.isFallen && e.owner === 'P1' && Math.hypot(e.body.position.x - house.x, e.body.position.y - house.y) <= house.outerRadius
    );
    if (p1InHouse.length > 0 && this.rng.next() < 0.65) {
      const target = p1InHouse[0];
      aimX = target.body.position.x;
      aimY = target.body.position.y;
      wantsKnockout = true;
    }

    const startX = this.getHackX();
    const targetY = Math.max(-10, Math.min(10, aimY * 0.45 + this.rng.range(-2.5, 2.5)));
    const dx = aimX - startX;
    const dy = aimY - targetY;
    const dist = Math.hypot(dx, dy);
    const dir = { x: dx / Math.max(1, dist), y: dy / Math.max(1, dist) };

    // 距離と摩擦から必要な初速・圧縮率を概算
    const neededSpeed = Math.sqrt(2 * Math.max(0.14, spec.baseFriction) * 98.0 * dist) * (wantsKnockout ? 1.18 : 0.94);
    const idealC = neededSpeed / (pen.springK * (Math.sqrt(1.8 / spec.mass) * 0.86 + 0.14));
    const jitter = this.rng.range(-0.06, 0.06);
    const rawC = Math.max(0.28, idealC + jitter);
    const willMisfire = rawC >= pen.lockThreshold && this.rng.next() < 0.35;

    return {
      targetY,
      dir,
      targetCompression: Math.min(pen.lockThreshold - 0.03, rawC),
      willMisfire,
      thinkTimer: 0.75
    };
  }

  private getActiveEraser(): EraserBodyEntity | null {
    if (!this.activeEraserId) return null;
    return this.physicsWorld.erasers.find((e) => e.id === this.activeEraserId) ?? null;
  }

  private getActiveEraserSpec(): EraserSpec {
    const loadout = this.currentTurnOwner === 'P1' ? this.p1Loadout : this.p2Loadout;
    return ERASER_CATALOG[loadout.eraserId];
  }

  private getActivePenSpec(): PenSpec {
    const loadout = this.currentTurnOwner === 'P1' ? this.p1Loadout : this.p2Loadout;
    return PEN_CATALOG[loadout.penId];
  }

  private getHackX(): number {
    return -this.stage.deskWidth * 0.5 + 10.5;
  }

  private getHackZone(): { readonly x: number; readonly minY: number; readonly maxY: number } {
    const maxOffset = Math.max(8, this.stage.deskHeight * 0.5 - 6.5);
    return { x: this.getHackX(), minY: -maxOffset, maxY: maxOffset };
  }

  private getHouse(): EraserCurlingUiState['house'] {
    return {
      x: this.stage.deskWidth * 0.5 - 15.5,
      y: 0,
      outerRadius: HOUSE_OUTER_RADIUS,
      midRadius: HOUSE_MID_RADIUS,
      innerRadius: HOUSE_INNER_RADIUS,
      justRadius: HOUSE_JUST_RADIUS
    };
  }

  private pushCallout(text: string, x: number, y: number, color: string): void {
    this.callouts.push({
      id: this.calloutSeq++,
      text,
      x,
      y,
      color,
      age: 0,
      maxAge: 1.5
    });
  }

  private buildUiState(): EraserCurlingUiState {
    const house = this.getHouse();
    const active = this.getActiveEraser();
    const activeEraserSpec = this.getActiveEraserSpec();
    const activePenSpec = this.getActivePenSpec();

    const erasers: EraserRenderItem[] = this.physicsWorld.erasers.map((e) => {
      const { yaw } = extractEulerAndFlip(e.body.quaternion);
      const distCm = Math.hypot(e.body.position.x - house.x, e.body.position.y - house.y);
      const distanceMm = Math.max(0, Math.round(Math.max(0, distCm - 0.4) * 10 * 10) / 10);
      return {
        id: e.id,
        owner: e.owner,
        spec: e.spec,
        shotIndex: e.shotIndex,
        position: { x: e.body.position.x, y: e.body.position.y, z: e.body.position.z },
        yaw,
        speed: Math.hypot(e.body.velocity.x, e.body.velocity.y),
        isFallen: e.isFallen,
        isActiveShooter: e.id === this.activeEraserId,
        isStickyLocked: e.stickyLocked,
        bearingRatio: e.packetSummary.bearingRatio,
        snagRatio: e.packetSummary.snagRatio,
        inHouse: !e.isFallen && distCm <= house.outerRadius,
        distanceMm
      };
    });

    const targetTotalScore = this.targetScores.reduce((acc, s) => acc + s.score, 0);

    return {
      route: this.route,
      mode: this.mode,
      phase: this.phase,
      stage: this.stage,
      stageIndex: this.stageIndex,
      totalStages: Math.min(10, this.stageRepo.getTotalStages()),
      packetGrid: this.packetGrid,
      house,
      hackZone: this.getHackZone(),
      currentTurnOwner: this.currentTurnOwner,
      turnNumber: this.turnNumber,
      totalTurns: this.totalTurns,
      p1ShotsLeft: this.p1ShotsLeft,
      p2ShotsLeft: this.p2ShotsLeft,
      p1Loadout: this.p1Loadout,
      p2Loadout: this.p2Loadout,
      activeEraserSpec,
      activePenSpec,
      allErasers: this.equipRepo.getAllErasers(),
      allPens: this.equipRepo.getAllPens(),
      erasers,
      aim: {
        activeEraserId: this.activeEraserId,
        eraserPos: active ? { x: active.body.position.x, y: active.body.position.y } : { x: this.getHackX(), y: 0 },
        launchDir: this.launchDir,
        compressionRatio: this.compressionRatio,
        lockThreshold: activePenSpec.lockThreshold,
        isCharging: this.isCharging,
        isLockedMisfire: this.isLockedMisfire
      },
      sweepTrails: this.sweepTrails.map((t) => ({ ...t })),
      callouts: this.callouts.map((c) => ({ ...c })),
      targetScores: [...this.targetScores],
      targetTotalScore,
      bestTargetScore: this.equipRepo.getBestTargetScore(),
      isNewBest: this.isNewBest,
      battleScore: this.computeBattleScore(),
      battleWins: this.equipRepo.getBattleWins(),
      statusMessage: this.statusMessage,
      isMuted: this.soundEngine.getMuted(),
      pointerWorld: this.pointerWorld,
      pointerScreen: this.pointerScreen,
      screenShake: this.screenShake
    };
  }
}
