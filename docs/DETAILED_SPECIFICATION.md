---
title: My Palette 詳細仕様書
status: approved-for-implementation
version: 0.1.0
updated: 2026-09-01
tags:
    - obsidian-plugin
    - command-palette
    - everything-search
---

# My Palette 詳細仕様書

## 1. 文書の目的

本書は、PowerToys Command Palette に着想を得た Obsidian デスクトップ専用プラグイン「My Palette」を、既存プラグインのフォークではなくフルスクラッチで実装するための詳細仕様書である。

本書に記載した内容を v0.1.0 の実装基準・受け入れ基準とする。曖昧な場合は次の優先順位で判断する。

1. 安全に検索・実行できること
2. キーボードだけで素早く操作できること
3. Obsidian 標準の見た目と操作感に沿うこと
4. 後からモードを追加できること

> [!important] 確定事項
>
> - Another Quick Switcher、Quick Switcher++ などはフォークしない。
> - Everything 連携には公式 Everything 1.5 HTTP Server Plugin の JSON API を使用する。
> - Everything の検索構文は変換せず、`search` パラメーターへそのまま渡す。
> - 通常は `127.0.0.1` のみで待ち受け、HTTP Server 側のファイルダウンロード機能は無効にする。

## 2. プロダクト定義

### 2.1 コンセプト

1つのパレット、最小限のキー操作、Home からモードへ入る明示的なモード切り替えを提供する。

### 2.2 対象環境

| 項目         | 要件                                                           |
| ------------ | -------------------------------------------------------------- |
| OS           | Windows 10 / 11                                                |
| Obsidian     | デスクトップ版のみ                                             |
| Everything   | Everything 1.5a と公式 HTTP Server Plugin が起動済みであること |
| 接続方式     | Everything HTTP Server JSON API                                |
| CPU          | x64 を第一対象とする                                           |
| ネットワーク | localhost 通信のみ。外部サービスへの接続は不要                 |

`manifest.json` の `isDesktopOnly` は `true` とする。モバイルではインストール・実行対象外とする。

### 2.3 プラグイン識別情報

| 項目            | 値                    |
| --------------- | --------------------- |
| Plugin ID       | `my-palette`          |
| Name            | `My Palette`          |
| Package name    | `obsidian-my-palette` |
| Initial version | `0.1.0`               |
| License         | MIT                   |

### 2.4 v0.1.0 のスコープ

- モーダルの Palette と右サイドバーの Sidebar palette
- Vault ファイルモード
- Obsidian コマンドモード
- Everything モード
- 最小キーバインドとパレット内キーバインド設定
- 検索履歴ではなく、最近開いた Vault ファイルの表示
- Everything HTTP Server 接続診断
- 日本語・英語のファイル名とパス

### 2.5 v0.1.0 の対象外

- モバイル対応
- Everything 1.4 専用動作
- `es.exe`、Everything SDK、ETP との接続
- HTTP Server Plugin や Everything 本体の自動ダウンロード・同梱・自動起動
- Vault 全文検索、見出しジャンプ、ブロック検索
- Web 検索、電卓、レジストリ検索
- プレビューペイン
- マウス前提のコンテキストメニュー
- AQS / Switcher++ の設定移行

## 3. 用語

| 用語       | 意味                                                   |
| ---------- | ------------------------------------------------------ |
| パレット   | 本プラグインが表示する単一のモーダル画面               |
| モード     | 入力の解釈、検索元、結果アクションの組み合わせ         |
| エイリアス | モードを呼び出す短い文字列（旧プレフィックス）         |
| クエリ     | 入力欄の検索文字列。モードの中ではエイリアスを含まない |
| Mod        | Windows では `Ctrl`                                    |
| 世代番号   | 非同期検索結果の新旧を判定する単調増加 ID              |

## 4. 起動と終了

### 4.1 Obsidian コマンド

プラグインは次のパレット起動コマンドを登録する。

| Command ID                        | 表示名                             | 動作                         |
| --------------------------------- | ---------------------------------- | ---------------------------- |
| `my-palette:open-note-list`       | `My Palette: Open note list`       | パレットをNotesモードで開く  |
| `my-palette:open-sidebar-palette` | `My Palette: Open sidebar palette` | 右サイドバーでパレットを開く |

Obsidian 標準の「ホットキー」設定から、利用者がこのコマンドにグローバルホットキーを割り当てる。プラグイン側では衝突を避けるため、グローバルホットキーを既定割り当てしない。

### 4.3 永続パレットビュー

`my-palette:open-sidebar-palette` は `ItemView` を右サイドバーへ開く。入力欄を編集したまま候補を連続して切り替えられ、通常の本文ペインは検索ビューとは別に維持する。ビューのworkspace stateには入力、固定モード、Sourceのピン状態、ピン留め時の検索元ノートを保存する。初期状態は未ピンで、現在アクティブな本文ノートを検索元とする。

既存の `PaletteView` のペインメニューからは、現在の状態を引き継いだ独立した新しい `ItemView` も作成できる。各ビューは入力と検索セッションを独立して保持し、Sourceをピン留めしている場合だけ検索元ノートも独立して保持する。

主クリックは検索ビューを閉じず、現在の本文leafへ候補を開く。未ピンの検索元ノート（link / backlink / Smart Connectionsの基準）はアクティブな本文ノートへ追従し、ノート切り替え時に再検索する。Sourceをピン留めした場合は、ピン留め時のノートを検索元として固定する。ピン留めの切り替えはフッターのSource名を右クリックして出るメニューで行い（ピン留め中だけSource名の前にピンアイコンを表示する）、Source名の通常クリックはそのノートへフォーカスを移す。

### 4.2 初期フォーカス

- コマンドから新規・既存ビューを開いたときは検索入力欄へフォーカスする。
- ワークスペース復元時は、エディターからフォーカスを奪わない。
- サイドバーの入力はビューごとに workspace state へ保存し、別の leaf の入力で上書きしない。
- IME の未確定入力中は Enter やエイリアス判定を実行しない。

### 4.3 終了条件

- `Escape`
- モーダル外側のクリック
- 結果アクションの正常完了
- Obsidian のワークスペース終了

終了時は保留中のデバウンスタイマーを解除し、実行中の HTTP リクエストを中断し、イベントリスナーを破棄する。

## 5. モード仕様

### 5.1 ナビゲーション（Home とモード）

Raycast の Root Search にならい、パレットは「Home → モード」の2段のナビゲーションスタックで動く。モードの定義（エイリアス、タイトル、アイコン、プレースホルダ）は `src/core/modes.ts` に集約する。

| エイリアス | モード          | 内部モード / Everything 範囲 |
| ---------- | --------------- | ---------------------------- |
| なし       | Files（Home）   | `file`                       |
| `>`        | Commands        | `command`                    |
| `e`        | Vault notes     | `everything` / `vault`       |
| `esdir`    | All vault files | `everything` / `directory`   |
| `o`        | Outgoing links  | `link`                       |
| `b`        | Backlinks       | `backlink`                   |
| `bk`       | Bookmarks       | `bookmark`                   |
| `sc`       | Related notes   | `smart`                      |
| `t`        | Tabs            | `tab`                        |

