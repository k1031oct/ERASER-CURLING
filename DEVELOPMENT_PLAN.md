# DEVELOPMENT_PLAN.md — ERASER CURLING 開発計画書

企画仕様書（`02_企画仕様書_消しゴムカーリング_ERASER_CURLING`）に基づき、`FirstGamePackage`（RULER FLICK V3.4）の物理・環境・UI基盤を流用しつつ、テスト版を以下の3フェーズで実装する。

## Phase 1: エンティティ換装 & 文具カスタム
- [x] ベースリポジトリ（`k1031oct/FirstGamePackage`）取得と構造調査
- [x] `DATA_FLOW.md` / `DEVELOPMENT_PLAN.md` / `README.md` 整備
- [x] `src/data/EraserCatalog.ts` 作成（消しゴム3種 × 発射ペン3種）
- [x] `src/repository/EraserEquipmentRepository.ts` 作成（装備永続化）
- [x] `PhysicsWorld.ts` への消しゴム剛体（角丸ボックス／円柱）追加・発射・落下判定サポート

## Phase 2: SpatialPacketGrid 拡張 & 物理統合
- [x] `SpatialPacketGrid.ts` に `eraserDustDensity` レイヤーを追加（滑走時の生成・ベアリング効果最大30%摩擦低下・高密度引っかかり＆カールスピン）
- [x] `SpatialPacketGrid.ts` にスワイプ気流ベクトル場（`sweepWindX / sweepWindY`）および `applyAirSweepImpulse` を追加
- [x] 練り消しの高粘着ストッパー挙動・100均ヘタりペンのランダム横スピン（±15 deg）実装

## Phase 3: UI / サウンド / ゲームループ統合 & テスト版検証
- [x] `SoundEngine.ts` にノックロック音「カチッ」、射出音「シュッ」、気流スイープ音「ブワッ」、消しゴム衝突音を追加
- [x] `EraserCurlingViewModel.ts` / `EraserCurlingUiState.ts` 実装（ターゲットモード・バトルモード NPC/2P・AI思考・スコアリング）
- [x] `CurlingInputController.ts` 実装（位置調整・圧縮チャージ・滑走中スワイプ気流・キーボード補助）
- [x] `CurlingRenderer.ts` 実装（真俯瞰2.5D机・ハウス円陣・消しゴム＆ボールペン描画・消しカス＆気流可視化・限界ロックライン付きチャージゲージ・黒板HUD＆採点リザルト）
- [x] `src/main.ts` / `index.html` / `package.json` の接続と `npm run typecheck` / `npm run build` 検証
