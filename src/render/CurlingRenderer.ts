import { CURLING_OWNER_COLOR, type EraserSpec, type PenSpec } from '../data/EraserCatalog';
import type { StageConfig } from '../data/StageData';
import type { Vec2 } from '../data/StationeryCatalog';
import type { CurlingViewportMapper } from '../input/CurlingInputController';
import { SERIES_COLORS } from '../ui/SeriesShell';
import type { CurlingUiAction, EraserCurlingUiState, EraserRenderItem } from '../viewmodel/EraserCurlingUiState';
import {
  bakeChalkboardBackdrop,
  bakeMetalHairline,
  bakeWoodSurface,
  createOffscreen,
  WOOD_TONES
} from './fx/TextureKit';

interface HitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: CurlingUiAction | 'BLOCKED';
}

const HUD_HEIGHT = 50;

/**
 * 消しゴムカーリング（ERASER CURLING）真俯瞰 2.5D 描画エンジン
 * ・既存 TextureKit / SERIES_COLORS を流用し、シュール学園の教室の机＆黒板スレートUIを継承
 * ・消しカス密度レイヤー（ベアリング効果＆高密度引っかかり）と気流スイープをリアルタイム可視化
 * ・ノック式ボールペン押し込みアニメーション＆限界ロックライン（C_lock）付きチャージゲージ
 */
export class CurlingRenderer implements CurlingViewportMapper {
  private readonly ctx: CanvasRenderingContext2D;
  private viewportW = 1280;
  private viewportH = 720;
  private dpr = 1;
  private pxPerCm = 11;
  private centerX = 640;
  private centerY = 380;

  private backdropCanvas: HTMLCanvasElement | null = null;
  private backdropKey = '';
  private deskCanvas: HTMLCanvasElement | null = null;
  private deskKey = '';

  private hitBoxes: HitBox[] = [];
  private animClock = 0;

