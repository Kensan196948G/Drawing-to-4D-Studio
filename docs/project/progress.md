# Progress — Drawing-to-4D Studio Phase 1

更新: 2026-11-18 09:15 JST / セッション開始: 2026-11-18 08:48 JST

## 1. 現在の状態

| 項目          | 状態                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------- |
| フェーズ      | **完了（MVP）**。PR #1〜#4 Merged、main CI成功、Preview配備、利用者受入済み（2026-11-18 10:46）                     |
| repo / branch | `Kensan196948G/Drawing-to-4D-Studio` / `main`                                                                       |
| 基準SHA       | `4b9c36c`（draft PR #1）                                                                                            |
| 中核エンジン  | 実装済み。単体テスト37件成功                                                                                        |
| API・DB       | 実装済み。結合テスト10件成功、DB verify PASS                                                                        |
| 設計          | OpenDesign 登録済み、lint 0/0/0。**v1.0で実装継続（2026-11-18 09:35）**                                             |
| WebUI         | **実装済み**。E2E 7件成功、画面証拠6枚                                                                              |
| CI            | テンプレート `deploy/ci/ci.yml`。`.github/workflows/**` はポリシー拒否のため人間適用待ち                            |
| Preview       | **UI配備済み**（`https://d4d.mirai-dx-platform.com`、Access保護）。ログイン後の画面操作は利用者が確認（2026-11-18） |

## 2. 完了した作業

1. 初期Assessment（環境・4ファイル・Gap・リスク）→ `00-assessment.md`
2. MVP範囲・仮定・受入条件 → `01-mvp-scope.md`
3. 計画・Round管理・検証計画 → `02-plan.md`
4. リポジトリ初期化、Node/pnpm/TypeScript/Vite/Vitest/Playwright/ESLint/Prettier
5. 中核エンジン
   - DXFパーサ（LAYER/BLOCKS/INSERT、LWPOLYLINE/POLYLINE/VERTEX、CIRCLE/ARC/TEXT/MTEXT、単位換算、Shift_JIS、bulge）
   - 工程表CSV（BOM、ヘッダ推定、Excelシリアル、全角、不良行）
   - 工種推定（レイヤ名・コード・注記・同形繰り返し、除外、辞書学習、一括確定）
   - 標高（断面注記10件の抽出・反映・検証、進行方向）
   - 3D部材（閉路＋開いた輪郭の自動補正、円、方式A）
   - タイムライン（extend/each/stack/instant、工程対応）
6. DB
   - `db/migrations/001_init.sql`（7テーブル、制約、FK）
   - Migration/Seed/Verify/Reset（`scripts/db.ts`、`scripts/seed.ts`）
   - サンプル案件 `SAMPLE-KANPEKI`（20レイヤ / 66要素 / 10工程 / 20割当 / 10標高）
7. API
   - Fastify、`/healthz`、カタログ、辞書学習、案件一覧・取得・保存
   - Zod検証、トランザクション、APP_TOKEN、CSP/セキュリティヘッダー
   - 結合テスト10件
8. 設計
   - OpenDesign プロジェクト `drawing-to-4d-studio` 作成
   - `tech-utility` / `human-approachable` のトークン取得
   - `docs/design/d4d-studio-design.html` 作成・登録（version 1）
   - `od lint` P0/P1/P2 = 0
9. 文書: README、AGENTS、DB、API、Test、Deployment、Limitations
10. Secret scan（58ファイル、検出0）、Lint、型検査、Build（Web/Standalone）

## 3. 主要な証拠

