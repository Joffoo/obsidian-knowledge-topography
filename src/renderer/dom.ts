export function createDomEl<K extends keyof HTMLElementTagNameMap>(
	doc: Document,
	tag: K
): HTMLElementTagNameMap[K] {
	const maybeDoc = doc as Document & { createEl?: (t: string) => HTMLElement };
	if (typeof maybeDoc.createEl === "function") {
		return maybeDoc.createEl(tag) as HTMLElementTagNameMap[K];
	}
	return doc.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElementTagNameMap[K];
}