- Home はファイル検索を行う。`Open home` で開いたPalette と Sidebar paletteでは、すべてのモードとファイルを見出しのない一覧に並べる。テーブルビューはモードの行を出さない。
- モードはエイリアスやタイトルの前方一致で絞り込む。表示するモードとファイルは、ピン留めした項目を手動順、そのほかを最近開いた順に並べる。右クリックからピン留め、解除、上下移動ができる。履歴とピンの順番はVaultごとに保存する。
- モードの行で `Enter` / `Tab`（右クリックメニューの `Enter mode` でも可）を押すとモードに入る。入力欄は空になり、左にエイリアスのチップを出す。
- Home で入力が `エイリアス + 空白` で始まった時点で、そのモードに直接入る。残りの文字列（先頭空白を除く）を検索語にする。長いエイリアスから評価し、英字の大文字・小文字は区別しない。`es` はエイリアスではない（隠しエイリアス `es` は廃止した）。
- モードの中で `Esc`、空の入力欄での `Backspace`（キーリピートは除く）、チップのクリックのいずれかでHome に戻る。入力欄を空にし、Home で選んでいた行とスクロール位置を復元する。
- Home での `Esc` は、モーダルでは閉じ、常設ビューでは入力のクリア → フォーカスの順に動く。
- 結果の一覧にフォーカスがあるとき、数字キー 1〜9 でモードを含む表示順の上から n 番目の結果へ移動する。入力欄にフォーカスがあるあいだは、数字を通常どおり入力する。対象の行には右端に数字を小さく表示する。
- `Open run list` や `Open outgoing link list` など、モードを直接開くコマンドはそのモードから始まり、`Esc` でHome に戻れる。
- 永続ビューの状態、`Move to right sidebar` での受け渡し、前回入力の記憶は `エイリアス + 空白 + 検索語` の形で保存する。復元時は上の直接移動でモードに戻る。旧形式（`fixedMode`）の状態は開始モードとして読み込み、次の保存からエイリアス付きの入力に置き換える。
- 検索履歴はカテゴリーと検索語で保存する。復元時はHome に戻ってからエイリアス付きの入力を適用する。
- Everything 検索構文を壊さないため、検索語の内部の空白や記号は変更しない。

### 5.2 File モード

#### 検索対象

Vault 内の `TFile` を対象とする。フォルダー自体は結果に含めない。

1ファイルあたりの検索文字列は次を連結して構成する。

- 拡張子を除いたファイル名
- Vault ルートからの相対パス
- MetadataCache から取得できる aliases
- MetadataCache の inline tags と frontmatter の `tags`
- MetadataCache から取得できる先頭 H1

#### 空入力

Obsidian が保持する「最近開いたファイル」を検索候補へ渡し、`Activity` が有効な場合は最近開いた順とパレットの利用履歴を組み合わせる。存在しなくなったファイルは除外する。

#### 入力あり

- fuzzysort による fuzzy search を使用する。
- 空白で区切った語は AND 条件とし、すべての語に一致する項目だけを表示する。
- `|` で区切った条件は OR 条件とし、いずれかの条件に一致する項目を表示する。
- AND / OR 検索は File、Command、Link、Backlink、Bookmark、Smart Connections モードに適用する。Everything モードのクエリは Everything 自身の検索構文として無変換で渡す。
- 並び順は `Vault file search` 設定の `sortPriorities.blank`（空白時）または
  `sortPriorities.input`（入力時）を上から適用する。
- `@prior:asc` / `@prior:desc` は frontmatter の数値 `prior` を比較し、未設定値は最後に置く。
- `Filename prefix match` / `Filename fuzzy match` はファイル名、`Alias prefix match` / `Alias fuzzy match` は frontmatter の aliases、`Folder path match` はファイル名を除いた Vault 内の相対フォルダーパスを対象に比較する。
- `Activity` は最近開いた順位のボーナスと、IndexedDB に保存した時間減衰する利用スコアを組み合わせる。古い利用履歴は最終利用時に１回使ったものとして引き継ぐ。
- `#tag` で始まる検索はタグだけを対象とし、通常の検索語もタグに fuzzy match する。
- `Tag match` は検索に一致したタグ数を降順で比較する。
- `Match coverage` は、ファイル名・パス・個々の alias・個々の tag で一致した検索語の文字数を合計して降順で比較する。重複する値は1回だけ数え、OR 条件では合計が最大のブランチだけを使う。
- AND ブランチの全語がファイル名・パス・alias・tag のいずれかで連続一致する結果は、設定した fuzzy 系 priority より先に置く。
- 空入力では、検索語に依存する filename / alias / tag / folder path / coverage の match priorities を除外してから同じ設定を適用する。設定した priority がすべて同点の場合は Vault 内の相対パス昇順を使う。
- 最大50件を表示する。

#### 表示

- 主表示：拡張子を除いたファイル名
- 副表示：Vault ルートからの相対パス
- タグ表示：検索に一致したタグを2段目へ最大3件表示し、超過分は `+N` としてまとめる。行の tooltip に全件を表示する。
- アイコン：ファイル種別に応じた Obsidian 標準アイコン。判定不能時は `file`。

### 5.3 Command モード

#### 検索対象

現在の Obsidian で利用可能な全コマンドを対象とする。各項目はコマンド ID と表示名を保持する。

#### 並び順

- 空入力：プラグイン内に記録した最近実行コマンドを新しい順で最大20件、その後にコマンド名昇順。
- 入力あり：コマンド表示名に対する fuzzy score 降順。
- 同点の場合は最近実行した順、次に表示名昇順。
- 最大50件を表示する。

#### 表示と実行

- 主表示：コマンド表示名
- 副表示：コマンド ID
- アイコン：`terminal`
- Enter：コマンド ID を指定して Obsidian コマンドを実行する。
- 実行直前にパレットを閉じる。コマンドが新しいモーダルを開く場合のフォーカス競合を防ぐためである。

### 5.4 Everything モード

#### 検索スコープ

- `e` はVaultルート配下かつObsidianが`TFile`として認識しているファイルだけを返す。
- `e` は `userIgnoreFilters` 対象と、相対パスのいずれかの区間が `.` で始まるファイルを除外する。
- `e` は設定した拡張子だけを対象とする。既定値は `md`, `canvas`, `base`。
- `esdir`はVaultの物理ディレクトリ配下にある全ファイルを対象とし、ignore・ドットファイル・拡張子フィルターを適用しない。
- `metadataCache.getFirstLinkpathDest()`は同名リンクの解決用であるため、検索結果の存在確認には使用しない。絶対パスをVault相対パスへ変換し、`vault.getAbstractFileByPath()`で`TFile`をO(1)参照する。

#### 前提条件

- Everything 1.5a と公式 HTTP Server Plugin が起動している。
- 設定した URL、ポート、任意のユーザー名・パスワードが HTTP Server 側と一致している。
- HTTP Server は通常 `127.0.0.1` で待ち受ける。

#### 空入力

空クエリでもスコープと拡張子条件だけで検索し、設定件数まで一覧を返す。Vaultルート外は取得しない。

#### 検索開始

- 1文字以上のクエリで検索可能とする。
- 入力変更から150ms後に検索する。
- 新しい入力があれば待機中の検索を取り消す。
- 既に HTTP リクエストが実行中なら中断し、新しい世代番号で検索する。
- 古い世代番号の応答・エラーは UI に反映しない。

#### HTTP リクエスト

設定 URL に対して GET を送り、次のクエリパラメーターを付与する。

