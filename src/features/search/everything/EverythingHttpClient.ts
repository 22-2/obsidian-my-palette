import type { MyPaletteSettings } from "src/core/settingsModel";
import type { EverythingResult } from "src/core/results";
import type { PaletteSort } from "src/core/paletteSorting";
import { everythingHttpSortParams } from "src/features/search/everything/everythingSort";
import { logger } from "src/core/logger";
import { t } from "src/i18n";

interface EverythingHttpItem {
	type?: unknown;
	name?: unknown;
	path?: unknown;
	attributes?: unknown;
}

interface EverythingHttpResponse {
	results?: unknown;
}

declare global {
	interface Window {
		requestUrl: (request: {
			url: string;
			method?: string;
			headers?: Record<string, string>;
			throw?: boolean;
		}) => Promise<{ status: number; arrayBuffer: ArrayBuffer; text: string }>;
	}
}

export class EverythingHttpClient {
	private readonly active = new Set<AbortController>();

	cancel(): void {
		for (const controller of this.active) controller.abort();
		this.active.clear();
	}

	async search(
		query: string,
		settings: MyPaletteSettings["everything"],
		signal?: AbortSignal,
		limit = settings.maxResults,
		sort?: PaletteSort,
	): Promise<EverythingResult[]> {
		const endpoint = this.buildUrl(query, settings, limit, sort);
		if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
		logger.debug("Requesting Everything HTTP Server", endpoint.toString());

		const controller = new AbortController();
		this.active.add(controller);
		const abortFromCaller = () => controller.abort();
		signal?.addEventListener("abort", abortFromCaller, { once: true });
		const headers: Record<string, string> = { Accept: "application/json" };
		if (settings.username)
			headers.Authorization = `Basic ${btoa(`${settings.username}:${settings.password}`)}`;
		let timeoutId: number | undefined;
		const timeout = new Promise<never>(
			(_, reject) =>
				(timeoutId = window.setTimeout(
					() => reject(new Error(t("everything.error.timeout"))),
					settings.requestTimeoutMs,
				)),
		);
		try {
			const response = await Promise.race([
				window.requestUrl({
					url: endpoint.toString(),
					method: "GET",
					headers,
					throw: false,
				}),
				timeout,
			]);
			if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
			if (response.status === 401) throw new Error(t("everything.error.auth"));
			if (response.status < 200 || response.status >= 300)
				throw new Error(t("everything.error.status", { status: response.status }));
			if (response.arrayBuffer.byteLength > 2 * 1024 * 1024)
				throw new Error(t("everything.error.tooLarge"));
			return this.parseResponse(response.text);
		} catch (error) {
			if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
			throw error;
		} finally {
			if (timeoutId !== undefined) window.clearTimeout(timeoutId);
			signal?.removeEventListener("abort", abortFromCaller);
			this.active.delete(controller);
		}
	}

	private buildUrl(
		query: string,
		settings: MyPaletteSettings["everything"],
		limit: number,
		sort?: PaletteSort,
	): URL {
		let endpoint: URL;
		try {
			endpoint = new URL(settings.httpUrl);
		} catch {
			throw new Error(t("everything.error.invalidUrl"));
		}
		if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:")
			throw new Error(t("everything.error.protocol"));
		endpoint.search = "";
		endpoint.searchParams.set("search", query);
		endpoint.searchParams.set("json", "1");
		endpoint.searchParams.set("count", String(Math.min(500, Math.max(1, limit))));
		endpoint.searchParams.set("path_column", "1");
		endpoint.searchParams.set("attributes_column", "1");
		for (const [name, value] of everythingHttpSortParams(sort))
			endpoint.searchParams.set(name, value);
		return endpoint;
	}

	private parseResponse(body: string): EverythingResult[] {
		let parsed: EverythingHttpResponse;
		try {
			parsed = JSON.parse(body) as EverythingHttpResponse;
		} catch {
			throw new Error(t("everything.error.invalidJson"));
		}
		if (!Array.isArray(parsed.results)) throw new Error(t("everything.error.format"));
		return parsed.results.flatMap((raw): EverythingResult[] => {
			const item = raw as EverythingHttpItem;
			if (typeof item.name !== "string") return [];
			const parent = typeof item.path === "string" ? item.path : "";
			const absolutePath = isAbsolutePath(item.name)
				? item.name
				: joinPath(parent, item.name);
			if (!isAbsolutePath(absolutePath)) return [];
			const attributes = typeof item.attributes === "string" ? item.attributes : "";
			const kind =
				String(item.type).toLocaleLowerCase() === "folder" ||
				attributes.toUpperCase().includes("D")
					? "folder"
					: "file";
			return [
				{
					id: absolutePath.toLocaleLowerCase(),
					mode: "everything",
					primary: basename(absolutePath),
					secondary: dirname(absolutePath),
					icon: kind,
					absolutePath,
					scope: "directory",
					attributes,
					kind,
				},
			];
		});
	}
}

function isAbsolutePath(value: string): boolean {
	return /^[a-z]:[\\/]/i.test(value) || value.startsWith("\\\\");
}

function joinPath(parent: string, name: string): string {
	return parent ? `${parent.replace(/[\\/]+$/, "")}\\${name}` : name;
}

function basename(value: string): string {
	return value.slice(Math.max(value.lastIndexOf("\\"), value.lastIndexOf("/")) + 1);
}

function dirname(value: string): string {
	const index = Math.max(value.lastIndexOf("\\"), value.lastIndexOf("/"));
	return index < 0 ? "" : value.slice(0, index);
}
