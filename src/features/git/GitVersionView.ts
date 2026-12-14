import type { FakeEditor } from "@22-2/obsidian-magical-editor";
import {
	ItemView,
	Menu,
	type MarkdownFileInfo,
	type ViewStateResult,
	type WorkspaceLeaf,
} from "obsidian";
import { contentReference, readVersion, validateHash } from "src/features/git/gitClient";
import { repositoryRoot } from "src/features/git/gitRepository";
import { t } from "src/i18n";
import { GIT_VERSION_VIEW, type GitVersionSource } from "src/features/git/gitVersionOpening";
import { populateGitVersionPaneMenu } from "src/features/git/gitUi";
import type { GitFileResult } from "src/core/results";
import type MyPalettePlugin from "src/main";

export { GIT_VERSION_VIEW } from "src/features/git/gitVersionOpening";

interface VersionState {
	hash: string;
	path: string;
	preview?: boolean;
	source?: GitVersionSource;
}

function versionState(value: unknown): VersionState | undefined {
	if (!value || typeof value !== "object") return;
	const state = value as Partial<VersionState>;
	if (typeof state.hash !== "string" || typeof state.path !== "string" || !state.path) return;
	try {
		validateHash(state.hash);
	} catch {
		return;
	}
	const candidate = state.source;
	let source: GitVersionSource | undefined;
	if (candidate && typeof candidate === "object" && candidate.commit && candidate.change) {
		const { commit, change } = candidate;
		try {
			validateHash(commit.hash);
			if (
				!Array.isArray(commit.parents) ||
				!commit.parents.every((hash) => {
					validateHash(hash);
					return true;
				})
			)
				throw new Error("Invalid parents");
			if (
				typeof change.status !== "string" ||
				typeof change.path !== "string" ||
				!change.path ||
				(change.oldPath !== undefined && typeof change.oldPath !== "string")
			)
				throw new Error("Invalid change");
			const ref = contentReference(commit, change);
			if (ref.hash === state.hash && ref.path === state.path) source = { commit, change };
		} catch {
			// 古い保存状態や不正な変更情報では、表示中の内容だけを操作する。
		}
	}
	return { hash: state.hash, path: state.path, preview: state.preview === true, source };
}

export class GitVersionView extends ItemView {
	private version?: VersionState;
	private editor?: FakeEditor;
	private generation = 0;
	private bodyEl?: HTMLElement;
	private root?: string;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: MyPalettePlugin,
	) {
		super(leaf);
	}
	getViewType(): string {
		return GIT_VERSION_VIEW;
	}
	getDisplayText(): string {
		if (!this.version) return t("git.version.title");
		// タブはファイル名だけにする。パスと短縮IDは見出しに出す。
		const { path } = this.version;
		return path.slice(path.lastIndexOf("/") + 1);
	}
	getIcon(): string {
		return "file-clock";
	}
	getState(): Record<string, unknown> {
		return this.version ? { ...this.version } : {};
	}

	override onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		if (!this.version || !this.root) return;
		const { hash, path, source: original } = this.version;
		const commit = original?.commit ?? { hash, parents: [] };
		const change = original?.change ?? { status: "M", path };
		const result: GitFileResult = {
			id: `git-file:${commit.hash}:${change.path}`,
			mode: "git",
			kind: "file",
			root: this.root,
			primary: change.path,
			secondary: change.path,
			icon: "file",
			commit: {
				id: `git:${commit.hash}`,
				mode: "git",
				kind: "commit",
				primary: "",
				secondary: "",
				icon: "git-commit-horizontal",
				...commit,
			},
			change,
		};
		populateGitVersionPaneMenu(menu, this.plugin, result, Boolean(original));
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("my-palette-git-version");
		this.bodyEl = this.contentEl.createDiv("my-palette-git-version-body");
		this.refreshTitle();
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf === this.leaf) this.claimSearchTarget();
			}),
		);
		this.registerDomEvent(this.contentEl, "input", (event) => {
			const target = this.contentEl.querySelector<HTMLInputElement>(
				".cm-search input[name=search]",
			);
			if (!target || event.target !== target || event.isComposing) return;
			// CodeMirror の検索欄は keyup と change で更新するため、IME の確定入力も通知する。
			target.dispatchEvent(new Event("change", { bubbles: true }));
		});
		this.registerDomEvent(
			this.contentEl,
			"contextmenu",
			(event) => {
				if (!this.editor?.view) return;
				event.preventDefault();
				event.stopPropagation();
				const selection = this.editor.editor.getSelection();
				const menu = new Menu();
				menu.addItem((item) =>
					item
						.setTitle(t("git.copySelection"))
						.setIcon("copy")
						.setDisabled(!selection)
						.onClick(() => void navigator.clipboard.writeText(selection)),
				);
				menu.showAtMouseEvent(event);
			},
			{ capture: true },
		);
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		this.version = versionState(state);
		this.refreshTitle();
		this.root = undefined;
		await this.renderVersion();
		await super.setState(state, result);
	}

	async onClose(): Promise<void> {
		this.generation++;
		this.editor?.destroy();
		this.editor = undefined;
	}

	/**
	 * Obsidian は見出しの文字を、開いた時点の表示名で一度だけ書きます。版が決まったあとに書き直さないと、
	 * 見出しに古い表示名が残ります。見出し要素は公開型にないので、この関数だけで触ります。
	 */
	private refreshTitle(): void {
		const { titleEl } = this as unknown as { titleEl?: HTMLElement };
		const text = this.version
			? `${this.version.path} · ${this.version.hash.slice(0, 8)}`
			: t("git.version.title");
		titleEl?.setText(text);
	}

	/**
	 * Ctrl+F は workspace.activeEditor に向けて飛びます。読み取り専用の本文はフォーカスを受け取れないため、
	 * 窓を選び直すと Obsidian がこの対象を空にします。この版の窓が選ばれたときに登録し直します。
	 */
	private claimSearchTarget(): void {
		const view = this.editor?.view;
		if (!view || this.app.workspace.activeLeaf !== this.leaf) return;
		this.app.workspace.activeEditor = view as unknown as MarkdownFileInfo;
	}

	private async renderVersion(): Promise<void> {
		const generation = ++this.generation;
		const version = this.version;
		if (!version) return;
		try {
			const root = await repositoryRoot(this.app);
			if (generation !== this.generation) return;
			this.root = root;
			const text = await readVersion(root, version.hash, version.path);
			if (generation !== this.generation) return;
			if (!version.path.toLowerCase().endsWith(".md")) {
				this.replaceBody();
				this.bodyEl?.createEl("pre", { cls: "my-palette-git-content", text });
				return;
			}
			const { FakeEditor } = await import("@22-2/obsidian-magical-editor");
			if (generation !== this.generation) return;
			const editor = new FakeEditor(this.app, {
				initialContent: text,
				isReadOnly: true,
				autoFocus: false,
				hostLeaf: this.leaf,
			});
			await editor.ready;
			if (generation !== this.generation) {
				editor.destroy();
				return;
			}
			this.replaceBody();
			this.editor = editor;
			if (this.bodyEl) editor.loadToDom(this.bodyEl);
			this.claimSearchTarget();
		} catch (error) {
			if (generation !== this.generation) return;
			this.replaceBody();
			this.bodyEl?.createDiv({
				cls: "my-palette-git-message",
				text: error instanceof Error ? error.message : String(error),
			});
		}
	}

	private replaceBody(): void {
		this.editor?.destroy();
		this.editor = undefined;
		this.bodyEl?.empty();
	}
}