```text
http://127.0.0.1:51361/?search=<query>&json=1&count=100&path_column=1&attributes_column=1
```

実装は Electron が提供する Node.js の `http` / `https` を使用し、次を厳守する。

- `URL` / `URLSearchParams` で値をエンコードし、Everything 検索構文自体は変更しない。
- `Accept: application/json` を送る。
- 認証情報が設定されている場合は HTTP Basic 認証を使用する。
- 応答サイズは 2 MiB を上限とする。
- プラグイン側の既定タイムアウトは30秒とする。`content:` のような低速検索を考慮する。
- URL は `http:` または `https:` のみ許可する。
- ブラウザーの CORS には依存しない。

パラメーターと設定値の対応は次のとおり。

| パラメーター        | 値           | 目的                                 |
| ------------------- | ------------ | ------------------------------------ |
| `search`            | 利用者クエリ | Everything 検索構文をそのまま渡す    |
| `json`              | `1`          | JSON 応答を要求                      |
| `count`             | 既定 `100`   | 返却件数を設定値（10〜500）で制限    |
| `path_column`       | `1`          | 親ディレクトリを取得                 |
| `attributes_column` | `1`          | ファイルとフォルダーの判別情報を取得 |

#### JSON 応答の解析

- ルートの `results` 配列を読み取る。
- 各項目の `path` と `name` から絶対パスを構築する。
- `type` が `folder`、または `attributes` に `D` が含まれる場合は folder、それ以外は file とする。
- `name` が文字列でない項目、絶対パスを構築できない項目は破棄する。
- `results` が空の場合は「結果なし」とする。
- 不正な JSON または未対応形式は制御されたエラーとして表示する。

#### 表示

- 主表示：basename
- 副表示：親ディレクトリの絶対パス
- アイコン：folder または file
- 並び順：Everything HTTP Server が返した順を保持する。
- 最大表示件数：設定値。既定100、許容範囲10〜500。

## 6. 結果アクション

### 6.1 既定アクション

| モード     | Enter                 | Mod+Enter        | Mod+Shift+Enter            |
| ---------- | --------------------- | ---------------- | -------------------------- |
| File       | 現在の leaf で開く    | 新しいタブで開く | 新しい左右分割で開く       |
| Command    | コマンド実行          | 割り当てなし     | 割り当てなし               |
| Everything | ObsidianまたはVS Code | Explorer で表示  | エディターへ絶対パスを挿入 |

