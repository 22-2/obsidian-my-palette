import { Notice, type App, type TFile } from "obsidian";
import type { PaletteResult } from "src/core/results";
import { collectVaultFiles } from "src/features/palette/actions/resultFile";
import { getRecentCanvas, type CanvasInternals } from "src/platform/obsidianInternals";
import type { PaletteMenu } from "src/ui/paletteMenu";
import { MENU_ACTIONS, withAction } from "src/ui/menuActions";
import { t } from "src/i18n";

/** 横に並べるカードどうしの間隔。キャンバス座標。 */
const CARD_GAP = 30;

/**
 * 画面の中央を起点に、ファイルのカードを左から右へ並べて置く。
 * Why: 複数のカードを同じ位置に置くと重なって見えなくなるので、置いたカードの幅の分だけずらす。
 */
export function insertFilesIntoCanvas(canvas: CanvasInternals, files: readonly TFile[]): void {
	const center = canvas.posCenter();
	let x = center.x;
	for (const file of files) {
		const card = canvas.createFileNode({ file, pos: { x, y: center.y } });
		x += card.width + CARD_GAP;
	}
}

/**
 * 選んだファイルを、いま開いているキャンバスにカードとして挿入する操作を1つ加える。
 * キャンバスが開かれていないとき、またはファイルに解決できる結果がないときは何も加えない。
 * `onSelected` は挿入の前に実行する。モーダルのパレットを閉じて、キャンバスに戻すため。
 */
export function addCanvasInsertMenuItem(
	app: App,
	menu: PaletteMenu,
	results: readonly PaletteResult[],
	onSelected?: () => void,
): void {
	if (!getRecentCanvas(app)) return;
	const files = collectVaultFiles(app, results);
	if (files.length === 0) return;
	menu.addItem((item) =>
		withAction(item, MENU_ACTIONS.insertIntoCanvas).onClick(() => {
			onSelected?.();
			// Why: メニューを開いてから押すまでにキャンバスを閉じることもあるので、押した時点で取り直す。
			const canvas = getRecentCanvas(app);
			if (!canvas) {
				new Notice(t("canvas.notice.noCanvas"));
				return;
			}
			insertFilesIntoCanvas(canvas, files);
		}),
	);
}
