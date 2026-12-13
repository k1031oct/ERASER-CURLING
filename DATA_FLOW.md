# DATA_FLOW.md — "ERASER CURLING" テスト版 データフロー定義書（Source of Truth）

本書は企画仕様書（`02_企画仕様書_消しゴムカーリング_ERASER_CURLING`）およびプロジェクト憲法に基づき、**消しゴムカーリング（ERASER CURLING）** の全体アーキテクチャ・物理演算・空間パケット拡張・ゲームループのデータフロー（Source of Truth）を定義する。  
すべての実装は **MVVM + Repository パターン** および単方向データフロー（UDF）を厳守する。

---

## 1. 全体アーキテクチャとディレクトリ責務（MVVM + Repository 構成）

| レイヤー / モジュール | パス | 流用・拡張区分 | 責務および入出力データ |
| :--- | :--- | :--- | :--- |
| **Entry Point** | `src/main.ts` | 更新 | 起動・60fps 固定ステップ駆動・入力イベント配線・バックグラウンド静音 |
| `└─ View / Input Layer` | — | — | `EraserCurlingUiState` の真俯瞰 2.5D 描画とポインター／スワイプ／キー入力捕捉 |
| `   └─ CurlingRenderer` | `src/render/CurlingRenderer.ts` | 新規（共通FX流用） | 真俯瞰 2.5D 机面・ハウス円陣・消しゴム3種・ノック式ボールペン・消しカス密度レイヤー・気流スワイプ可視化・限界ロックゲージ・黒板HUD（`SeriesShell` / `TextureKit` / `ParticleFx` 流用） |
| `   └─ CurlingInputController` | `src/input/CurlingInputController.ts` | 新規 | 位置調整・アングル＆ノック圧縮ドラッグ・滑走中スワイプ気流入力・キーボード補助・UIヒットテスト |
| `   └─ SoundEngine` | `src/core/SoundEngine.ts` | 拡張 | Web Audio API 動的合成（ロック音「カチッ」、射出音「シュッ」、気流スイープ音「ブワッ」、ゴム衝突音、放課後教室アンビエント） |
| `└─ ViewModel Layer` | — | — | 画面遷移・ターン進行・圧縮ロック判定・スコアリング・AI制御の中枢 |
| `   └─ EraserCurlingViewModel` | `src/viewmodel/EraserCurlingViewModel.ts` | 新規 | HOME / PLAYING / RESULT の状態管理、ターゲット（ソロ）＆バトル（NPC / 対面2P）進行、`EraserCurlingUiState` 発行 |
| `   └─ EraserCurlingUiState` | `src/viewmodel/EraserCurlingUiState.ts` | 新規 | View が参照する単一イミュータブル状態ツリー |
| `└─ Domain / Physics Layer` | — | — | 3D剛体物理・空間パケット場・決定論的乱数 |
| `   └─ SpatialPacketGrid` | `src/core/SpatialPacketGrid.ts` | 拡張 | 既存の傷・結露・チョーク粉・陽だまりに加え、`eraserDustDensity`（消しカス密度）および `sweepWindX / sweepWindY`（スワイプ気流ベクトル場）を統合演算 |
| `   └─ PhysicsWorld` | `src/core/PhysicsWorld.ts` | 流用＋拡張 | `cannon-es` 3D 剛体ワールド、机・障害物継承、消しゴムエンティティ生成・発射・練り消し着弾吸収・静止判定・机外落下判定 |
| `   └─ PRNG` | `src/core/PRNG.ts` | 流用 | Mulberry32 シード付き疑似乱数（100均ヘタりペンのランダム横スピン・AIゆらぎ等） |
| `└─ Repository / Data Layer` | — | — | 文具カタログ・ステージ環境・選択状態の抽象化 |
| `   └─ EraserCatalog` | `src/data/EraserCatalog.ts` | 新規 | 消しゴム3種（新品MONO / ちび消しゴム / 練り消し）× 発射ペン3種（標準 / 3色 / 100均ヘタり）スペック定義 |
| `   └─ EraserEquipmentRepository` | `src/repository/EraserEquipmentRepository.ts` | 新規 | 文具カスタムの取得および `localStorage` 永続化 |
| `   └─ StageEnvironmentRepository` | `src/repository/StageEnvironmentRepository.ts` | 流用 | `StageData.ts` からシュール学園の机環境（傷・結露・チョーク粉・陽だまり）を取得 |