パレットの結果行は通常クリックで単一選択、Ctrl/Command+クリックで選択の追加・解除、Shift+クリックで範囲選択する。Enterまたはダブルクリックでアクティブな結果を開く。複数選択中の右クリックメニューは、先頭に操作できない「N items selected」の行を出し、件数は各項目の名前に含めない。メニューでは、ファイル名、Vault相対パス、絶対パスを改行区切りで一括コピーできる。Git履歴の変更ファイルでは、Obsidianリンク、この時点の内容、GitHubリンク、リポジトリ内のパスを、選んだすべてについて選んだ順に改行区切りでコピーする（コミットハッシュは同じコミットなら1行にまとまる）。この選択のメニューは、先頭の件数の行と「コピー」のサブメニューだけで、差分表示や復元など1つのファイルの版に対する操作は出さない。右クリックメニューの `Move to…`は Folder move selector を開き、選んだフォルダーへ対象のファイルをまとめて移動する。対象は保管庫に索引されたファイルだけで、フォルダーは含めない。Obsidian-excluded filesのMarkdownノート（Everythingの結果を含む）は、移動先を決めた時点でMOC挿入と同じ取り込み処理で保管庫へコピーしてから移動する。名前の衝突などで失敗したファイルがあっても残りは移動し、失敗した分をselectorに表示する。結果が保管庫のMarkdownノートのとき、右クリックメニューの `Edit properties…` は選んだノートを対象にPropertiesモードのPaletteを開く（フッターのSourceもそのノートになり、複数なら「Source: N notes」）。Markdown以外は対象から外し、Markdownノートが無ければ出さない。複数ノートのときは、いずれかのノートにあるキーを「These notes」に共有数の多い順で並べ、「2/3 notes」と出す。List型とtagsは全ノートを対象にした値のページに入る（全ノートが持つ値はチェック済みで Enter で全ノートから外し、一部だけの値は「2/3 件のノートにある」で Enter で残りのノートに付ける）。キーの右クリック「Delete property from N notes」は確認パレットで Ctrl+Enter を押して確定し、そのキーを持つノートだけを1件ずつ書き換える。書き込みの失敗は数えて通知し、残りは続ける。Text・Number・Date・Checkboxの複数ノートへの設定は未対応で案内を出す。結果の右クリックメニューは上部に絞り込み入力を持ち、メニューを開くと入力欄へフォーカスが移る。空白区切りの語がすべてタイトルに含まれる操作だけを残し（大文字小文字を区別しない）、区切り線と空のグループは隠し、一致が無ければ「No matching actions」を出す。最初の一致を選択し、↑↓で移動、Enterで実行、Escで閉じる。Home / Endで先頭・末尾の項目へ移る。メニューには入力モードと選択モードがある（selection パレットと同じ考え方）。欄があるメニューは入力モードで開き、↓ / Home / Endで選択モードに入る。選択モードでは欄が読み取り専用になり、項目名の後ろに出る1文字のアクセスキー（例: 「開く (O)」）を1打すると実行する。先頭の項目から↑を押すか欄をクリックすると入力モードへ戻る。欄がない短いメニューは、開いた直後から選択モード。アクセスキーはChromeの右クリックメニューのように、開く・コピーと、編集の入口になる名前変更（R）・プロパティ（P）・タグ（T）・MOC挿入（I）・削除（D。キーで開くのは確認パレットだけで、実行は Ctrl+Enter）に付け、移動・統合など取り消しにくい操作には付けない。同じキーの項目が同じメニューに複数あるときは、押すたびに順番にカーソルが移る（実行はEnter）。同じ操作はどのメニューでも同じキーで、割り当ては ACCESS_KEYS（src/ui/menuActions.ts）にある。ファイルの結果のメニューは、上ほど安全で下ほど取り消しにくい順に、開く / 外部アプリとパスのコピー / 編集（移動・名前変更・プロパティ・タグ・MOC挿入・ブックマーク）/ 統合と削除（削除は最後）のグループに分け、区切り線は `resultContextMenu.ts` で引く。外部アプリ（外部エディター・システムのエクスプローラー・ターミナル）とパスのコピー（ファイル名・相対パス・絶対パス。複数選択では「まとめてコピー」）は、2つ以上あれば「外部アプリ」「パスをコピー」のサブメニューに畳む（1つだけならそのまま出す）。コピーの操作は、1つの対象から何をコピーするかを `CopyOperation`（`src/ui/copyOperations.ts`）として1回定義すれば、1件を選んだときの項目と複数件を選んだときの項目の両方が出る。複数件では対象ごとの値を改行でつなぎ、同じ値は1行にまとめる。項目の名前は複数用を別に持てる（省けば同じ名前）。値は項目を選んだときに取り出すので、内容やGitHubリンクのような時間のかかる値も使え、取り出しに失敗したら何もコピーせず理由を通知する。単数用と複数用を別々に実装しない。パスは `pathClipboard.ts`、Git履歴の変更ファイルは `gitUi.ts` が定義を持つ。項目の右端に矢印を出すサブメニューは、Obsidian の Menu と同じ操作で開く。ポインターを250ms乗せるか、クリック・→・Enter・Space・アクセスキー（外部アプリは E、パスをコピーは C）で開き、→ / Enter で開いたときは最初の項目を選ぶ。別の項目へポインターを250ms乗せると閉じる。開いている間は、一番奥のサブメニューがキー（↑↓・Home / End・Enter・Space・アクセスキー）を受け、← と Esc は1段ずつ閉じる。サブメニューの項目を実行すると、メニュー全体を閉じる。サブメニューの外を押すと、メニュー全体を閉じる。絞り込み中は、サブメニューの中の操作も親の一覧に並べて検索でき（サブメニューを開く項目は隠す）、絞り込みを消すと畳んだ姿へ戻る。操作が5件未満のメニューでは欄を出さず、フォーカスも移さない（モバイルでは仮想キーボードを避けるためフォーカスを移さない）。モーダルのPaletteから開く選択画面（`Add tags…`、`Move to…`、`Rename…`）は、Paletteを閉じずに重ねて開く。プロパティの編集は重ねず、Propertiesの中の値のページで行う。キャンセルすると元のPaletteに戻り、操作が実際に反映されたときだけPaletteを閉じる。右クリックメニューの `Rename…` は、ファイルが1つなら、拡張子を除いた今の名前を全選択で入れた入力欄を開き、打った名前を新しい名前としてプレビューして、`Enter` で変更する（名前の不正・衝突は印を付けて変更しない）。複数なら Rename selector を開く。入力欄の `置換前/置換後`（最初の `/` で分ける）を、保管庫に索引されたファイルの拡張子を除いた名前へ適用し、一覧に旧名と新名をプレビューする。フォルダーとObsidian-excluded filesは対象外。名前が不正、既存のファイルと衝突（大文字小文字を区別しない）、新しい名前の重複がある行には印を付け、1件でもあると実行しない。`Enter` は案内を出すだけで、`Ctrl+Enter` で名前が変わる行をすべて `renameFile` で1件ずつ変更する。コアのBookmarksプラグインが有効なとき、保管庫のファイルを指す結果（Bookmarksモード以外）の右クリックメニューに `Add to bookmarks…` を出し、Bookmark group selectorで選んだグループ（または最上位）へまとめて追加する。同じグループに同じパスがあれば飛ばす。selectorの入力が最上位のどのグループ名とも一致しない（大文字小文字を区別しない）ときは、末尾に「New group: 入力」を出し、選ぶと最上位にグループを作ってそこへ追加する。Bookmarksモードにはフラットとツリーの2つの表示があり、オプションメニューの「表示」で選ぶ。選んだ表示は `bookmark.view`（`flat` / `tree`）として設定に保存し、すべての画面で共有する。選択肢はBookmarksモードにいるときだけオプションメニューに出し、保存されていない値や壊れた値は `flat` に戻す。フラットはグループを行にせず、すべてのブックマークを「グループ › … › 名前」の形で1つの一覧に並べる。ツリーは最上位、または入ったグループの直下の項目を、保存された順のまま並べ、グループも行にする。グループの行は件数を副題に出し、`Enter`・ダブルクリック・`→`で、同じパレットのままそのグループへ入る。入ったグループは最上位からのインデックスのパス（`PalettePage` の `bookmark-group`）で持ち、入力欄にはグループのパスを案内として出す。`Esc` と空欄での `Backspace` は、検索語と選択位置を保って1つ上へ戻る。ツリーで入力があるときは、入ったグループ以下のすべて（グループも含む）をあいまい検索し、結果は入ったグループからの相対パスで出す。グループの階層はワークスペースの保存と、サイドバーへの移動でも引き継ぐ。表示を切り替えると、グループの階層はすべて抜けて最上位の一覧に戻り、入力は残す。グループの行の右クリックは `開く` と、名前の変更・グループへの移動・削除だけを出す。中にブックマークがあるグループの削除は、巻き込まれる件数を示す確認パレットで `Ctrl+Enter` を押して実行し、空のグループは確認なしで削除する。ファイルの結果にあるMOCへの挿入などは、グループの行には出さない。ファイルを指すブックマークの行は、ファイルのフロントマターの`aliases`（なければ`alias`）を「名前 / 別名 / 別名」の形で名前の横に並べ、別名もあいまい検索の対象にする（フラットとツリーのどちらも）。Bookmarksモードは、フッターの並べ替えボタン（名前、パス、更新日時、作成日時、最近開いた順、`prior`）でファイルの行を並べ替えられる。並べ替えるのはファイルを指す行だけで、グループと検索のブックマークの行は元の位置に残し、日時などを持たない行は昇順・降順のどちらでも末尾へ置く。並べ替えはモードごとに覚え、ツリービューでグループを出入りしても保つ。ブックマークの行の右クリックには`ピン留め`（選んだ行がすべてピン留め済みなら`ピン留めを解除`、混ざっていればまだのものをピン留め）を出し、ピン留めされた行は、並べ替えのあとでも元の順序を保ったまま先頭に集め、ピンの印を付ける。ピン留めの鍵は、ファイルは`file:<パス>`、検索は`search:<クエリ>`、グループは`group:<最上位からのタイトル>`で、同じファイルは入っているグループによらず同じ鍵になる。鍵はこのプラグインのIndexedDB（`my-palette-bookmark-pins`）に保存し、コアのBookmarksのデータには書き込まない（コアのデータ形式を汚さず、同期やほかのプラグインと衝突しないため）。名前を変えたグループや、移動したグループのピン留めは引き継がない。設定の`モード`ページの`最後に見たグループから始める`（`bookmark.resumeGroup`、既定はオフ）がオンで、表示がツリーのとき、Bookmarksモードは最後に見たグループを`bookmark.lastGroup`（最上位からのグループのタイトル）として設定に保存する。保存は、検索のたびに見ているグループが前回と違うときだけ行う。モードに入った直後の最初の検索（Homeからの選択、`bk `での直接入力、`Open bookmark list`コマンド）で、タイトルをたどって見つけたグループへ1回だけ入る。入力があれば残し、`Esc`は一段上の最上位の一覧へ戻る。タイトルは各階層で最初に一致するグループを選び、途中で見つからなければ、見つかった範囲の最も深いグループから始め、1つも見つからなければ最上位から始める。パレットの復元（最近閉じたパレットの再開）で階層ごと戻すときは、この設定では入り直さない。フラットビューやオフのときは、グループを覚えない。Bookmarksモードのオプションメニューは、画面の操作として、いま見ているグループ（ツリービューで入っていなければ最上位。フラットビューも最上位）へ働く項目を出す。`ブックマークに追加`のサブメニューは、アクティブなノート、新しいノート（保存先はObsidianの新規ノートの設定に従い、`無題`で作り、重複すれば番号を付け、新しいタブで開いてモーダルのPaletteを閉じる）、開いているBase（最後に使ったタブがBaseならそれ、なければ最初のBase）が表示しているファイルを、同じグループにすでにあるパスは飛ばして追加し、追加先の名前を通知に出す。Baseの表示は公開APIにないので`obsidianInternals.ts`で読み、見つからなければ案内を出す。`グループを作成…`は名前を打つ1行の欄を開き、いま見ているグループの中にグループを作る（同じグループに大文字・小文字を区別しない同名があれば作らず、通知する）。`グループ内のファイルのパスをコピー`は、入れ子のグループの中も含めたファイルのVault相対パスを、重複なく木の順に改行区切りでコピーする。ファイルが無いグループでは出さない。グループが検索のあとに消えていたら、これらの項目は出さない。コアのBookmarksプラグインが無効なときも出さない。Bookmarksモードの結果には `Rename bookmark…`（1件のときだけ。空欄で確定するとタイトルを消し、ファイル名やクエリの表示に戻す）、`Move to bookmark group…`、`Remove from bookmarks` を出し、後の2つは選択中のブックマークすべてに適用する。ブックマークの操作のあとは結果を再検索して新しい状態を表示し、追加のときだけモーダルのPaletteを閉じる。検索結果が更新されたときは、画面外の項目を誤って操作しないよう選択を先頭項目へリセットする。

