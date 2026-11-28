import type { PaletteMenu } from "src/ui/paletteMenu";

/** 区切り線を表す、並びの記録の印。 */
export const SEPARATOR = "---";

/**
 * 項目名と区切り線の並び、項目ごとのクリック処理、サブメニューの項目名を記録するだけのメニュー。
 * 項目を組み立てる関数が、何をどの順に出すかを DOM なしで確かめるために使う。
 */
export function recordingMenu() {
	/** ルートのメニューの項目名と区切り線が順に入る。 */
	const titles: string[] = [];
	const clicks = new Map<string, () => void>();
	/** サブメニューを開く項目の名前ごとの、サブメニューの項目名。 */
	const submenus = new Map<string, string[]>();
	const make = (record: string[]): PaletteMenu =>
		({
			addItem: (configure: (item: unknown) => void) => {
				let title = "";
				const item = {
					setTitle: (value: string) => {
						title = value;
						record.push(value);
						return item;
					},
					setIcon: () => item,
					setAccessKey: () => item,
					setSearchTerms: () => item,
					setSubmenu: () => {
						const children: string[] = [];
						submenus.set(title, children);
						return make(children);
					},
					onClick: (callback: () => void) => {
						clicks.set(title, callback);
						return item;
					},
				};
				configure(item);
			},
			addSeparator: () => void record.push(SEPARATOR),
		}) as unknown as PaletteMenu;
	return { menu: make(titles), titles, clicks, submenus };
}
