# 開発

My PaletteはTypeScriptで書かれ、esbuildでバンドルされます。ソースコードは`src/`以下に機能ごとに整理されています。検索、設定、Obsidianによる除外対象ファイルの処理に関する純粋ロジックの単体テストは、それぞれのソースファイルの近くに置いています。

`src/`は層に分かれていて、下の層は上の層を import しません。上から順に、`app/`(コマンド・イベント・CLIの登録とProviderの生成)、`settings/`と`features/`、`ui/`(汎用のUI部品)、`platform/`(Obsidianの内部API・OS・CLI・外部アプリとの境界)、`core/`と`i18n/`(他の層に依存しない型と純粋なロジック、UIの文言)です。新しいファイルは、import する先のうち最も上の層か、それより上の層に置きます。依存の向きはESLintの`no-restricted-imports`で検査します。テストと、層をまたいで組み立てる`src/ui/testing/`は対象外です。

`features/`には機能ごとのディレクトリがあります。パレットの画面と結果の操作は`features/palette/`(モーダルと常駐のビューで共通の移動とオプションは`PaletteSurfaceController`)、パレット以外の検索プロバイダーと共通の検索処理は`features/search/`、監査・プロパティ・タグは`features/audit/`・`features/properties/`・`features/tags/`に置きます。ノートの移動とゴミ箱への移動は、パレット以外からも使えるように`features/move/`と`features/trash/`にまとめています。

必要な環境: Node.js、pnpm。

## コマンド

- `pnpm install`: 依存関係をインストールします。また、Gitのフック参照先を`.githooks/`に設定します。pre-commitフックは、ステージ済みファイルをoxfmtで整形します。
- `pnpm dev`: ビルドを監視モードで実行します。
- `pnpm format`: oxfmtで整形します。`pnpm format:check`は、整形されていないファイルだけを報告します。
- `pnpm lint`: ESLintとObsidianプラグイン向けルールで静的解析します。
- `pnpm test`: Vitestで単体テストを実行します。
- `pnpm test:coverage`: 単体テストを実行し、レポートを`coverage/unit/`に出力します。
- `pnpm test:coverage:e2e`: ソースマップ付きでビルドし、Playwrightのカバレッジを`coverage/e2e/`に収集してから、通常のビルドに戻します。
- `pnpm test:coverage:combined`: 2種類のカバレッジテストを実行し、結果を`coverage/combined/`にまとめます。
- `pnpm check-types`: TypeScriptの型チェックを実行します。
- `pnpm build`: 本番用バンドルを作成します。
- `pnpm e2e`: E2Eテストを実行します（詳細は下記を参照）。
- `pnpm test:e2e:smoke`: ビルドして、E2Eスモークテストだけを実行します。
- `pnpm ui:shots`: パレットと設定画面のスクリーンショットを、`UI_SHOT_DIR`の下に新しい`run-*`フォルダーを作って保存します（既定ではOSの一時フォルダー）。VS Codeのタスク「My Palette: Capture UI screenshots」から実行すると、保存先フォルダーも開きます。

整形、静的解析、型チェック、テストは個別に実行できるため、リファクタリング中も必要なものを選んで実行できます。

`esbuild.config.mjs`は`main.js`と`styles.css`を`dist/`に出力します。これらを`manifest.json`と一緒に保管庫のプラグインフォルダーへコピーし、Obsidianでプラグインを有効化または再読み込みしてください。

## アイコンと共有定数

- アイコン名は`src/core/icons.ts`の`ICONS`に定義します。見た目ではなく意味を表す名前をキーにしています。Lucideのアイコン名を直接書かず、ここにある定義を使うことで、同じ操作には常に同じアイコンを使えます。
- 複数のメニューに表示される項目や、同じ操作を表す項目は、タイトルとアイコンとともに`src/ui/menuActions.ts`の`MENU_ACTIONS`へ一度だけ定義します。`withAction`で定義をメニュー項目に適用します。`addOpenMenuItems`と`addExternalAppMenuItems`は、「開く」と「外部アプリ」の項目を決まった順序で追加します。
- IndexedDBのデータベース名は`src/platform/databaseNames.ts`に定義します。データはユーザーのブラウザープロファイルに保存されるため、名前を変更すると既存データが失われます。

## ログ