永続パレットビューではEnterまたはダブルクリック後もビューを閉じず、追跡中の本文leafの内容だけを差し替える。中クリック、右クリックメニュー、検索履歴、行の表示形式はモーダルと共通である。

通常のノートオープンでは、実際に開いたleafを `revealLeaf` で表示・ロードしてからフォーカスする。永続ビューの検索欄にはフォーカスを戻さない。中クリックの背景オープンとモーダルのArrowRightプレビューは検索欄での操作を続けられるようにする。

### 6.2 File アクション

- 現在の leaf で開く場合、既存 leaf がなければ新規 leaf を取得する。
- pinned な leaf は保護し、現在の leaf で開く操作でも pinned でない既存 leaf または新規 leaf を使用する。
- 新しいタブでは `getLeaf("tab")` 相当を使用する。
- 分割では `getLeaf("split", "vertical")` 相当を使用する。
- 開く直前に対象 `TFile` がまだ存在するか再確認する。

### 6.3 Everything アクション

#### Enterで開く

- `TFile`として認識できる通常ファイルはObsidianの現在のleafで開く。
- 現在の leaf が pinned の場合は上書きせず、移動可能な leaf または新規 leaf を使用する。
- ignore対象、ドットファイル、その他Obsidianが認識しない物理ファイルはVS Codeで開く。
- VS Codeには`code --new-window <Vaultルート> <対象ファイル>`相当の引数を同時に渡す。
- 実行直前にパスの存在を確認する。

#### Explorer で表示

- ファイル：Explorer を開き、対象ファイルを選択する。
- フォルダー：対象フォルダーを Explorer で開く。

#### エディターへパスを挿入

- アクティブな Markdown エディターが存在する場合、カーソル位置へ絶対パスを挿入する。
- Windows パスは加工せず、例 `C:\Users\name\note.pdf` の形で挿入する。
- 選択範囲がある場合は置換する。
- アクティブエディターがない場合はパレットを閉じず、インラインエラーを表示する。

## 7. キーボード操作

### 7.1 既定キー

| アクション     | 既定キー           |
| -------------- | ------------------ |
| 次の結果       | `ArrowDown`        |
| 前の結果       | `ArrowUp`          |
| 既定アクション | `Enter`            |
| 代替アクション | `Ctrl+Enter`       |
| 第3アクション  | `Ctrl+Shift+Enter` |
| 閉じる         | `Escape`           |

- 一覧末尾で次へ進むと先頭へ循環する。先頭から前へ進むと末尾へ循環する。
- 結果が0件の場合、アクションキーは何もしない。
- IME composition 中のキーイベントは選択・実行に使わない。
- `Ctrl+P` / `Ctrl+N` は既定無効とする。

### 7.2 リバインド

- パレット内アクションのキー割り当てはプラグイン設定に保存する。
- 1アクションに最大2つのキーコードを登録できる。
- 修飾キーは `Ctrl`、`Shift`、`Alt`、`Meta` を正規順で保存する。
- `Escape` は安全な脱出手段として解除不可とする。
- 同一コンテキスト内で重複する割り当ては保存不可とし、衝突先を表示する。
- 文字入力を妨げる修飾キーなしの英数字・記号単独は割り当て不可とする。

## 8. 画面仕様

### 8.1 構成

```text
┌────────────────────────────────────────────────────────────┐
│ [mode icon] [search input.................................] │
├────────────────────────────────────────────────────────────┤
│ [icon] Primary label                         [action hint] │
│        Secondary label                                    │
│ [icon] Primary label                                      │
│        Secondary label                                    │
├────────────────────────────────────────────────────────────┤
│ Files / Commands / Everything          2 results   Esc close│
└────────────────────────────────────────────────────────────┘
```

### 8.2 レイアウト

- 幅：`min(720px, calc(100vw - 32px))`
- 最大高さ：`min(70vh, 640px)`
- 結果行：最小44px
- 主表示は1行、省略記号あり。
- 副表示は1行、省略記号あり。
- 選択行は Obsidian の interactive accent 色を使用する。
- 独自の固定色を避け、Obsidian CSS 変数を使用する。

### 8.3 UI 状態

| 状態       | 結果領域                                             |
| ---------- | ---------------------------------------------------- |
| idle       | File / Commandはrecent。Everythingは空検索結果を表示 |
| debouncing | 直前の結果を維持。フッターに待機表示は不要           |
| loading    | 直前の結果を維持し、入力欄右端に spinner             |
| success    | 新しい結果を表示し先頭を選択                         |
| empty      | `No results`                                         |
| error      | アイコン、短い原因、設定を開くボタン                 |

### 8.4 アクセシビリティ

- モーダルに `role="dialog"` と説明可能なラベルを付与する。
- 結果一覧に `role="listbox"`、行に `role="option"` を付与する。
- 選択行へ `aria-selected="true"` を付与する。
- 入力欄から `aria-activedescendant` で選択行を参照する。
- マウス hover だけに依存せず、フォーカスと選択を視覚表示する。
- OS の reduced motion を尊重する。

## 9. 設定仕様

### 9.1 Everything

| 設定キー                      | 型       | 既定値                    | 制約                  |
| ----------------------------- | -------- | ------------------------- | --------------------- |
| `everything.httpUrl`          | string   | `http://127.0.0.1:51361/` | HTTP(S) URL           |
| `everything.username`         | string   | `""`                      | 任意                  |
| `everything.password`         | string   | `""`                      | 任意                  |
| `everything.maxResults`       | number   | `100`                     | 10〜500               |
| `everything.debounceMs`       | number   | `150`                     | 50〜1000              |
| `everything.requestTimeoutMs` | number   | `30000`                   | 1000〜60000           |
| `everything.vaultExtensions`  | string[] | `["md","canvas","base"]`  | Vault検索の対象拡張子 |

Everythingページには次を設ける。

- 接続: HTTP Server URL、任意のユーザー名・パスワード、接続テスト
- 検索: 最大結果件数、HTTPリクエストタイムアウト、検索デバウンス
- Vault検索: 対象拡張子。`esdir` はVault配下の全ファイルを対象とする

パスワードはプラグインのローカル `data.json` に保存されることを設定画面に明記する。

#### 接続テスト

固定クエリ `__my_palette_connection_test__` を最大1件で実行する。HTTP 2xx と正しい JSON 応答が得られれば、結果が0件でも接続成功とする。

### 9.2 Search history

検索履歴はモード共通で次の設定を持つ。

