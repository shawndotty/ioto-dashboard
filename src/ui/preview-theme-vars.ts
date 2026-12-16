export const HEADING_COLOR_VARS = [
	"--h1-color",
	"--h2-color",
	"--h3-color",
	"--h4-color",
	"--h5-color",
	"--h6-color",
] as const;

export type CssPropertyReader = Pick<CSSStyleDeclaration, "getPropertyValue">;

export function readHeadingColorVars(
	scope: CssPropertyReader,
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const name of HEADING_COLOR_VARS) {
		out[name] = scope.getPropertyValue(name).trim();
	}
	return out;
}

export function syncHeadingColorVars(target: HTMLElement): void {
	const doc = target.ownerDocument;
	const scope = doc.querySelector<HTMLElement>(".app-container") ?? doc.body;
	const view = doc.defaultView;
	if (!view || !scope) {
		return;
	}
	target.setCssProps(readHeadingColorVars(view.getComputedStyle(scope)));
}
