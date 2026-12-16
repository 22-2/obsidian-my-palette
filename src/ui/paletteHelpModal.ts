import { App, Modal, setIcon } from "obsidian";
import { PALETTE_MODES, paletteModeAlias } from "src/core/modes";
import type { ModeSettingsMap, PaletteSurface } from "src/core/settingsModel";
import { DEFAULT_HOTKEYS, formatHotkey, type PaletteHotkeys } from "src/core/hotkeys";
import { ICONS } from "src/core/icons";
import { t } from "src/i18n";

/** 入力欄のプレースホルダーに詰め込まず、見つけやすい構文の案内を表示する。 */
export class PaletteHelpModal extends Modal {
	constructor(
		app: App,
		private readonly modes: ModeSettingsMap,
		private readonly surface: PaletteSurface = "palette",
		private readonly hotkeys: PaletteHotkeys = DEFAULT_HOTKEYS,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("my-palette-help-modal");
		this.contentEl.empty();
		this.titleEl.setText(t("help.title"));

		const enterMode = this.hotkeys.enterMode ? formatHotkey(this.hotkeys.enterMode) : undefined;
		const intro = this.contentEl.createDiv("my-palette-help-modal__intro");
		intro.setText(t("help.intro"));

		const modeSection = this.contentEl.createDiv("my-palette-help-modal__section");
		modeSection.createEl("h3", { text: t("help.modes") });
		const modeRows = PALETTE_MODES.filter(({ id }) => this.modes[id].enabled).map(
			(mode): [string, string, string] => [
				paletteModeAlias(mode.id, this.modes),
				mode.title,
				mode.subtitle,
			],
		);
		for (const [prefix, name, description] of modeRows) {
			const row = modeSection.createDiv("my-palette-help-modal__row");
			row.createEl("code", { text: prefix });
			row.createSpan({ cls: "my-palette-help-modal__name", text: name });
			row.createSpan({ cls: "my-palette-help-modal__description", text: description });
		}
		if (this.modes.notes.enabled) {
			const notes = this.contentEl.createDiv("my-palette-help-modal__section");
			notes.createEl("h3", { text: t("help.noteSearch") });
			for (const [syntax, description] of [
				["[key]", t("help.noteSearch.propertyKey")],
				["[key:value]", t("help.noteSearch.propertyValue")],
				['[key:"value"]', t("help.noteSearch.propertyExact")],
				["![key]", t("help.noteSearch.propertyMissing")],
			]) {
				const row = notes.createDiv("my-palette-help-modal__row");
				row.createEl("code", { text: syntax });
				row.createSpan({ cls: "my-palette-help-modal__description", text: description });
			}
		}
		if (this.modes.git.enabled) {
			const git = this.contentEl.createDiv("my-palette-help-modal__section");
			git.createEl("h3", { text: t("help.gitSearch") });
			for (const [syntax, description] of [
				["message:", t("help.gitSearch.message")],
				["author:", t("help.gitSearch.author")],
				["commit:", t("help.gitSearch.commit")],
				["after: / before:", t("help.gitSearch.date")],
				["file:", t("help.gitSearch.file")],
				["change:", t("help.gitSearch.change")],
			]) {
				const row = git.createDiv("my-palette-help-modal__row");
				row.createEl("code", { text: syntax });
				row.createSpan({ cls: "my-palette-help-modal__description", text: description });
			}
		}

		const actions = this.contentEl.createDiv("my-palette-help-modal__section");
		actions.createEl("h3", { text: t("help.actions") });
		const actionRows: Array<[string, string]> = [
			[t("help.row.enter"), t("help.row.enterDescription")],
			["↑ / ↓", t("help.row.arrows")],
			["Shift+↑ / Shift+↓", t("help.row.shiftArrows")],
			["Ctrl+↑ / Ctrl+↓", t("help.row.ctrlArrows")],
			...(this.surface === "palette"
				? ([
						[formatHotkey(this.hotkeys.preview), t("help.row.preview")],
						["Home / End", t("help.row.homeEnd")],
						["1〜9", t("help.row.digits")],
						["Ctrl+Home / Ctrl+End", t("help.row.ctrlHomeEnd")],
					] satisfies Array<[string, string]>)
				: []),
			[
				this.hotkeys.hidePreview
					? t("help.row.holdKey", { key: formatHotkey(this.hotkeys.hidePreview) })
					: t("hotkey.disabled"),
				t("help.row.fade"),
			],
			[t("help.row.click"), t("help.row.clickDescription")],
			[t("help.row.shiftClick"), t("help.row.shiftClickDescription")],
			[t("help.row.middleClick"), t("help.row.middleClickDescription")],
			[t("help.row.rightClick"), t("help.row.rightClickDescription")],
			...(this.hotkeys.contextMenu
				? ([
						[
							formatHotkey(this.hotkeys.contextMenu),
							t("help.row.contextMenuDescription"),
						],
					] satisfies Array<[string, string]>)
				: []),
			...(this.hotkeys.optionsMenu
				? ([
						[formatHotkey(this.hotkeys.optionsMenu), t("help.row.optionsDescription")],
					] satisfies Array<[string, string]>)
				: []),
			...(this.hotkeys.sortMenu
				? ([
						[formatHotkey(this.hotkeys.sortMenu), t("help.row.sortMenuDescription")],
					] satisfies Array<[string, string]>)
				: []),
			[formatHotkey(this.hotkeys.history), t("help.row.historyDescription")],
			[
				t("help.row.modeEnterKeys", {
					keys: enterMode ? `Enter / ${enterMode}` : "Enter",
				}),
				t("help.row.modeEnterDescription"),
			],
			[t("help.row.escBackKeys"), t("help.row.escBackDescription")],
			["Esc", this.surface === "palette" ? t("help.row.escHome") : t("help.row.escSelector")],
		];
		for (const [gesture, description] of actionRows) {
			const row = actions.createDiv("my-palette-help-modal__row");
			row.createEl("code", { text: gesture });
			row.createSpan({ cls: "my-palette-help-modal__description", text: description });
		}

		const note = this.contentEl.createDiv("my-palette-help-modal__note");
		const icon = note.createSpan("my-palette-help-modal__note-icon");
		setIcon(icon, ICONS.info);
		note.createSpan({ text: t("help.note") });
	}
}
