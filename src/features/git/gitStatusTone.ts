/** Git の変更の種類。バッジの色分けに使う。 */
export type GitStatusTone = "added" | "modified" | "deleted" | "renamed";

/** name-status の先頭の文字から、Git クライアントでおなじみの色の種類を決める。 */
export function gitStatusTone(status: string): GitStatusTone | undefined {
	switch (status[0]) {
		case "A":
			return "added";
		case "M":
		case "T":
			return "modified";
		case "D":
			return "deleted";
		case "R":
		case "C":
			return "renamed";
		default:
			return undefined;
	}
}