| 設定キー                   | 型      | 既定値 | 説明                 |
| -------------------------- | ------- | ------ | -------------------- |
| `searchHistory.enabled`    | boolean | `true` | 検索履歴を有効にする |
| `searchHistory.daysToKeep` | number  | `0`    | 保持日数。0は無期限  |

### 9.3 Modes（モードごとのエイリアスと有効/無効）

各モードは `modes.<id>` に `alias`（エイリアス）と `enabled`（有効/無効）を持つ。既定のエイリアスは次のとおり。

| モード                                                | 既定のエイリアス          | 既定値 |
| ----------------------------------------------------- | ------------------------- | ------ |
| `commands`（Commands）                                | `>`                       | 有効   |
| `everything`（Vault notes）                           | `e`                       | 有効   |
| `everything-all`（All vault files）                   | `esdir`                   | 有効   |
| `outlinks`、`backlinks`、`bookmarks`、`smart`、`tabs` | `o`、`b`、`bk`、`sc`、`t` | 有効   |

- 旧 `prefixes.command` と `prefixes.everything` は schema 19 で `modes.commands.alias` と `modes.everything.alias` へ移す（末尾の空白を除く）。
- 隠しエイリアス `es` は廃止した。`es` は他のモードのエイリアスに使える。
- 除外ファイルを含める指定はエイリアスではなく、オプションメニューの `Obsidian-excluded` で切り替える。フッターのスイッチとそのショートカットは無い。File検索とMOC選択画面でだけ使える。
- 連携（Integrations）を切ったモードは、Home とエイリアス入力から外れる。Modes ページでは行を薄くし、スイッチを押せなくする。
- 無効にしたモードは Home の行とエイリアス入力から外れる。エイリアスは他のモードが使えないように予約したままにする。

設定画面の Modes ページで変更する。空、空白を含む値、ほかのモードと同じ値は保存できない。`e` と `esdir` のように先頭だけが同じ値は、`エイリアス + 空白` で判定するため共存できる。使うときは前後の空白を除く。

### 9.4 Shortcuts（パレット内のホットキー）

パレットと選択画面のホットキーは `hotkeys.<操作>` に保存する（`null` は無効）。Shortcuts ページの表で記録・解除・既定値への復元を行う。各操作は使える場所（`scopes`）を持ち、場所が重なる操作どうしだけを重複として扱う。パレットを開くコマンドのホットキーは Obsidian の設定 → ホットキー で設定する。

### 9.5 Settings screen layout

設定画面は保存データの階層ではなく、利用目的で5ページに分ける。Obsidianの設定は別ウィンドウで開くため、少数の設定だけを別ページにせず、関連する補助設定を主目的のページへまとめる。

| ページ         | 内容                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `General`      | Return to Home after、検索履歴（保存、待ち時間、保持日数）、強調表示（Palette・Sidebar palette・Table palette 別）、診断 |
| `Modes`        | 全モードのエイリアスと有効/無効                                                                                          |
| `File search`  | 対象拡張子、除外フォルダ、優先度を下げるフォルダ、Obsidian-excluded files のインデックス再構築、並び順                   |
| `Shortcuts`    | パレット・選択画面のホットキーの表（絞り込み、記録、解除、既定値へ戻す）                                                 |
| `Integrations` | Everything（名前から接続・結果の設定を開く）、Smart Connections、VS Code（外部Markdownの開き方）                         |

## 10. データモデル

```ts
type PaletteMode = "file" | "command" | "everything";

interface ParsedInput {
	raw: string;
	mode: PaletteMode;
	query: string;
}

interface BaseResult {
	id: string;
	mode: PaletteMode;
	primary: string;
	secondary: string;
	icon: string;
}

interface FileResult extends BaseResult {
	mode: "file";
	vaultPath: string;
	matchedTags?: string[];
}

interface CommandResult extends BaseResult {
	mode: "command";
	commandId: string;
}

interface EverythingResult extends BaseResult {
	mode: "everything";
	absolutePath: string;
	kind: "file" | "folder";
	attributes: string;
}

interface MyPaletteSettings {
	schemaVersion: 20;
	showLog: boolean;
	home: { returnAfterSeconds: 0 | 30 | 60 | 90 };
	searchHistory: {
		enabled: boolean;
		addDelayMs: number;
		daysToKeep: number;
	};
	modes: Record<PaletteModeId, { alias: string; enabled: boolean }>;
	hotkeys: Record<HotkeyAction, PaletteHotkey | null>;
	integrations: {
		everything: { enabled: boolean };
		smartConnections: { enabled: boolean };
	};
	file: {
		sortPriorities: { blank: string[]; input: string[] };
	};
	everything: {
		httpUrl: string;
		username: string;
		password: string;
		maxResults: number;
		debounceMs: number;
		requestTimeoutMs: number;
		vaultExtensions: string[];
	};
}
```

- 設定には `schemaVersion` を必須とする。
- 未知のキーは読み込み時に無視する。
- 欠損キーは既定値で補完する。
- 型・範囲が不正な値は項目単位で既定値へ戻し、プラグイン全体のロードを失敗させない。
- 最近実行コマンドは最大20 ID。存在しない ID は表示時に除外する。
- 最近実行コマンドのIDは Vault 単位の IndexedDB に保存し、設定の `data.json` にはIDを保存しない。
- 既存の `data.json` にある最近実行コマンドIDは、初回起動時に IndexedDB へ移行する。IndexedDB が利用できない場合はIDを `data.json` の一時的なフォールバックとして保持する。
- 閉じたパレットの状態（入力、Obsidian-excluded、選択行、スクロール位置）は Obsidian の実行中だけメモリに保持する。`Open home` は、閉じてから `home.returnAfterSeconds` 秒以内なら復元し、それ以外（`0` は常に）はHome の空の状態で開く。同じモードを開くコマンドも、最後に閉じた状態が同じモードであれば、この時間内に復元する。別モードまたは時間切れの場合は空の検索から始める。モードから Esc で Home に戻ると検索語は破棄する。data.json には保存しない。
- 検索履歴は検索モード・Everything の検索範囲ごとに分類し、プレフィックスを除いた検索語、回数、最終検索日時を Vault 単位の IndexedDB へ永続化する。設定の `data.json` には履歴エントリを保存しない。
- 既存の `data.json` にある履歴エントリは、初回起動時に IndexedDB へ移行する。IndexedDB が利用できない場合は履歴を `data.json` の一時的なフォールバックとして保持し、次回起動時に再試行する。
- 検索結果リストへフォーカスが移ったときに履歴へ追加する。検索欄のblurや入力停止後の経過時間だけでは追加しない。
- 大文字小文字だけが異なる入力は同じ履歴項目として扱い、最新の表記と回数を保持する。
- 入力欄右端の「…」ボタンまたは `Ctrl+O`（設定で変更可）でオプションメニューを開く。ボタンの真下の固定位置に出し、最初の項目を選択済みにする。先頭の `Options` 見出しの下に、パネルのスイッチ（Obsidian-excluded、Mutual、Regex、Match case、All occurrences。画面に無いものは出さない）と、selectorだけ「Highlight search matches」をチェック付きで並べる（パレットには出さず、並べるものが無ければ `Options` 見出しも出さない）。Enterやクリックで切り替えてもメニューは閉じない。もう一度 `Ctrl+O` か `Esc` で閉じる。
- 入力欄右端の履歴ボタンまたは `Ctrl+R` で現在のモードの検索履歴を表示し、項目を選ぶと現在のプレフィックス付き入力へ復元する。