| 検証                                               | 結果                                                                                            | 日時             |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------- |
| `vitest run`                                       | 37 passed                                                                                       | 2026-11-18 09:08 |
| `vitest run --config vitest.integration.config.ts` | 10 passed                                                                                       | 2026-11-18 09:08 |
| `tsc -p ... --noEmit`（3構成）                     | 成功                                                                                            | 2026-11-18 09:10 |
| `eslint . --max-warnings=0`                        | 成功                                                                                            | 2026-11-18 09:10 |
| `scripts/db.ts seed`                               | layers=20 entities=66 rows=10 assignments=20 elevations=10                                      | 2026-11-18 09:06 |
| `scripts/db.ts verify`                             | PASS 10/10                                                                                      | 2026-11-18 09:06 |
| `node scripts/secret-scan.mjs`                     | OK 58 files                                                                                     | 2026-11-18 09:11 |
| `vite build` / `--mode standalone`                 | 成功                                                                                            | 2026-11-18 09:08 |
| `od lint`（設計）                                  | P0 0 / P1 0 / P2 0                                                                              | 2026-11-18 09:03 |
| `od artifacts create`                              | version 1, digest d3883990…                                                                     | 2026-11-18 09:04 |
| `tsx scripts/verify-mvp.ts`                        | **29/29 PASS**（API保存→再取得を含む）                                                          | 2026-11-18 09:19 |
| Preview `/healthz`                                 | 200 / db.ok=true / Access 302                                                                   | 2026-11-18 09:17 |
| `pnpm audit --prod --audit-level=high`             | 既知脆弱性なし                                                                                  | 2026-11-18 09:19 |
| `pnpm licenses list --prod`                        | 84件、コピーレフトなし                                                                          | 2026-11-18 09:19 |
| `bash scripts/restore-drill.sh`                    | PASS（cases=2 / work_types=10 / elevations=20）                                                 | 2026-11-18 09:20 |
| `pnpm deploy:preview`                              | ビルド→再起動→7/7 PASS                                                                          | 2026-11-18 09:21 |
| `pnpm test:e2e`                                    | **9 passed**（F1/F2/F3/未確定ダイアログ/Empty/Keyboard/Smoke/Screenshots/Standaloneオフライン） | 2026-11-18 10:36 |
| 画面証拠                                           | `docs/evidence/screens/01〜06.png`                                                              | 2026-11-18 09:53 |
| Preview UI配備                                     | `pnpm deploy:preview` → 7/7 PASS、originが新UIを配信                                            | 2026-11-18 09:53 |

## 4. 課題Round

| 課題                                        | Round | 仮説・原因                                                    | 対応                                              | 結果                       |
| ------------------------------------------- | ----- | ------------------------------------------------------------- | ------------------------------------------------- | -------------------------- |
| CSVヘッダ推定が「工種コード」を工種名と誤認 | 1     | 正規表現 `工種` がコード列に一致                              | コード列を除外して探索                            | 解決（10行正常）           |
| 右クリック/資格情報パス参照が承認拒否       | 1     | `~/.cloudflared` の秘密情報パスを読もうとした                 | 資格情報を読まない方針へ変更                      | 解決                       |
| 工種割当で Layer3 が未割当                  | 1     | 文字注記が別レイヤ（TEXT）にある                              | 図形内包判定で近傍注記を収集                      | 解決（045 / 65%）          |
| エプロン舗装が3D化されない                  | 1     | 輪郭が0.5m開いている                                          | 0.5mまたは周長1%以内を自動補正し警告              | 解決（29部材）             |
| 標高制約違反でSeed失敗                      | 1     | 3D対象外の0/0をCHECKが拒否                                    | `NOT enabled OR top > bottom` に変更              | 解決                       |
| ESLintがTS7非対応                           | 1     | typescript-eslint 8.73 がTS7を拒否                            | TypeScript 6.0.3 へ                               | 解決                       |
| CIワークフロー書込み拒否                    | 1     | self-evolution policy gate（DEPLOY=critical）                 | 回避せず `deploy/ci/ci.yml` にテンプレート化      | 解決（利用者が適用）       |
| DNS CNAMEが別トンネル（onegate）を指した    | 1     | `cloudflared tunnel route dns` が名前解決で既存トンネルを選択 | `--overwrite-dns` ＋ トンネルID明示で再設定       | 解決（5cf82d33へ）         |
| PostgreSQLの版を誤記（18.6と記載）          | 1     | `psql --version`（クライアント18.6）をサーバー版と混同        | `show server_version` で16.15と実測し、文書を修正 | 解決                       |
| pg_restoreがdumpを読めない                  | 1     | pg_dump 17 / pg_restore 16 / サーバー16 の混在                | サーバーと同一の16系クライアントに固定            | 解決（restore drill PASS） |

## 5. 次の一手

