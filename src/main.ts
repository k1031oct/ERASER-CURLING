import { SoundEngine } from './core/SoundEngine';
import { CurlingInputController } from './input/CurlingInputController';
import { installCanvasSafetyGuards, safeFrameDelta } from './render/CanvasSafety';
import { CurlingRenderer } from './render/CurlingRenderer';
import { EraserEquipmentRepository } from './repository/EraserEquipmentRepository';
import { StageEnvironmentRepository } from './repository/StageEnvironmentRepository';
import { EraserCurlingViewModel } from './viewmodel/EraserCurlingViewModel';

/**
 * ERASER CURLING（消しゴムカーリング）テスト版 エントリポイント
 * DATA_FLOW.md 準拠：MVVM + Repository / 60fps固定物理ステップ駆動
 */
function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('#game-canvas が見つかりません');
  }

  const worldCanvas = document.getElementById('world-canvas') as HTMLCanvasElement | null;
  if (worldCanvas) {
    worldCanvas.style.display = 'none';
  }

  installCanvasSafetyGuards();

  const stageRepo = new StageEnvironmentRepository();
  const equipRepo = new EraserEquipmentRepository();
  const soundEngine = new SoundEngine();
  const renderer = new CurlingRenderer(canvas);
  const viewModel = new EraserCurlingViewModel(stageRepo, equipRepo, soundEngine);

  if ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) {
    (window as unknown as { __eraserCurlingVm?: EraserCurlingViewModel }).__eraserCurlingVm = viewModel;
  }

  new CurlingInputController(canvas, renderer, viewModel);

  const blockedScrollKeys = new Set(['Tab', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  window.addEventListener(
    'keydown',
    (e) => {
      viewModel.onFirstInteraction();
      if (blockedScrollKeys.has(e.key)) {
        e.preventDefault();
      }
      viewModel.handleKeyDown(e.key);
    },
    { passive: false }
  );
  window.addEventListener('keyup', (e) => {
    viewModel.handleKeyUp(e.key);
  });

  document.addEventListener('visibilitychange', () => {
    soundEngine.setPageHidden(document.hidden);
  });

  const handleResize = (): void => {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.resize(w, h, Math.min(2.0, window.devicePixelRatio || 1));
  };
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', handleResize);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => handleResize());
    ro.observe(canvas);
  }
  handleResize();

  let prevTime = performance.now();
  const loop = (now: number): void => {
    const dt = safeFrameDelta(now, prevTime);
    prevTime = Math.max(prevTime, now);

    const uiState = viewModel.update(dt);
    renderer.render(uiState, dt);

    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

bootstrap();