---

## 2. コアメカニクス別データフローツリー

### 2.1 ノック式ボールペン圧縮 ＆ 限界ロック判定（チキンレース）

| 状態 / アクション | データフロー | 処理内容 |
| :--- | :--- | :--- |
| **AIM（狙い＆位置調整）** | `CurlingInputController` → `EraserCurlingViewModel` | 発射ゾーン（ハック）内で消しゴムを左右移動、または消しゴム背後からドラッグ開始 |
| `└─ CHARGING（ノック圧縮中）` | ドラッグ距離 → 圧縮率 $C \in [0, 1.0]$ | ボールペン尾端を押し込む描画。圧縮率ゲージと限界ロックライン $C_{\text{lock}}$ を表示 |
| `   ├─ 臨界到達（`C >= C_lock`）` | `ViewModel` → `SoundEngine.playPenLockClick()` | 「カチッ」とロックフラグ作動。$F_{\text{launch}} = 0$（不発）となり、不発演出ののちターン消費 |
| `   └─ リリース（`C < C_lock`）` | `ViewModel` → `PhysicsWorld.launchEraser()` | $F_{\text{launch}} = K_{\text{spring}} \times C$ で射出。`playPenLaunchRelease()` 再生。100均ペンの場合は $\pm 15^\circ$ のランダム横スピンを付与 |

### 2.2 空間パケット拡張（消しカス・ベアリング効果 ＆ 気流スイープ）

| 物理要素 | データフロー | 処理内容 |
| :--- | :--- | :--- |
| **滑走＆消しカス生成** | `PhysicsWorld.step` → `SpatialPacketGrid.integrateEraserForces` | 消しゴムの速度減衰（運動エネルギー散逸）に応じて通過セルの `eraserDustDensity` を加算 |
| `└─ 低〜中密度（0.08 〜 0.55）` | `eraserDustDensity` → 摩擦係数 $\mu$ | **ベアリング効果**：微小な消しカスが転がり軸受けとなり、摩擦力 $\mu$ が最大 30% 低下（超滑走ゾーン） |
| `└─ 高密度（> 0.55）` | `eraserDustDensity` → 摩擦 $\mu$ ＋ トルク $\tau_z$ | **引っかかり＆偏芯スピン**：急減速と角の引っかかりによるカール（旋回）を誘発（新品MONOは角引っかかり係数大） |
| **気流スイープ（扇ぎ）** | `SIMULATING` 中のスワイプ → `SpatialPacketGrid.applyAirSweepImpulse` | スワイプ速度・方向を `sweepWindX / sweepWindY` に加算（指数減衰）。順風で減速遅延・加速、横風で軌道微調整 |
| **練り消し着弾吸収** | `EraserSpec.isStickyStopper` → `PhysicsWorld` | 速度低下または衝突時に運動エネルギーを急速減衰させ、ターゲット上の固定ストッパーとして機能 |

### 2.3 ゲームモード ＆ スコアリングフロー

| モード | ターン構成 | スコア計算・勝敗判定 |
| :--- | :--- | :--- |
| **ターゲットモード（ソロ）** | 1エンド 3投（連続投球、消しカスはエンド内で累積） | 各投（または残存ストーン）に対し $\text{Score} = \max(0, 1000 - \text{DynamicDistance(mm)} \times 10) \times \text{Bonus}$。中心から $1\text{mm}$ 以内で `Just Bonus (x2.0)`。机外落下は $0\text{pt}$ |
| **バトルモード（NPC / 対面2P）** | P1 / P2 交互に各 3投（計 6投） | 全投終了後、ハウス内自機数 $\times 500\text{pt}$ ＋ 相手機ノックアウト（机外落下）数 $\times 300\text{pt}$ の合計で勝敗決定 |