Phase 1 MVP の作業項目（設計承認、WebUI実装、E2E、CI適用、Preview配備、受入）はすべて完了した。
以後の候補は [`docs/limitations.md`](../limitations.md) の Backlog（未承認）。

## 5-1. PR

- PR #1: https://github.com/Kensan196948G/Drawing-to-4D-Studio/pull/1
- base: `main` / head: `auto/phase1-mvp`
- merge commit: `41f443b`（PR #1）/ `c940090`（PR #2）/ `406c462`（PR #3: 文言修正）
- CI: 各PR / main とも `quality`・`e2e` 成功
- E2E: 9件（未確定ダイアログの文言・ボタン色を追加）

## 5-2. WebUI実装（2026-11-18 09:35–09:53）

- SCR-01〜05＋DLG-01/02 を実装（`src/web/**`）
- E2E 9件（F1/F2/F3/未確定ダイアログ/Empty/Keyboard/Smoke/Screenshots/Standaloneオフライン）成功
- 画面証拠 `docs/evidence/screens/01〜06.png`
- Standalone 単一HTML（約716KB）
- Preview にUIを配備（originで新UIを配信、publicはAccess 302）

## 5-4. 利用者受入（2026-11-18 10:46 JST）

- 利用者が Cloudflare Access 経由で Preview にログインし、F1（取り込み→工種→標高→3D→4D→保存）を操作。
- 未確定レイヤの確認ダイアログ文言（修正版）について回答「1」（この文言でOK／Previewで確認できた）。
- これをもって Phase 1 MVP の利用者受入とする。

## 5-3. 承認不要で完了した追加作業（2026-11-18 09:16–09:21）

- Preview 基盤: Tunnel `drawing-to-4d`、DNS `d4d`、systemd 2 unit、専用DB `d4d_studio_preview`
- Cloudflare Access: OTP、管理者の個人アドレス / `mirai-const.co.jp`、`/healthz` のみ bypass
- 検証: `verify-mvp.ts` 29/29、`verify-preview.mjs` 7/7、restore drill PASS、API再起動 PASS
- 依存監査: 既知脆弱性なし、84件すべて寛容ライセンス
- 運用スクリプト: `deploy-preview.sh`、`restore-drill.sh`
- 文書: `docs/security.md`、`docs/project/05-ui-implementation-plan.md`、Deployment/Test/Progress 更新
- E2Eハーネス: Playwright Chromium 導入、スモーク3件成功（F1〜F3はUI実装後）

## 5-5. 再検証と不具合修正（2026-12-04）

- ブランチ `auto/quality-gate-fixes`（基準 `531954c`）。独立レビュー2件の指摘から16件を修正（`docs/test.md` §8 の R-01〜R-16）。
- 開発依存の脆弱性（`cross-spawn` critical/high）を lockfile 更新で解消。`pnpm format:check` の失敗を解消。
- 検証: 型検査・Lint・整形・単体50・結合11・E2E13・Build・Secret scan・依存監査が成功。
- 独立レビューでの追加修正 R-17〜R-22。直していない事項は `docs/limitations.md` §5（K-01〜K-10）。
- PR #12 Merged（`bec318e`、2026-12-04 13:21 UTC、`quality`/`e2e` 成功）。Preview を main から再配備し 7/7 PASS（`docs/deployment.md` §4-1）。

## 5-6. 仕様判断 K-01〜K-07 の実装（2026-12-04）

- 利用者が番号選択で全件「1（推奨）」を選択。ブランチ `auto/k-decisions` で実装（`docs/test.md` §9）。
- 検証: 単体64・結合11・E2E14 ほか全て成功。残る既知事項は `docs/limitations.md` §5 の K-08〜K-10。

## 5-7. 既知事項 K-08〜K-10 の対応（2026-12-04）

- ブランチ `auto/k08-k10`。E2E 17件ほか全て成功（`docs/test.md` §10）。`docs/limitations.md` §5 の K-01〜K-10 はすべて解決。

## 6. ブロッカー

過去の3件はすべて解消した。

- B-01（CIワークフロー適用）: 利用者が適用（`0936160`）。
- B-02（WebUI設計の承認）: 2026-11-18 に回答、受入済み（`04-approval.md`）。
- B-03（Cloudflare Access）: 設定済み（`docs/security.md` §3）。
