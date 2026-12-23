export function createDomEl<K extends keyof HTMLElementTagNameMap>(
	doc: Document,
	tag: K
): HTMLElementTagNameMap[K] {
	if (typeof doc.createEl === "function") {
		return doc.createEl(tag);
	}
	return doc.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElementTagNameMap[K];
}
