import type { PaletteMenu } from "src/ui/paletteMenu";

/**
 * 同時に1つだけ開くメニューを持つ。新しいメニューを開くと前のメニューを閉じ、
 * メニューが自分で閉じたら持つのをやめる。
 */
export class ActiveMenu {
	private menu?: PaletteMenu;

	get isOpen(): boolean {
		return this.menu !== undefined;
	}

	/** 前のメニューを閉じて、渡したメニューを開いているものとして持つ。 */
	replace(menu: PaletteMenu): PaletteMenu {
		this.menu?.close();
		this.menu = menu;
		menu.onHide(() => {
			if (this.menu === menu) this.menu = undefined;
		});
		return menu;
	}

	close(): void {
		this.menu?.close();
		this.menu = undefined;
	}
}