## 11. アーキテクチャ

### 11.1 モジュール構成

```text
src/
├── main.ts          Plugin のライフサイクルと、ストアとサービスの組み立て
├── app/             コマンド・イベント・CLI の登録、Provider の生成
├── features/        機能ごとのディレクトリ
│   ├── palette/         パレットの画面(Modal / View / Table)と結果の操作
│   ├── search/          検索 Provider(file・command・everything・bookmark など)
│   ├── tags/ properties/ audit/       タグ・プロパティ・監査の検索と操作
│   ├── merge/ move/ rename/ trash/    ノートの統合・移動・名前の変更・ゴミ箱
│   ├── moc-relateds/    MOC の Relateds の挿入と削除
│   └── ignored-notes/   Obsidian-excluded files の走査と索引
├── settings/        設定の読み込み・保存・正規化と設定画面
├── ui/              汎用の UI 部品(メニュー、モーダル、選択パネル)
├── platform/        Obsidian の内部 API・OS・CLI・外部アプリとの境界
├── core/            他の層に依存しない型と純粋なロジック(結果、モード、設定モデル、検索クエリ)
└── i18n/            UI の文言
```

依存は下の層から上の層へ向かわない。層は `core`・`i18n` < `platform` < `ui` < `settings`・`features` < `app` の順で、ESLint の `no-restricted-imports` が検査する。

### 11.2 責務

`BaseSuggestModal` は `SuggestionPanel` を組み込み、非同期検索、開閉、初期フォーカス、Home/Endのscope操作を担当する。候補の描画と選択・クリック操作は共通部品へ委譲する。

| コンポーネント                | 責務                                                                       |
| ----------------------------- | -------------------------------------------------------------------------- |
| `main.ts`                     | Pluginライフサイクル、設定ロード・保存、各ストアとサービスの組み立て       |
| `app/paletteOpener`           | モーダルと永続ビューを開く処理、モードごとの直前クエリの保持               |
| `app/registerCommands`        | Obsidianコマンドの登録と実行条件                                           |
| `app/registerEvents`          | ViewとVaultイベントの登録                                                  |
| `app/createPaletteProviders`  | Providerの生成とモードregistryの構築                                       |
| `platform/openLeaf`           | pinned状態を含む結果アクションのleaf選択規則                               |
| `PaletteHistoryControls`      | Modal / ItemView共通の検索履歴・ヘルプ操作とイベントのライフサイクル       |
| `resultContextMenu`           | Modal / ItemView共通の結果メニュー構築                                     |
| `PaletteSearchSession`        | 入力解析、Provider検索、世代番号、キャンセル、履歴コミット                 |
| `PaletteSurfaceController`    | Modal / ItemView共通のパレット内の移動、Homeの位置、スイッチと選択肢       |
| `paletteSortAvailability`     | Modal / ItemView / 表で並べ替えを出す条件と基準                            |
| `SuggestionPanel`             | Modal / ItemView共通の入力、候補行、選択、ポインター操作                   |
| `executePaletteResult`        | 結果モードごとのアクション振り分けとホスト差分の吸収                       |
| `PaletteModal`                | モーダルのライフサイクル、フォーカス、閉じる挙動                           |
| `PaletteView`                 | 永続パレットのItemView、workspace state、各部品の接続                      |
| `paletteLeafTracker`          | 永続ビューが操作する本文leafと検索元ノートの解決                           |
| `fileListRefresh`             | Vault・メタデータ変更時の検索再実行(デバウンス付き)                        |
| `ignoredNoteEntry`            | Obsidian-excluded fileのパス・frontmatterを検索用エントリへ変換            |
| `ignoredNoteScanner`          | 除外対象のVault走査と並列処理                                              |
| `ignoredNoteIndex`            | Obsidian-excluded fileエントリのキャッシュ制御とIndexedDB永続化            |
| `resultPresentation`          | 検索結果の表示形式とパスコピー対象の決定                                   |
| `inputParser`                 | プレフィックス検出とクエリ抽出。副作用なし                                 |
| Provider                      | モード別検索。UI 要素を直接操作しない                                      |
| `EverythingHttpClient`        | URL構築、認証、リクエスト中断、タイムアウト、JSON解析                      |
| `resultActions`               | モード別アクション実行                                                     |
| `settings/mergeSettings`      | 永続化データの検証と既定値の補完                                           |
| `settings/settingsStore`      | `data.json` のロード・保存と旧履歴データの移行準備                         |
| `SearchHistoryStore`          | Vault単位のIndexedDB保存、履歴の読み書き、削除、フォールバック             |
| `SearchHistoryService`        | `SearchHistoryStore` と `data.json` へのフォールバックの同期               |
| `RecentCommandStore`          | Vault単位のIndexedDB保存、最近実行コマンドの並び替え、削除、フォールバック |
| `RecentCommandService`        | `RecentCommandStore` と `data.json` へのフォールバックの同期               |
| `settings/settingTab`         | 設定 UI と入力値の反映                                                     |
| `settings/settingsHost`       | 設定画面がPluginに求める操作だけを定義したインターフェース                 |
| `IgnoredNoteIndex`            | Obsidian-excluded files を検索可能にする再構築可能なキャッシュ             |
| `workspace/external-markdown` | 外部Markdownをnative `markdown` viewへ開くworkspace state変換とleaf再利用  |

### 11.3 非同期検索フロー

```mermaid
sequenceDiagram
    participant U as User
    participant M as Palette host
    participant S as PaletteSearchSession
    participant P as Provider
    participant E as Everything HTTP Server

    U->>M: input event
    M->>S: set input
    S->>S: parse mode / increment generation
    S->>S: debounce 150ms
    S->>P: search(query, generation)
    P->>E: GET search query
    E-->>P: JSON response / HTTP status
    P-->>S: results, generation
    alt generation is current
        S-->>M: state update / render results
    else stale generation
        S->>S: discard result
    end
```

Provider は `AbortSignal` を受け取れる契約にする。File / Command は同期処理でも同じ Promise ベースのインターフェースを実装する。

## 12. エラー処理

### 12.1 HTTP エラー

| 条件                 | ユーザー表示                                                      |
| -------------------- | ----------------------------------------------------------------- |
| HTTP 2xx             | 結果または `No results`                                           |
| 401                  | `Everything HTTP authentication failed.`                          |
| 接続拒否             | `Everything HTTP Server is not running or the port is incorrect.` |
| タイムアウト         | `Everything HTTP search timed out.`                               |
| 2xx / 401 以外       | HTTP ステータスを含む短いエラー                                   |
| 不正 JSON / 形式違い | 応答形式エラー                                                    |
| 2 MiB 超過           | 応答サイズ上限エラー                                              |

### 12.2 その他

| 条件             | 挙動                                  |
| ---------------- | ------------------------------------- |
| URL 未設定・不正 | 設定を確認するエラー                  |
| Abort            | UI にエラー表示せず、新しい検索を優先 |
| 対象ファイル消失 | パレットを閉じず、行を除去して通知    |
| コマンド消失     | パレットを閉じず、一覧を再取得        |

stderr の生値やローカル絶対パスは通常 UI に全面表示しない。`showLog` が有効な場合だけ開発者コンソールへ詳細を記録する。

## 13. セキュリティとプライバシー

