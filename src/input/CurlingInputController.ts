import type { Vec2 } from '../data/StationeryCatalog';
import type { CurlingUiAction } from '../viewmodel/EraserCurlingUiState';
import type { EraserCurlingViewModel } from '../viewmodel/EraserCurlingViewModel';

export interface CurlingViewportMapper {
  screenToWorld(clientX: number, clientY: number): Vec2;
  hitTestUi(clientX: number, clientY: number): CurlingUiAction | 'BLOCKED' | null;
}

/**
 * 消しゴムカーリング（ERASER CURLING）入力コントローラー
 * ・UIヒットテスト
 * ・発射前：消しゴム付近のドラッグでノック式ボールペン圧縮＆アングル決定
 * ・発射前：ハックゾーンの空きエリアドラッグで発射位置（Y座標）を上下調整
 * ・滑走中：盤面スワイプで気流スイープ（定規・下敷き扇ぎ）ベクトル加算
 */
export class CurlingInputController {
  private activePointerId: number | null = null;
  private dragMode: 'NONE' | 'CHARGE' | 'HACK_MOVE' | 'SWEEP' = 'NONE';
  private dragOriginWorld: Vec2 = { x: 0, y: 0 };
  private lastSweepWorld: Vec2 = { x: 0, y: 0 };
  private lastSweepTime = 0;
  private hasInteracted = false;

  public constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly mapper: CurlingViewportMapper,
    private readonly vm: EraserCurlingViewModel
  ) {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private getCanvasPos(e: PointerEvent): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.hasInteracted) {
      this.hasInteracted = true;
      this.vm.onFirstInteraction();
    }

    const screenPos = this.getCanvasPos(e);
    const worldPos = this.mapper.screenToWorld(screenPos.x, screenPos.y);
    this.vm.onPointerMove(worldPos, screenPos);

    const hit = this.mapper.hitTestUi(screenPos.x, screenPos.y);
    if (hit === 'BLOCKED') return;
    if (hit !== null) {
      this.vm.onUiAction(hit);
      return;
    }

    if (this.activePointerId !== null) return;

    const shooter = this.vm.queryActiveShooter();
    if (shooter.canSweep) {
      this.activePointerId = e.pointerId;
      this.dragMode = 'SWEEP';
      this.lastSweepWorld = worldPos;
      this.lastSweepTime = performance.now();
      this.capture(e.pointerId);
      return;
    }

    if (!shooter.canAim) return;

    const distToEraser = Math.hypot(worldPos.x - shooter.eraserPos.x, worldPos.y - shooter.eraserPos.y);
    const nearHackBand = Math.abs(worldPos.x - shooter.hackZone.x) < 6.0;

    if (distToEraser <= 9.5 || worldPos.x <= shooter.eraserPos.x + 12) {
      // 消しゴム周辺または後方からのドラッグ → ノック圧縮チャージ開始
      this.activePointerId = e.pointerId;
      this.dragMode = 'CHARGE';
      this.dragOriginWorld = shooter.eraserPos;
      this.vm.startCharge();
      this.capture(e.pointerId);
    } else if (nearHackBand) {
      this.activePointerId = e.pointerId;
      this.dragMode = 'HACK_MOVE';
      this.vm.adjustHackPosition(worldPos.y);
      this.capture(e.pointerId);
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const screenPos = this.getCanvasPos(e);
    const worldPos = this.mapper.screenToWorld(screenPos.x, screenPos.y);
    this.vm.onPointerMove(worldPos, screenPos);

    if (e.pointerId !== this.activePointerId) return;

    if (this.dragMode === 'HACK_MOVE') {
      this.vm.adjustHackPosition(worldPos.y);
      return;
    }

    if (this.dragMode === 'SWEEP') {
      const now = performance.now();
      const dtSec = (now - this.lastSweepTime) / 1000;
      if (dtSec >= 0.012) {
        this.vm.applyAirSweep(this.lastSweepWorld.x, this.lastSweepWorld.y, worldPos.x, worldPos.y, dtSec);
        this.lastSweepWorld = worldPos;
        this.lastSweepTime = now;
      }
      return;
    }

    if (this.dragMode === 'CHARGE') {
      const shooter = this.vm.queryActiveShooter();
      if (!shooter.canAim) {
        this.resetDrag();
        return;
      }
      const dx = this.dragOriginWorld.x - worldPos.x;
      const dy = this.dragOriginWorld.y - worldPos.y;
      const pullDist = Math.hypot(dx, dy);

      // 引き距離 22cm を圧縮率 1.0 基準とし、ペンの chargeRateScale で調整
      const maxPullCm = 22.0 / shooter.penSpec.chargeRateScale;
      const compression = Math.min(1.0, pullDist / maxPullCm);
      const launchDir = pullDist > 0.25 ? { x: dx / pullDist, y: dy / pullDist } : { x: 1, y: 0 };
      this.vm.updateCharge(launchDir, compression);
    }
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.activePointerId) return;
    if (this.dragMode === 'CHARGE') {
      this.vm.releaseCharge();
    }
    this.resetDrag();
  };

  private readonly onPointerCancel = (e: PointerEvent): void => {
    if (e.pointerId !== this.activePointerId) return;
    if (this.dragMode === 'CHARGE') {
      this.vm.cancelCharge();
    }
    this.resetDrag();
  };

  private capture(pointerId: number): void {
    try {
      this.canvas.setPointerCapture(pointerId);
    } catch {
      // ignore synthetic events
    }
  }

  private resetDrag(): void {
    this.activePointerId = null;
    this.dragMode = 'NONE';
  }
}