  public constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context の取得に失敗しました');
    }
    this.ctx = ctx;
  }

  public resize(width: number, height: number, dpr: number): void {
    this.viewportW = Math.max(320, width);
    this.viewportH = Math.max(240, height);
    this.dpr = Math.max(1, Math.min(2.5, dpr));
    this.canvas.width = Math.round(this.viewportW * this.dpr);
    this.canvas.height = Math.round(this.viewportH * this.dpr);
    this.canvas.style.width = `${this.viewportW}px`;
    this.canvas.style.height = `${this.viewportH}px`;
  }

  public screenToWorld(clientX: number, clientY: number): Vec2 {
    return {
      x: (clientX - this.centerX) / this.pxPerCm,
      y: (clientY - this.centerY) / this.pxPerCm
    };
  }

  public hitTestUi(clientX: number, clientY: number): CurlingUiAction | 'BLOCKED' | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i];
      if (clientX >= b.x && clientX <= b.x + b.w && clientY >= b.y && clientY <= b.y + b.h) {
        return b.action;
      }
    }
    return null;
  }

  private worldToScreen(wx: number, wy: number): Vec2 {
    return {
      x: this.centerX + wx * this.pxPerCm,
      y: this.centerY + wy * this.pxPerCm
    };
  }

  public render(state: EraserCurlingUiState, dt: number): void {
    this.animClock += dt;
    this.hitBoxes = [];

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 1. ビューポート変換の算出
    const padX = 48;
    const padTop = HUD_HEIGHT + 34;
    const padBottom = state.route === 'PLAYING' ? 74 : 28;
    const availW = Math.max(200, this.viewportW - padX * 2);
    const availH = Math.max(160, this.viewportH - padTop - padBottom);
    this.pxPerCm = Math.min(availW / state.stage.deskWidth, availH / state.stage.deskHeight);
    this.centerX = this.viewportW * 0.5;
    this.centerY = padTop + availH * 0.5;

    // 画面揺れ
    let shakeX = 0;
    let shakeY = 0;
    if (state.screenShake > 0.01) {
      const mag = state.screenShake * 7;
      shakeX = Math.sin(this.animClock * 74) * mag;
      shakeY = Math.cos(this.animClock * 63) * mag;
    }

    // 2. 黒板スレート背景
    this.drawBackdrop(ctx);

    // 3. 教室の机（真俯瞰2.5D）＋ 環境要素 ＋ カーリングシート
    ctx.save();
    ctx.translate(shakeX, shakeY);
    this.drawDeskBase(ctx, state.stage);
    this.drawStageEnvironment(ctx, state);
    this.drawCurlingSheet(ctx, state);
    this.drawEraserDustLayer(ctx, state);
    this.drawSweepTrails(ctx, state);

    // 4. 盤上の消しゴム描画
    for (const item of state.erasers) {
      if (item.isFallen) continue;
      this.drawEraser(ctx, item, state);
    }

    // 5. 発射用ボールペン＆狙いガイド
    if (state.route === 'PLAYING' && (state.phase === 'AIM' || state.phase === 'CHARGING' || state.phase === 'MISFIRE_LOCK' || state.phase === 'NPC_CHARGING')) {
      this.drawBallpointPenAndAim(ctx, state);
    }

    // 6. フローティングコールアウト
    this.drawCallouts(ctx, state);
    ctx.restore();

    // 7. 上部黒板HUD
    this.drawTopHud(ctx, state);

    // 8. プレイ中下部UI（限界圧縮ゲージ・残弾・ヒント）
    if (state.route === 'PLAYING') {
      this.drawBottomPlayHud(ctx, state);
      if (state.phase === 'RESULT') {
        this.drawResultModal(ctx, state);
      }
    } else {
      // ホームオーバーレイ（タイトル・文具カスタム・3モード選択）
      this.drawHomeOverlay(ctx, state);
    }

    ctx.restore();
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D): void {
    const key = `${Math.round(this.viewportW)}x${Math.round(this.viewportH)}`;
    if (!this.backdropCanvas || this.backdropKey !== key) {
      this.backdropCanvas = bakeChalkboardBackdrop(
        Math.round(this.viewportW),
        Math.round(this.viewportH),
        1,
        20261213,
        { center: '#24362F', base: '#1B2A24', edge: '#101A16' }
      );
      this.backdropKey = key;
    }
    ctx.drawImage(this.backdropCanvas, 0, 0, this.viewportW, this.viewportH);
  }

  private drawDeskBase(ctx: CanvasRenderingContext2D, stage: StageConfig): void {
    const wPx = stage.deskWidth * this.pxPerCm;
    const hPx = stage.deskHeight * this.pxPerCm;
    const x0 = this.centerX - wPx * 0.5;
    const y0 = this.centerY - hPx * 0.5;

    // 机の立体ドロップシャドウ＆厚み
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    this.roundRect(ctx, x0 + 6, y0 + 14, wPx, hPx, 10);
    ctx.fill();

    // 机の側面（厚み2.5D）
    ctx.fillStyle = stage.theme === 'steel' ? '#495664' : '#5D4029';
    this.roundRect(ctx, x0, y0 + 7, wPx, hPx, 8);
    ctx.fill();

    // 天板テクスチャをキャッシュ生成
    const texW = Math.max(64, Math.round(wPx));
    const texH = Math.max(64, Math.round(hPx));
    const key = `${stage.theme}_${texW}x${texH}`;
    if (!this.deskCanvas || this.deskKey !== key) {
      const off = createOffscreen(texW, texH);
      if (stage.theme === 'steel') {
        bakeMetalHairline(off.ctx, texW, texH, stage.stageNumber * 97);
      } else {
        const tone = stage.theme === 'sunbeam' ? WOOD_TONES.sunbeam : stage.theme === 'lab' ? WOOD_TONES.honey : WOOD_TONES.classic;
        bakeWoodSurface(off.ctx, texW, texH, this.pxPerCm, stage.stageNumber * 97, tone);
      }
      this.deskCanvas = off.canvas;
      this.deskKey = key;
    }

    ctx.save();
    this.roundRect(ctx, x0, y0, wPx, hPx, 8);
    ctx.clip();
    if (this.deskCanvas) {
      ctx.drawImage(this.deskCanvas, x0, y0, wPx, hPx);
    }

    // 縁のハイライト
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 2;
    this.roundRect(ctx, x0 + 1, y0 + 1, wPx - 2, hPx - 2, 7);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  private drawStageEnvironment(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    const { stage } = state;
    ctx.save();

    // 陽だまりスポット
    for (const sun of stage.sunbeams) {
      const p = this.worldToScreen(sun.center.x, sun.center.y);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(sun.angleRad);
      const rx = sun.radiusX * this.pxPerCm;
      const ry = sun.radiusY * this.pxPerCm;
      const grad = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, Math.max(rx, ry));
      grad.addColorStop(0, `rgba(255, 240, 170, ${0.24 * sun.intensity})`);
      grad.addColorStop(1, 'rgba(255, 240, 170, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 粉スポット（きな粉 / チョーク粉）
    for (const pw of stage.powderSpots) {
      const p = this.worldToScreen(pw.center.x, pw.center.y);
      const r = pw.radius * this.pxPerCm;
      const grad = ctx.createRadialGradient(p.x, p.y, r * 0.1, p.x, p.y, r);
      if (pw.flavor === 'kinako') {
        grad.addColorStop(0, 'rgba(218, 175, 92, 0.34)');
        grad.addColorStop(1, 'rgba(218, 175, 92, 0)');
      } else {
        grad.addColorStop(0, 'rgba(244, 241, 234, 0.32)');
        grad.addColorStop(1, 'rgba(244, 241, 234, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 彫刻刀の傷
    for (const sc of stage.scratches) {
      const a = this.worldToScreen(sc.start.x, sc.start.y);
      const b = this.worldToScreen(sc.end.x, sc.end.y);
      ctx.strokeStyle = 'rgba(42, 24, 10, 0.55)';
      ctx.lineWidth = Math.max(2, sc.width * this.pxPerCm * 0.55);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 238, 200, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a.x + 1, a.y + 1);
      ctx.lineTo(b.x + 1, b.y + 1);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawCurlingSheet(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    const { house, hackZone, stage } = state;
    const hCenter = this.worldToScreen(house.x, house.y);
    const hackX = this.worldToScreen(hackZone.x, 0).x;
    const topY = this.worldToScreen(0, -stage.deskHeight * 0.5 + 1.2).y;
    const botY = this.worldToScreen(0, stage.deskHeight * 0.5 - 1.2).y;
    const leftX = this.worldToScreen(-stage.deskWidth * 0.5 + 1.5, 0).x;
    const rightX = this.worldToScreen(stage.deskWidth * 0.5 - 1.5, 0).x;

    ctx.save();

    // センターライン（チョーク風点線）
    ctx.strokeStyle = 'rgba(244, 241, 234, 0.24)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(leftX, hCenter.y);
    ctx.lineTo(rightX, hCenter.y);
    ctx.stroke();

    // ハックライン（発射基準線）
    ctx.strokeStyle = 'rgba(242, 183, 5, 0.55)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(hackX, topY);
    ctx.lineTo(hackX, botY);
    ctx.stroke();
    ctx.setLineDash([]);

    // ハックラベル
    ctx.fillStyle = 'rgba(242, 183, 5, 0.85)';
    ctx.font = 'bold 11px "BIZ UDGothic", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('HACK / SHOT', hackX, topY + 14);

    // ハウス（ターゲット円陣）
    const rOuter = house.outerRadius * this.pxPerCm;
    const rMid = house.midRadius * this.pxPerCm;
    const rInner = house.innerRadius * this.pxPerCm;
    const rJust = Math.max(5, house.justRadius * this.pxPerCm);

    // 外円（青リング）
    ctx.fillStyle = 'rgba(76, 201, 240, 0.16)';
    ctx.strokeStyle = 'rgba(76, 201, 240, 0.72)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(hCenter.x, hCenter.y, rOuter, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 中円（白リング）
    ctx.fillStyle = 'rgba(244, 241, 234, 0.18)';
    ctx.strokeStyle = 'rgba(244, 241, 234, 0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hCenter.x, hCenter.y, rMid, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 内円（赤リング）
    ctx.fillStyle = 'rgba(224, 90, 71, 0.24)';
    ctx.strokeStyle = 'rgba(224, 90, 71, 0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hCenter.x, hCenter.y, rInner, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 中心ボタン（1mm JUST BONUS x2）
    ctx.fillStyle = '#F2B705';
    ctx.beginPath();
    ctx.arc(hCenter.x, hCenter.y, rJust, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // ティー十字線
    ctx.strokeStyle = 'rgba(244, 241, 234, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hCenter.x, hCenter.y - rOuter - 6);
    ctx.lineTo(hCenter.x, hCenter.y + rOuter + 6);
    ctx.stroke();

    ctx.fillStyle = 'rgba(244, 241, 234, 0.82)';
    ctx.font = 'bold 11px "BIZ UDGothic", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('HOUSE (100mm)', hCenter.x, hCenter.y - rOuter - 10);

    ctx.restore();
  }

  /**
   * SpatialPacketGrid.eraserDustDensity をリアルタイム描画
   * ・低〜中密度（0.08..0.55）：ベアリング効果（淡いシアン白の微細粒）
   * ・高密度（> 0.55）：引っかかり塊（濃い白グレーの消しカス塊）
   */
  private drawEraserDustLayer(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    const grid = state.packetGrid;
    const dust = grid.eraserDustDensity;
    const stride = 2; // 描画負荷を抑えつつ高精細に表示
    ctx.save();
    for (let r = 0; r < grid.rows; r += stride) {
      const wy = -grid.halfH + (r + 0.5) * grid.cellSize;
      for (let c = 0; c < grid.cols; c += stride) {
        const d = dust[r * grid.cols + c];
        if (d < 0.06) continue;
        const wx = -grid.halfW + (c + 0.5) * grid.cellSize;
        const p = this.worldToScreen(wx, wy);
        if (d <= 0.55) {
          // ベアリング効果ゾーン（転がり軸受けの細かい消しカス）
          const alpha = Math.min(0.62, d * 1.1);
          ctx.fillStyle = `rgba(210, 245, 255, ${alpha})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.8 + d * 2.4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // 高密度引っかかりゾーン（塊状の消しカス）
          const alpha = Math.min(0.88, 0.45 + (d - 0.55) * 0.9);
          ctx.fillStyle = `rgba(236, 234, 224, ${alpha})`;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, 3.6 + d * 2.5, 2.2 + d * 1.4, (c * 0.7 + r) % Math.PI, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  private drawSweepTrails(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    if (state.sweepTrails.length === 0) return;
    ctx.save();
    for (const seg of state.sweepTrails) {
      const t = 1 - seg.age / seg.maxAge;
      const a = this.worldToScreen(seg.x1, seg.y1);
      const b = this.worldToScreen(seg.x2, seg.y2);

      ctx.strokeStyle = `rgba(76, 201, 240, ${0.65 * t})`;
      ctx.lineWidth = 4 + 8 * t;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      // 気流コア白線
      ctx.strokeStyle = `rgba(244, 250, 255, ${0.8 * t})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawEraser(ctx: CanvasRenderingContext2D, item: EraserRenderItem, state: EraserCurlingUiState): void {
    const p = this.worldToScreen(item.position.x, item.position.y);
    const lenPx = item.spec.length * this.pxPerCm;
    const widPx = item.spec.width * this.pxPerCm;
    const zLift = Math.max(0, item.position.z - item.spec.thickness * 0.5) * this.pxPerCm * 0.8;
    const ownerStyle = CURLING_OWNER_COLOR[item.owner];

    ctx.save();
    ctx.translate(p.x, p.y - zLift);
    ctx.rotate(item.yaw);

    // 接地影（2.5D立体感）
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    if (item.spec.shapeKind === 'circle') {
      ctx.beginPath();
      ctx.arc(3 + zLift * 0.4, 5 + zLift * 0.6, lenPx * 0.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      this.roundRect(ctx, -lenPx * 0.5 + 3 + zLift * 0.4, -widPx * 0.5 + 5 + zLift * 0.6, lenPx, widPx, 5);
      ctx.fill();
    }

    // ベアリング効果発動中のシアンオーラ
    if (item.bearingRatio > 0.25 && item.speed > 2.0) {
      ctx.strokeStyle = 'rgba(76, 201, 240, 0.82)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(lenPx, widPx) * 0.68, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 引っかかり・カール中のオレンジ警告オーラ
    if (item.snagRatio > 0.25 && item.speed > 1.5) {
      ctx.strokeStyle = 'rgba(249, 115, 22, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(lenPx, widPx) * 0.72, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 本体描画
    if (item.spec.shapeKind === 'circle') {
      // ちび消しゴム（丸形）
      const r = lenPx * 0.5;
      ctx.fillStyle = item.spec.visual.bodyColor;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = item.spec.visual.accentColor;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // 内側ドット模様
      ctx.fillStyle = item.spec.visual.sleeveColor;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.52, 0, Math.PI * 2);
      ctx.fill();
    } else if (item.spec.isStickyStopper) {
      // 練り消し（少し有機的な角丸四角＋粘着感）
      ctx.fillStyle = item.spec.visual.bodyColor;
      this.roundRect(ctx, -lenPx * 0.5, -widPx * 0.5, lenPx, widPx, 9);
      ctx.fill();
      ctx.strokeStyle = item.isStickyLocked ? '#F2B705' : '#8E8470';
      ctx.lineWidth = item.isStickyLocked ? 3 : 2;
      ctx.stroke();

      // 練り跡ハイライト
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.beginPath();
      ctx.ellipse(-lenPx * 0.14, -widPx * 0.14, lenPx * 0.22, widPx * 0.16, -0.3, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // 新品MONO（角丸直方体＋青黒白3色紙スリーブ）
      ctx.fillStyle = item.spec.visual.bodyColor;
      this.roundRect(ctx, -lenPx * 0.5, -widPx * 0.5, lenPx, widPx, 4);
      ctx.fill();

      // 紙スリーブ部分（中央〜後方 65%）
      const sleeveW = lenPx * 0.66;
      const sleeveX = -lenPx * 0.5;
      const stripeH = widPx / 3;
      ctx.save();
      this.roundRect(ctx, sleeveX, -widPx * 0.5, sleeveW, widPx, 3);
      ctx.clip();
      ctx.fillStyle = item.spec.visual.stripeColors[0];
      ctx.fillRect(sleeveX, -widPx * 0.5, sleeveW, stripeH);
      ctx.fillStyle = item.spec.visual.stripeColors[1];
      ctx.fillRect(sleeveX, -widPx * 0.5 + stripeH, sleeveW, stripeH);
      ctx.fillStyle = item.spec.visual.stripeColors[2];
      ctx.fillRect(sleeveX, -widPx * 0.5 + stripeH * 2, sleeveW, stripeH);
      ctx.restore();

      ctx.strokeStyle = 'rgba(20, 24, 30, 0.72)';
      ctx.lineWidth = 1.6;
      this.roundRect(ctx, -lenPx * 0.5, -widPx * 0.5, lenPx, widPx, 4);
      ctx.stroke();
    }

    // オーナー識別リング（バトルモードや現在操作中の強調）
    if (state.mode !== 'TARGET_SOLO' || item.isActiveShooter) {
      ctx.strokeStyle = ownerStyle.primary;
      ctx.lineWidth = item.isActiveShooter ? 2.8 : 2.0;
      if (item.spec.shapeKind === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, lenPx * 0.5 + 3, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        this.roundRect(ctx, -lenPx * 0.5 - 3, -widPx * 0.5 - 3, lenPx + 6, widPx + 6, 6);
        ctx.stroke();
      }
    }

    ctx.restore();

    // ハウス内停止時の距離mm表示 or オーナー番号バッジ
    if (!item.isActiveShooter && item.speed < 0.8) {
      ctx.save();
      ctx.font = 'bold 10px "BIZ UDGothic", monospace';
      ctx.textAlign = 'center';
      if (state.mode === 'TARGET_SOLO') {
        ctx.fillStyle = item.inHouse ? '#F2B705' : '#B8C4BE';
        ctx.fillText(`${item.distanceMm.toFixed(1)}mm`, p.x, p.y - widPx * 0.5 - 8);
      } else {
        ctx.fillStyle = ownerStyle.badgeBg;
        this.roundRect(ctx, p.x - 12, p.y - widPx * 0.5 - 20, 24, 14, 4);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(ownerStyle.label, p.x, p.y - widPx * 0.5 - 9);
      }
      ctx.restore();
    }
  }

  /**
   * ノック式ボールペン（PenEntity）の押し込み演出＆射出方向ガイド
   */
  private drawBallpointPenAndAim(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    const { aim, activePenSpec, activeEraserSpec } = state;
    const p = this.worldToScreen(aim.eraserPos.x, aim.eraserPos.y);
    const angle = Math.atan2(aim.launchDir.y, aim.launchDir.x);
    const dangerProximity = Math.max(0, (aim.compressionRatio - (aim.lockThreshold - 0.16)) / 0.16);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);

    // 1. 射出予想ガイドライン（前方）
    const guideLen = (6 + aim.compressionRatio * 24) * this.pxPerCm;
    const isDanger = aim.compressionRatio >= aim.lockThreshold - 0.1;
    ctx.strokeStyle = aim.isLockedMisfire
      ? 'rgba(224, 90, 71, 0.85)'
      : isDanger
        ? 'rgba(224, 90, 71, 0.8)'
        : 'rgba(242, 183, 5, 0.78)';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(activeEraserSpec.length * 0.55 * this.pxPerCm, 0);
    ctx.lineTo(activeEraserSpec.length * 0.55 * this.pxPerCm + guideLen, 0);
    ctx.stroke();
    ctx.setLineDash([]);

    // 100均ヘタりペンの場合は ±15° のブレ扇形ガイドを表示
    if (activePenSpec.randomSpinDeg > 0 && aim.isCharging) {
      const rad = (activePenSpec.randomSpinDeg * Math.PI) / 180;
      ctx.fillStyle = 'rgba(242, 183, 5, 0.12)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, guideLen * 0.85, -rad, rad);
      ctx.closePath();
      ctx.fill();
    }

    // 2. ノック式ボールペン本体（消しゴムの背後＝負のX側）
    // 圧縮率 C に応じてノック部が押し込まれ、危険域ではプルプル震える！
    const jitter = aim.isCharging && dangerProximity > 0 ? Math.sin(this.animClock * 95) * dangerProximity * 2.5 : 0;
    const penLen = 13.5 * this.pxPerCm;
    const penThick = 1.25 * this.pxPerCm;
    const pullback = aim.compressionRatio * 2.4 * this.pxPerCm;
    const penTipX = -activeEraserSpec.length * 0.55 * this.pxPerCm - 6 - pullback;
    const penTailX = penTipX - penLen;

    ctx.translate(0, jitter);

    // ペン影
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    this.roundRect(ctx, penTailX + 3, -penThick * 0.5 + 5, penLen, penThick, 5);
    ctx.fill();

    // ペン軸（バレル）
    ctx.fillStyle = activePenSpec.visual.barrelColor;
    this.roundRect(ctx, penTailX, -penThick * 0.5, penLen * 0.78, penThick, 5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // グリップ部分（前方）
    ctx.fillStyle = activePenSpec.visual.gripColor;
    this.roundRect(ctx, penTipX - penLen * 0.3, -penThick * 0.52, penLen * 0.24, penThick * 1.04, 3);
    ctx.fill();

    // ペン先コーン
    ctx.fillStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(penTipX - penLen * 0.06, -penThick * 0.45);
    ctx.lineTo(penTipX + 4, 0);
    ctx.lineTo(penTipX - penLen * 0.06, penThick * 0.45);
    ctx.closePath();
    ctx.fill();

    // ロック不発時はペン芯がカチッと飛び出す！
    if (aim.isLockedMisfire) {
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(penTipX + 3, 0);
      ctx.lineTo(penTipX + 12, 0);
      ctx.stroke();
    }

    // ノックボタン（尾端：圧縮率に応じて奥へ押し込まれる）
    const knockStroke = 1.6 * this.pxPerCm;
    const knockVisible = Math.max(3, knockStroke * (1 - aim.compressionRatio * 0.85));
    ctx.fillStyle = aim.isLockedMisfire ? '#E05A47' : activePenSpec.visual.knockColor;
    this.roundRect(ctx, penTailX - knockVisible, -penThick * 0.32, knockVisible + 2, penThick * 0.64, 3);
    ctx.fill();

    // クリップ
    ctx.fillStyle = activePenSpec.visual.clipColor;
    this.roundRect(ctx, penTailX + penLen * 0.06, -penThick * 0.76, penLen * 0.28, penThick * 0.24, 2);
    ctx.fill();

    // 3色ペンの場合は赤・青・黒のスライドノック装飾
    if (activePenSpec.visual.hasMultiKnocks) {
      const colors = ['#EF4444', '#3B82F6', '#111827'];
      colors.forEach((col, i) => {
        ctx.fillStyle = col;
        ctx.fillRect(penTailX + penLen * 0.08 + i * 8, penThick * 0.35, 6, 4);
      });
    }

    ctx.restore();
  }

  private drawCallouts(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    ctx.save();
    for (const c of state.callouts) {
      const p = this.worldToScreen(c.x, c.y);
      const alpha = Math.max(0, 1 - c.age / c.maxAge);
      ctx.globalAlpha = alpha;
      ctx.font = 'bold 16px "BIZ UDGothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(15, 23, 20, 0.82)';
      const w = ctx.measureText(c.text).width + 18;
      this.roundRect(ctx, p.x - w * 0.5, p.y - 20, w, 26, 6);
      ctx.fill();
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, p.x, p.y - 2);
    }
    ctx.restore();
  }

  private drawTopHud(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    ctx.save();
    ctx.fillStyle = SERIES_COLORS.bgPrimary;
    ctx.fillRect(0, 0, this.viewportW, HUD_HEIGHT);
    ctx.strokeStyle = SERIES_COLORS.borderChalk;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, HUD_HEIGHT);
    ctx.lineTo(this.viewportW, HUD_HEIGHT);
    ctx.stroke();

    // 左：タイトル＋シリーズ刻印
    ctx.fillStyle = SERIES_COLORS.textPrimary;
    ctx.font = 'bold 18px "BIZ UDGothic", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ERASER CURLING', 16, 24);
    ctx.fillStyle = SERIES_COLORS.accentPrimary;
    ctx.font = 'bold 11px monospace';
    ctx.fillText('SURREAL SCHOOL LAB [02/06] TEST BUILD', 16, 40);

    // 中央：ステージ＆スコア表示
    ctx.textAlign = 'center';
    if (state.route === 'PLAYING') {
      const modeLabel =
        state.mode === 'TARGET_SOLO'
          ? `TARGET SOLO | SHOT ${state.turnNumber}/${state.totalTurns} | SCORE ${state.targetTotalScore}pt`
          : `${state.mode === 'BATTLE_NPC' ? 'VS NPC' : 'LOCAL 2P'} | SHOT ${state.turnNumber}/${state.totalTurns} | 1P:${state.battleScore.p1Total} - 2P:${state.battleScore.p2Total}`;
      ctx.fillStyle = SERIES_COLORS.textPrimary;
      ctx.font = 'bold 14px "BIZ UDGothic", monospace';
      ctx.fillText(modeLabel, this.viewportW * 0.5, 22);
      ctx.fillStyle = SERIES_COLORS.textSecondary;
      ctx.font = '11px "BIZ UDGothic", sans-serif';
      ctx.fillText(`STAGE ${state.stage.stageNumber}: ${state.stage.title}`, this.viewportW * 0.5, 40);
    } else {
      ctx.fillStyle = SERIES_COLORS.textSecondary;
      ctx.font = '12px "BIZ UDGothic", sans-serif';
      ctx.fillText(`BEST TARGET: ${state.bestTargetScore}pt  /  BATTLE WINS: ${state.battleWins}`, this.viewportW * 0.5, 30);
    }

    // 右：操作ボタン群
    let rx = this.viewportW - 14;
    const drawSmallBtn = (label: string, w: number, action: CurlingUiAction, active = false): void => {
      rx -= w;
      const by = 10;
      const bh = 30;
      ctx.fillStyle = active ? SERIES_COLORS.accentPrimary : SERIES_COLORS.bgElevated;
      ctx.strokeStyle = SERIES_COLORS.borderChalk;
      ctx.lineWidth = 1;
      this.roundRect(ctx, rx, by, w, bh, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = active ? '#1B2A24' : SERIES_COLORS.textPrimary;
      ctx.font = 'bold 12px "BIZ UDGothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, rx + w * 0.5, by + 19);
      this.hitBoxes.push({ x: rx, y: by, w, h: bh, action });
      rx -= 8;
    };

    drawSmallBtn('⛶', 34, { type: 'TOGGLE_FULLSCREEN' });
    drawSmallBtn(state.isMuted ? '🔇' : '🔊', 38, { type: 'TOGGLE_MUTE' });
    if (state.route === 'PLAYING') {
      drawSmallBtn('やり直し', 74, { type: 'RESTART_MATCH' });
      drawSmallBtn('HOME', 60, { type: 'RETURN_HOME' });
    }

    ctx.restore();
  }

  /**
   * プレイ中下部HUD：限界圧縮ゲージ（C_lock ライン表示）＋ ステータスヒント
   */
  private drawBottomPlayHud(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    const barY = this.viewportH - 64;
    ctx.save();
    ctx.fillStyle = 'rgba(27, 42, 36, 0.92)';
    ctx.fillRect(0, barY, this.viewportW, 64);
    ctx.strokeStyle = SERIES_COLORS.borderChalk;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, barY);
    ctx.lineTo(this.viewportW, barY);
    ctx.stroke();

    // 左側：現在の装備表示
    ctx.textAlign = 'left';
    ctx.fillStyle = SERIES_COLORS.textPrimary;
    ctx.font = 'bold 12px "BIZ UDGothic", sans-serif';
    ctx.fillText(`石: ${state.activeEraserSpec.shortName}`, 16, barY + 24);
    ctx.fillStyle = SERIES_COLORS.accentPrimary;
    ctx.fillText(`ペン: ${state.activePenSpec.shortName} (LOCK ${Math.round(state.activePenSpec.lockThreshold * 100)}%)`, 16, barY + 44);

    // 中央：限界圧縮ゲージ
    const gaugeW = Math.min(440, this.viewportW - 360);
    if (gaugeW > 140) {
      const gx = this.viewportW * 0.5 - gaugeW * 0.5;
      const gy = barY + 14;
      const gh = 18;
      const lockX = gx + gaugeW * state.aim.lockThreshold;

      // ゲージ背景
      ctx.fillStyle = '#121E1A';
      this.roundRect(ctx, gx, gy, gaugeW, gh, 5);
      ctx.fill();

      // ロック危険ゾーン（C_lock .. 1.0）を赤ハッチで明示
      ctx.fillStyle = 'rgba(224, 90, 71, 0.35)';
      ctx.fillRect(lockX, gy, gx + gaugeW - lockX, gh);

      // 現在の圧縮率バー
      const fillW = gaugeW * Math.min(1, state.aim.compressionRatio);
      const ratioToLock = state.aim.compressionRatio / state.aim.lockThreshold;
      ctx.fillStyle = state.aim.isLockedMisfire
        ? '#E05A47'
        : ratioToLock > 0.86
          ? '#E05A47'
          : ratioToLock > 0.62
            ? '#F2B705'
            : '#52B788';
      if (fillW > 1) {
        this.roundRect(ctx, gx, gy, fillW, gh, 5);
        ctx.fill();
      }

      // 限界ロックライン（C_lock）の垂直マーカー
      ctx.strokeStyle = '#FF3B30';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(lockX, gy - 4);
      ctx.lineTo(lockX, gy + gh + 4);
      ctx.stroke();

      // 外枠
      ctx.strokeStyle = SERIES_COLORS.borderChalk;
      ctx.lineWidth = 1.2;
      this.roundRect(ctx, gx, gy, gaugeW, gh, 5);
      ctx.stroke();

      // ステータスヒント
      ctx.fillStyle = state.aim.isLockedMisfire ? '#E05A47' : SERIES_COLORS.textPrimary;
      ctx.font = 'bold 12px "BIZ UDGothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(state.statusMessage, this.viewportW * 0.5, barY + 52);
    }

    // 右側：操作ショートカット
    ctx.textAlign = 'right';
    ctx.fillStyle = SERIES_COLORS.textSecondary;
    ctx.font = '11px "BIZ UDGothic", monospace';
    ctx.fillText('滑走中: 画面スワイプで気流スイープ', this.viewportW - 16, barY + 24);
    ctx.fillText('WASD/矢印: 位置・角度 | Space: チャージ | R: リセット', this.viewportW - 16, barY + 44);

    ctx.restore();
  }

  /**
   * ホーム画面オーバーレイ：文具カスタム（消しゴム3種×ペン3種）＋机ステージ選択＋3モード出撃
   */
  private drawHomeOverlay(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    const panelW = Math.min(760, this.viewportW - 32);
    const panelH = Math.min(540, this.viewportH - HUD_HEIGHT - 30);
    const px = (this.viewportW - panelW) * 0.5;
    const py = HUD_HEIGHT + (this.viewportH - HUD_HEIGHT - panelH) * 0.5;

    ctx.save();
    // 背景を薄暗くして背後の机を見せる
    ctx.fillStyle = 'rgba(14, 24, 20, 0.68)';
    ctx.fillRect(0, HUD_HEIGHT, this.viewportW, this.viewportH - HUD_HEIGHT);
    this.hitBoxes.push({ x: 0, y: HUD_HEIGHT, w: this.viewportW, h: this.viewportH - HUD_HEIGHT, action: 'BLOCKED' });

    // 黒板カード本体
    ctx.fillStyle = SERIES_COLORS.bgSurface;
    ctx.strokeStyle = SERIES_COLORS.borderChalk;
    ctx.lineWidth = 2;
    this.roundRect(ctx, px, py, panelW, panelH, 14);
    ctx.fill();
    ctx.stroke();

    // タイトル見出し
    ctx.textAlign = 'center';
    ctx.fillStyle = SERIES_COLORS.accentPrimary;
    ctx.font = 'bold 28px "BIZ UDGothic", sans-serif';
    ctx.fillText('消しゴムカーリング — ERASER CURLING', px + panelW * 0.5, py + 44);
    ctx.fillStyle = SERIES_COLORS.textSecondary;
    ctx.font = '13px "BIZ UDGothic", sans-serif';
    ctx.fillText('ノック式ボールペン限界圧縮チキンレース × 消しカス・ベアリング × 気流スイープ', px + panelW * 0.5, py + 66);

    // 1. 消しゴム選択（3種）
    const pad = 22;
    const colW = (panelW - pad * 2 - 20) / 3;
    const eraserY = py + 94;
    ctx.textAlign = 'left';
    ctx.fillStyle = SERIES_COLORS.textPrimary;
    ctx.font = 'bold 13px "BIZ UDGothic", sans-serif';
    ctx.fillText('① 消しゴム（ストーン）を選択', px + pad, eraserY - 8);

    state.allErasers.forEach((er: EraserSpec, i: number) => {
      const x = px + pad + i * (colW + 10);
      const selected = state.p1Loadout.eraserId === er.id;
      ctx.fillStyle = selected ? 'rgba(76, 201, 240, 0.22)' : SERIES_COLORS.bgElevated;
      ctx.strokeStyle = selected ? SERIES_COLORS.accentPhysics : SERIES_COLORS.borderChalk;
      ctx.lineWidth = selected ? 2.4 : 1;
      this.roundRect(ctx, x, eraserY, colW, 86, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = selected ? SERIES_COLORS.accentPhysics : SERIES_COLORS.textPrimary;
      ctx.font = 'bold 14px "BIZ UDGothic", sans-serif';
      ctx.fillText(er.name, x + 10, eraserY + 22);
      ctx.fillStyle = SERIES_COLORS.textSecondary;
      ctx.font = '11px "BIZ UDGothic", sans-serif';
      this.drawWrappedText(ctx, er.desc, x + 10, eraserY + 40, colW - 20, 15, 3);

      this.hitBoxes.push({ x, y: eraserY, w: colW, h: 86, action: { type: 'SELECT_ERASER', eraserId: er.id } });
    });

    // 2. 発射ペン選択（3種）
    const penY = eraserY + 114;
    ctx.textAlign = 'left';
    ctx.fillStyle = SERIES_COLORS.textPrimary;
    ctx.font = 'bold 13px "BIZ UDGothic", sans-serif';
    ctx.fillText('② 発射ペン（デリバリー）を選択', px + pad, penY - 8);

    state.allPens.forEach((pen: PenSpec, i: number) => {
      const x = px + pad + i * (colW + 10);
      const selected = state.p1Loadout.penId === pen.id;
      ctx.fillStyle = selected ? 'rgba(242, 183, 5, 0.20)' : SERIES_COLORS.bgElevated;
      ctx.strokeStyle = selected ? SERIES_COLORS.accentPrimary : SERIES_COLORS.borderChalk;
      ctx.lineWidth = selected ? 2.4 : 1;
      this.roundRect(ctx, x, penY, colW, 92, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = selected ? SERIES_COLORS.accentPrimary : SERIES_COLORS.textPrimary;
      ctx.font = 'bold 14px "BIZ UDGothic", sans-serif';
      ctx.fillText(pen.name, x + 10, penY + 22);
      ctx.fillStyle = '#E05A47';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(`LOCK: ${Math.round(pen.lockThreshold * 100)}% / 反発: ${Math.round(pen.springK)}`, x + 10, penY + 38);
      ctx.fillStyle = SERIES_COLORS.textSecondary;
      ctx.font = '11px "BIZ UDGothic", sans-serif';
      this.drawWrappedText(ctx, pen.desc, x + 10, penY + 54, colW - 20, 14, 2);

      this.hitBoxes.push({ x, y: penY, w: colW, h: 92, action: { type: 'SELECT_PEN', penId: pen.id } });
    });

    // 3. 机ステージ切替
    const stageY = penY + 114;
    ctx.fillStyle = SERIES_COLORS.bgPrimary;
    ctx.strokeStyle = SERIES_COLORS.borderChalk;
    ctx.lineWidth = 1;
    this.roundRect(ctx, px + pad, stageY, panelW - pad * 2, 42, 8);
    ctx.fill();
    ctx.stroke();

    const arrowW = 46;
    ctx.fillStyle = SERIES_COLORS.bgElevated;
    this.roundRect(ctx, px + pad + 4, stageY + 4, arrowW, 34, 6);
    ctx.fill();
    this.roundRect(ctx, px + panelW - pad - arrowW - 4, stageY + 4, arrowW, 34, 6);
    ctx.fill();

    ctx.fillStyle = SERIES_COLORS.textPrimary;
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('◀', px + pad + 4 + arrowW * 0.5, stageY + 26);
    ctx.fillText('▶', px + panelW - pad - arrowW * 0.5 - 4, stageY + 26);
    ctx.font = 'bold 13px "BIZ UDGothic", sans-serif';
    ctx.fillText(`机 STAGE ${state.stage.stageNumber}/${state.totalStages}: ${state.stage.title}`, px + panelW * 0.5, stageY + 25);

    this.hitBoxes.push({ x: px + pad + 4, y: stageY + 4, w: arrowW, h: 34, action: { type: 'CYCLE_STAGE', delta: -1 } });
    this.hitBoxes.push({
      x: px + panelW - pad - arrowW - 4,
      y: stageY + 4,
      w: arrowW,
      h: 34,
      action: { type: 'CYCLE_STAGE', delta: 1 }
    });

    // 4. 3モード出撃ボタン
    const btnY = stageY + 58;
    const btnH = 62;
    const modes: ReadonlyArray<{ mode: EraserCurlingUiState['mode']; title: string; sub: string; color: string }> = [
      { mode: 'TARGET_SOLO', title: 'ターゲット（ソロ）', sub: '3投精密ショット / 1mm JUST x2', color: '#52B788' },
      { mode: 'BATTLE_NPC', title: 'バトル（vs NPC）', sub: 'ハウス500pt + 弾き出し300pt', color: '#F2B705' },
      { mode: 'BATTLE_2P', title: 'バトル（対面 2P）', sub: '交互に3投ずつのローカル対戦', color: '#4CC9F0' }
    ];
    modes.forEach((m, i) => {
      const x = px + pad + i * (colW + 10);
      ctx.fillStyle = m.color;
      this.roundRect(ctx, x, btnY, colW, btnH, 10);
      ctx.fill();
      ctx.fillStyle = '#14201C';
      ctx.font = 'bold 15px "BIZ UDGothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(m.title, x + colW * 0.5, btnY + 28);
      ctx.font = 'bold 11px "BIZ UDGothic", sans-serif';
      ctx.fillText(m.sub, x + colW * 0.5, btnY + 47);

      this.hitBoxes.push({ x, y: btnY, w: colW, h: btnH, action: { type: 'START_MODE', mode: m.mode } });
    });

    ctx.restore();
  }

  /**
   * 採点用紙風リザルトモーダル
   */
  private drawResultModal(ctx: CanvasRenderingContext2D, state: EraserCurlingUiState): void {
    const mw = Math.min(480, this.viewportW - 32);
    const mh = 340;
    const mx = (this.viewportW - mw) * 0.5;
    const my = (this.viewportH - mh) * 0.5;

    ctx.save();
    ctx.fillStyle = 'rgba(10, 18, 15, 0.72)';
    ctx.fillRect(0, HUD_HEIGHT, this.viewportW, this.viewportH - HUD_HEIGHT);
    this.hitBoxes.push({ x: 0, y: HUD_HEIGHT, w: this.viewportW, h: this.viewportH - HUD_HEIGHT, action: 'BLOCKED' });

    ctx.fillStyle = '#F4F1EA';
    ctx.strokeStyle = '#E05A47';
    ctx.lineWidth = 3;
    this.roundRect(ctx, mx, my, mw, mh, 12);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#1B2A24';
    ctx.font = 'bold 22px "BIZ UDGothic", sans-serif';
    ctx.fillText(state.mode === 'TARGET_SOLO' ? '採点結果（ターゲットモード）' : '試合結果（バトルモード）', mx + mw * 0.5, my + 40);

    if (state.mode === 'TARGET_SOLO') {
      ctx.fillStyle = '#E05A47';
      ctx.font = 'bold 38px monospace';
      ctx.fillText(`${state.targetTotalScore} pt`, mx + mw * 0.5, my + 92);
      if (state.isNewBest) {
        ctx.fillStyle = '#D97706';
        ctx.font = 'bold 13px "BIZ UDGothic", sans-serif';
        ctx.fillText('★ NEW BEST RECORD! ★', mx + mw * 0.5, my + 114);
      }

      ctx.textAlign = 'left';
      ctx.font = 'bold 13px "BIZ UDGothic", monospace';
      state.targetScores.forEach((s, i) => {
        const y = my + 146 + i * 28;
        ctx.fillStyle = '#24362F';
        const detail = s.isMisfire
          ? 'カチッ！ロック不発'
          : s.isOut
            ? '机外落下 (OUT)'
            : `${s.distanceMm?.toFixed(1)} mm${s.isJustBonus ? ' [JUST x2!]' : ''}`;
        ctx.fillText(`第${s.shotNumber}投: ${detail}`, mx + 36, y);
        ctx.textAlign = 'right';
        ctx.fillStyle = s.score > 0 ? '#15803D' : '#DC2626';
        ctx.fillText(`${s.score} pt`, mx + mw - 36, y);
        ctx.textAlign = 'left';
      });
    } else {
      const b = state.battleScore;
      const winText =
        b.winner === 'P1' ? '1P の勝利！' : b.winner === 'P2' ? `${state.mode === 'BATTLE_NPC' ? 'NPC' : '2P'} の勝利！` : '引き分け！';
      ctx.fillStyle = b.winner === 'P1' ? '#0E7490' : b.winner === 'P2' ? '#C2410C' : '#334155';
      ctx.font = 'bold 30px "BIZ UDGothic", sans-serif';
      ctx.fillText(winText, mx + mw * 0.5, my + 92);

      ctx.font = 'bold 14px "BIZ UDGothic", monospace';
      ctx.fillStyle = '#1B2A24';
      ctx.fillText(`1P: ${b.p1Total} pt（ハウス ${b.p1InHouse}×500 + 弾き出し ${b.p1Knockouts}×300）`, mx + mw * 0.5, my + 150);
      ctx.fillText(
        `${state.mode === 'BATTLE_NPC' ? 'NPC' : '2P'}: ${b.p2Total} pt（ハウス ${b.p2InHouse}×500 + 弾き出し ${b.p2Knockouts}×300）`,
        mx + mw * 0.5,
        my + 184
      );
    }

    // 下部ボタン
    const bw = 176;
    const bh = 46;
    const by = my + mh - 66;
    const bx1 = mx + mw * 0.5 - bw - 10;
    const bx2 = mx + mw * 0.5 + 10;

    ctx.fillStyle = '#52B788';
    this.roundRect(ctx, bx1, by, bw, bh, 8);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 15px "BIZ UDGothic", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('もう一回遊ぶ', bx1 + bw * 0.5, by + 29);
    this.hitBoxes.push({ x: bx1, y: by, w: bw, h: bh, action: { type: 'RESTART_MATCH' } });

    ctx.fillStyle = '#24362F';
    this.roundRect(ctx, bx2, by, bw, bh, 8);
    ctx.fill();
    ctx.fillStyle = '#F4F1EA';
    ctx.fillText('ホーム（装備変更）', bx2 + bw * 0.5, by + 29);
    this.hitBoxes.push({ x: bx2, y: by, w: bw, h: bh, action: { type: 'RETURN_HOME' } });

    ctx.restore();
  }

  private drawWrappedText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number,
    maxLines: number
  ): void {
    let line = '';
    let lineCount = 0;
    for (const ch of text) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line.length > 0) {
        ctx.fillText(line, x, y + lineCount * lineHeight);
        line = ch;
        lineCount++;
        if (lineCount >= maxLines) return;
      } else {
        line = test;
      }
    }
    if (line && lineCount < maxLines) {
      ctx.fillText(line, x, y + lineCount * lineHeight);
    }
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
}
