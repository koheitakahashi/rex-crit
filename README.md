# rex-crit

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933.svg)](https://nodejs.org/)
[![Rex](https://img.shields.io/badge/Rex-1.0.1%2B-6366f1.svg)](https://www.superlogical.com/rex)

IDE を立ち上げずに、**Rex のペイン上で GitHub PR ライクな UI を使って diff を確認し、インラインコメントを付けて AI エージェントへ直接送信できる** TUI コードレビュー拡張です（[crit](https://crit.md) の Rex ネイティブ版）。

![rex-crit demo](assets/demo.gif)

## スクリーンショット

<table>
  <tr>
    <td><strong>GitHub Dark · Split ビュー & インラインコメントスレッド</strong></td>
    <td><strong>GitHub Light · Unified ビュー</strong></td>
  </tr>
  <tr>
    <td><img src="assets/screenshot-split.png" alt="rex-crit Split Dark view with inline comment thread" /></td>
    <td><img src="assets/screenshot-light.png" alt="rex-crit Unified Light view" /></td>
  </tr>
</table>

## 主な特徴

- **ランタイム依存ゼロ**（Node.js 24+ / TypeScript のみ、高速起動）
- **24-bit TrueColor + Unicode Box-Drawing** による GitHub Dark / Light テーマ（`t` で切替）
- **Split (Side-by-Side) / Unified 切替**（`s`）、**ワードレベル diff 強調**、**軽量シンタックスハイライト**
- **インラインコメント / 範囲選択コメント / ファイルコメント / 返信 / Resolved & Viewed 進捗管理**
- **Rex エージェント連携**：`S` / `Ctrl+s` で未解決コメントを構造化 Markdown として対象 Rex ペインへ `rex api call block.event` で直接貼り付け（未指定時はクリップボードへコピー）
- **ライブ自動リフレッシュ**：隣ペインの AI エージェントがファイルを書き換えると自動で diff を更新
- **日本語全角幅対応**：コメント・コード内の日本語（CJK）や絵文字の表示幅を正確に計算

---

## セットアップ

### 1. インストール & ビルド

```sh
git clone https://github.com/koheitakahashi/rex-crit.git
cd rex-crit
npm install
npm run build

# 任意: どこからでも `rex-crit` コマンドを実行できるようにリンク
npm link
```

### 2. Rex (`~/.config/rex/init.lua`) への組み込み

補助コマンドで `lua/rex_crit.lua` をコピーし、`init.lua` 用のスニペットを確認できます。

```sh
./bin/rex-crit setup
```

`~/.config/rex/init.lua` に以下を追記し、`rex config reload` で反映します。

```lua
require("rex_crit").setup({
  -- `npm link` した場合は "rex-crit"、そうでない場合はフルパスを指定
  bin = "/path/to/rex-crit/bin/rex-crit",
  key = "ctrl+alt+cmd+c",             -- 分割ペインでトグル開閉
  float_key = "ctrl+alt+cmd+shift+c", -- フローティングレイヤーでトグル開閉
  mode = "split",                     -- "split" | "float"
  ratio = 0.55,                       -- rex-crit 側の幅割合
  view = "auto",                      -- "auto" | "split" | "unified"
  theme = "dark",                     -- "dark" | "light"
})
```

```sh
rex config check
rex config reload
```

登録される Rex アクション（Rex 1.0.1 ではユーザー定義アクションにドット `.` が使えないためアンダースコア区切り）：

| アクション名 | 内容 |
| --- | --- |
| `crit` | 現在タブの作業ディレクトリで `rex-crit` をトグル開閉（フォーカス中のペインを `--agent` として自動接続） |
| `crit_float` | フローティングレイヤー (`bounds = {0.04, 0.04, 0.92, 0.92}`) でトグル開閉 |
| `crit_branch` | カレントブランチ vs ベースブランチ (`merge-base..HEAD`) を開く |
| `crit_staged` | ステージ済み差分 (`git diff --cached`) を開く |
| `crit_pr` | PR 番号または URL を入力して GitHub PR レビューを開く |
| `crit_pick_mode` | ピッカーからレビューモード（Working / Staged / Unstaged / Branch / GitHub PR）を選んで開く |

---

## CLI の使い方

```sh
# 現在の未コミット差分（staged + unstaged + untracked）を TUI で表示
rex-crit

# 特定パスに絞り込んでレビュー
rex-crit src/tui src/diff

# 各種 diff ソース
rex-crit --staged                 # ステージ済み差分
rex-crit --unstaged               # 未ステージ + untracked
rex-crit --branch                 # ブランチ差分 (merge-base vs main/master)
rex-crit --branch --base develop  # ベースブランチ指定
rex-crit --range HEAD~3..HEAD     # コミット範囲
rex-crit --pr 123                 # GitHub PR 番号 / URL (gh CLI 使用)

# 表示オプション & Rex エージェント連携
rex-crit --split --theme dark --agent "$REX_BLOCK" --cwd /path/to/repo
rex-crit --unified --theme light

# ヘッドレスでコメント操作（AI エージェント連携向け）
rex-crit comments                 # 未解決コメント一覧
rex-crit comments --markdown      # AI エージェント向け構造化 Markdown
rex-crit comments --json --all    # JSON（解決済み含む）
rex-crit comments --crit          # crit 互換 JSON 出力
rex-crit comment src/app.ts:42 "nil チェックを追加してください"
rex-crit comment src/app.ts:42-48 "ヘルパー関数に抽出できそうです"
rex-crit comment --reply-to c_1234abcd "修正しました"
rex-crit clear                    # 現在リポジトリのレビュー状態をクリア

# デバッグ・検証用に 1 フレームだけ ANSI 出力
rex-crit render --width 140 --height 40 --split
```

---

## キーバインド

### ナビゲーション
| キー | 操作 |
| --- | --- |
| `j` / `k`, `↑` / `↓`, マウスホイール | 上下スクロール・カーソル移動 |
| `Ctrl+d` / `Ctrl+u`, `PgDn` / `PgUp` | 半ページスクロール |
| `g` / `G` | 先頭 / 末尾へ移動 |
| `h` / `l`, `←` / `→` | 左右パン（長い行の閲覧） |
| `}` / `{` | 次 / 前のファイルへジャンプ |
| `]` / `[` | 次 / 前の Hunk へジャンプ |
| `Tab` | サイドバー ⇄ Diff ペインのフォーカス切替 |
| `Enter`（サイドバー） / マウスクリック | ファイル選択・行選択 |
| `/` → `n` / `N` | インクリメンタル検索・次 / 前の候補 |
| `f` / `Ctrl+l` | 手動リフレッシュ |

### 表示・ファイル操作
| キー | 操作 |
| --- | --- |
| `s` | Split（並列）⇄ Unified（統合）切替（幅 100 桁未満は自動で Unified） |
| `b` | 左サイドバーの表示 / 非表示（幅 90 桁未満は自動収納） |
| `t` | GitHub Dark ⇄ GitHub Light テーマ切替 |
| `m` | Diff モード切替 (`working` → `staged` → `unstaged` → `branch`) |
| `v` | ファイルの Viewed 切替（進捗バーに反映） |
| `z` | ファイルの折りたたみ / 展開 |

### インラインコメント・エージェント送信
| キー | 操作 |
| --- | --- |
| `c` | カーソル行へインラインコメント追加 |
| `V` → `j`/`k` → `c` | 複数行を範囲選択してコメント追加 |
| `C` | ファイル全体コメント追加 |
| `e` | カーソル位置のコメントを編集 |
| `d` | カーソル位置のコメントを削除 |
| `R` | カーソル位置のコメントへ返信 |
| `r` | Resolved（解決済み）トグル |
| `L` | コメント一覧オーバーレイを開く |
| `S` / `Ctrl+s` | 未解決コメントを Rex エージェントペインへ送信（未指定時は `pbcopy`） |
| `?` | ヘルプオーバーレイ表示 |
| `q` / `Ctrl+c` | 終了 |

---

## レビューデータの保存先

レビューコメントと Viewed 状態は `~/.rex-crit/reviews/<repo-id>.json`（`REX_CRIT_DIR` 環境変数で変更可能）に保存されます。作業リポジトリを汚しません。

---

## 開発・テスト

```sh
npm run typecheck
npm run build
npm test
```