- 既定では `127.0.0.1` の Everything HTTP Server とのみ通信する。
- 検索結果そのものは永続化せず、検索語とファイル利用履歴だけを Vault 単位のローカル IndexedDB に保存する。
- telemetry を実装しない。
- HTTP Server 側のファイルダウンロード機能は無効を推奨する。
- LAN 公開する場合は認証とファイアウォール設定を利用者の責任で行う。
- 認証パスワードは Obsidian Vault のプラグイン `data.json` に平文保存されるため、共有 Vault では使用しない。
- 検索履歴とファイル利用履歴は Vault 識別子で分離したローカル IndexedDB に保存し、外部サービスへ送信しない。
- 検索結果パスをアクション直前に再検証する。
- Everything の検索構文は URL パラメーターとしてエンコードし、OS シェル構文としては一切解釈しない。
- プラグインは管理者権限への昇格を要求・実行しない。

## 14. 性能要件

計測環境差を考慮し、以下は通常規模の Vault（10,000ファイル以下）を基準とする。

| 操作                            | 目標                      |
| ------------------------------- | ------------------------- |
| パレット初回表示                | コマンド実行から100ms以内 |
| File / Command 結果更新         | 入力から50ms以内          |
| Everything 応答後の UI 反映     | JSON 受信完了から50ms以内 |
| 入力中のメインスレッド blocking | 1タスク16ms未満           |
| DOM に同時生成する結果行        | 最大100                   |

- MetadataCache の alias / H1 検索文字列はパレット起動時に全ファイル分を毎回再構築せず、Vault / metadata イベントで更新するキャッシュとする。
- File / Command の検索は必要なら小分けにするが、v0.1.0 では Web Worker を導入しない。
- Everything 結果件数は HTTP の `count` でも必ず制限する。

## 15. テスト仕様

### 15.1 Unit tests

最低限、次を Vitest で自動化する。

- モードの行の並び（エイリアスの完全一致・前方一致・タイトル一致）
- `エイリアス + 空白` での直接移動（`> reload`、`es report`、`esdir ext:pdf`）とスコープ判定
- HTTP URL パラメーターで検索構文と日本語が正しくエンコードされること
- Windows パスの大文字・小文字を無視した重複排除
- `attributes` による file / folder 判定
- HTTP ステータス・接続拒否・不正 JSON から UI エラーへの変換
- 世代番号が古い結果を破棄すること
- 設定の欠損補完、範囲補正、schema migration
- キーバインド衝突検出と IME composition の無視

### 15.2 Integration tests

`EverythingHttpClient` の HTTP Server を mock 化して次を確認する。

- `json=1`、`count`、`path_column=1`、`attributes_column=1` が付く。
- クエリに `content:`, `& | > < "`、日本語が含まれても検索構文が保持される。
- timeout と Abort でリクエストが停止する。
- Basic 認証と HTTP エラーを適切に処理する。
- 2 MiB 超過時に制御されたエラーとなる。

### 15.3 Manual acceptance tests

Windows 11、Everything 1.5a 実機、英数字・日本語・空白を含むパスで確認する。

1. パレットを開くと100ms程度で入力可能になる。
2. 空入力で最近開いた Vault ファイルが表示される。
3. ファイル名・パス・alias・H1 の各条件で目的ファイルを絞り込める。
4. `> ` で Commands モードへ即時切り替わり、`Esc` でHome に戻る。
5. コマンド実行後に対象コマンドが recent 上位へ移動する。
6. Home で `e` のモードに入ると、検索語が空でも既定拡張子のVaultファイル一覧が表示される。
7. `es 日本語`でignore・ドットパスを除くObsidian有効ファイルだけが表示される。
8. Home で `esdir` のモードに入ると、検索語が空でもVault物理ディレクトリ以下の全ファイルが表示される。
9. Everything の検索構文 `content:`, `ext:`, `path:`, `folder:` がそのまま機能する。
10. 通常ファイルはObsidian、ignore対象などはVaultルートと対象パスを渡してVS Codeで開く。
11. 高速連続入力しても古い検索結果へ巻き戻らない。
12. Everything HTTP Server を終了すると接続案内が出る。
13. URL または認証情報が不正でも Obsidian 自体は正常に動作し続ける。
14. 検索語に URL / shell 記号を含めても構文が壊れたり別コマンドが実行されたりしない。
15. ダーク・ライト両テーマで選択行と副表示を判別できる。
16. IME 変換確定の Enter で誤実行しない。
17. `Open sidebar palette` で右サイドバーに検索状態を保持できる。
18. 右サイドバーの主クリックで検索ビューを閉じず、本文leafだけを差し替えられる。
19. 右サイドバーをアクティブにした状態でも、本文leafへの主クリック、中クリック、右クリック操作が壊れない。
20. 右サイドバーを閉じて再表示しても入力、固定モード、検索元が復元される。

Obsidian 上での最終確認手順は次とする。

```powershell
pnpm format:check
pnpm lint
pnpm test
pnpm build
obsidian plugin:reload id=my-palette
obsidian dev:errors
obsidian dev:console level=error
obsidian dev:screenshot path=my-palette-verification.png
```

## 16. 完了条件

v0.1.0 は以下をすべて満たした時点で完成とする。

- 本書の3モードが実装されている。
- 公式 Everything HTTP Server JSON API を通じて検索している。
- 手動受け入れテストがすべて成功している。
- `pnpm format:check`、`pnpm lint`、`pnpm test`、`pnpm build` が成功している。
- Obsidian の `dev:errors` と error console に本プラグイン由来のエラーがない。
- ダーク・ライトテーマで視覚確認済みである。
- `manifest.json`、`README.md`、設定画面が実装内容と一致している。
- リリース成果物に `main.js`、`manifest.json`、`styles.css` が含まれる。

## 17. 実装順序

| Phase | 内容                                        | 出口条件                           |
| ----- | ------------------------------------------- | ---------------------------------- |
| 1     | Plugin ID、manifest、設定モデル、基本 Modal | 空のパレットを開閉できる           |
| 2     | inputParser、FileProvider、CommandProvider  | File / Command が実用可能          |
| 3     | EverythingHttpClient、EverythingProvider    | Everything 検索と3アクションが動く |
| 4     | キー設定、接続診断、エラー UI               | 設定から自己診断できる             |
| 5     | 自動テスト、実機 QA、README                 | 完了条件を満たす                   |

## 18. 将来拡張の境界

将来モードは `PaletteProvider` を追加し、プレフィックス設定と結果アクションを登録する形で拡張する。v0.1.0 の入力・結果 UI を作り直さずに次を追加可能な構造とする。

- `/` Vault 全文検索
- `=` 電卓
- `?` Web 検索
- 見出し・ブロックジャンプ
- プレビュー
- ピン留め結果

HTTP Server のホストやポートが変わっても `everything.httpUrl` の変更だけで追従できるようにする。接続方式は、別途仕様変更しない限り公式 HTTP Server JSON API を維持する。

## 19. 参考資料

- [voidtools: Everything Plugins](https://www.voidtools.com/support/everything/plugins/)
- [voidtools: Everything HTTP Server](https://www.voidtools.com/en-us/support/everything/http/)
- [voidtools: Everything Search Syntax](https://www.voidtools.com/en-us/support/everything/searching/)
- [Obsidian Developer Documentation](https://docs.obsidian.md/)