- ログは`src/core/logger.ts`の`logger`だけで出します。どの層もこれを直接importして使い、ロガーの関数をコンストラクターや引数で渡しません。`console.*`はESLintの`no-console`で禁止しています。
- `logger.error`は、操作が失敗してユーザーに影響するときに使います。IndexedDBが使えず履歴を保存できなくなったときも含みます。開発者コンソールに常に出ます。
- `logger.debug`は、調査用の経過や、続行できる失敗（ファイル単位の一時的な読み取りエラーなど）に使います。設定の「ログを表示する」（`showLog`）がオンのときだけ出ます。
- 例外は`{ error }`で包まず、最後の引数にそのまま渡します。対象のパスなどはメッセージに含めます。

## E2Eテスト

`pnpm e2e`はプラグインをビルドして一時的な保管庫にインストールし、[obsidian-e2e-toolkit](https://github.com/22-2/obsidian-e2e-toolkit)を通じてPlaywrightで実際のObsidianを操作します。テスト仕様は`e2e/`にあります。Vitestが実行するのは`src/**/*.test.ts`だけです。

- テストは`pnpx offstage-windows playwright test`経由で実行します。Windowsでは[offstage-windows](https://github.com/LippInc/offstage-windows)がテストランナーとObsidianを非表示のデスクトップで動かし、キーボードフォーカスを奪わないようにします。それ以外のプラットフォームでは、コマンドをそのまま実行します。初回実行時に、pnpx経由でCLIがダウンロードされます。
- Windowsでは、CLIラッパーが1回の実行につき1つの非表示デスクトップを共有するため、Playwrightのワーカーを1つにします。それ以外のプラットフォームでは並列ワーカーを使います。
- プラグインの読み込みだけを手早く確認するには`pnpm test:e2e:smoke`を実行します。特定の仕様だけをビルドして実行するには`pnpm e2e file-search.spec.mts`を使います。`--shard=1/2`などの追加のPlaywright引数は`pnpm e2e`に渡せます。
- `pnpm test:e2e`は、ビルドやプラグインの準備をせずにラッパー経由でテストを実行します。E2Eカバレッジでは、計測用ビルドを準備したあとに同じラッパーを使います。
- ウィンドウを表示したり、`--debug`や`--ui`などの対話モードを使ったりする場合は、スクリプトの実行前にPowerShellで`$env:OFFSTAGE = '0'`を設定します。非表示での実行に戻すには、後で`Remove-Item Env:OFFSTAGE`を実行します。非表示デスクトップのヘルパーは`pnpx offstage-windows --check`で確認できます。
- toolkitの実行にはNode.js 23以降が必要です。
- `pnpm e2e`は最初にElectronの`install.js`を実行し、初回にElectronのバイナリをダウンロードします。通常の`pnpm install`ではダウンロードされません。
- Linuxサーバーやコンテナーなど、ディスプレイのない環境では`xvfb-run -a pnpm e2e`を実行します。
- Obsidianのビルドにはtoolkitに同梱されたものを使います。別のバージョンをテストするには、`OBSIDIAN_E2E_TOOLKIT_OBSIDIAN_VERSION`を設定してから`node node_modules/obsidian-e2e-toolkit/setup.mjs`を再実行します。
- テストに失敗すると、スクリーンショットとDOMが`test-results/`のPlaywrightレポートに添付されます。
- Everything検索では、HTTPサーバーに送信したリクエストだけを検証します。プラグインがWindows形式のパスだけを受け付けるためです。

## リリース

1. `manifest.json`のバージョンと、必要なObsidianの最小バージョンを更新します。
2. 古いObsidianでも互換性のあるリリースをダウンロードできるよう、`versions.json`に`"new-plugin-version": "minimum-obsidian-version"`の形式で項目を追加します。
3. バージョン番号と完全に一致するタグ（`v`接頭辞なし）でGitHubリリースを作成します。
4. `manifest.json`、`main.js`、`styles.css`をバイナリファイルとして添付します。`manifest.json`はリポジトリのルートにも置いておきます。
5. リリースを公開します。

`minAppVersion`を手作業で変更した後、`npm version patch|minor|major`を実行すると、`manifest.json`と`package.json`のバージョンが更新され、`versions.json`にも項目が追加されます。

## コミュニティプラグイン一覧への登録

[プラグインのレビューガイドライン](https://github.com/obsidianmd/obsidian-releases/blob/master/plugin-review.md)を確認し、最初のリリースを公開してから、[obsidian-releases](https://github.com/obsidianmd/obsidian-releases)にプルリクエストを作成します。

## 参考資料

- [Obsidian API](https://github.com/obsidianmd/obsidian-api)
- 設計資料: [詳細仕様書](DETAILED_SPECIFICATION.md)
