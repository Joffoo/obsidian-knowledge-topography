import { mountKnowledgeMap } from "./app2d";
import { buildMapDomElements, decodeBootstrapData, mountKnowledgeMapInShadow } from "./mount";
import { CompactBootstrapData, RendererBootstrapData } from "./types";

const g = window as unknown as {
	__KM_BOOTSTRAP__?: RendererBootstrapData | CompactBootstrapData;
	__KM_MOUNT_IN_SHADOW__?: typeof mountKnowledgeMapInShadow;
};

g.__KM_MOUNT_IN_SHADOW__ = mountKnowledgeMapInShadow;

function boot(): void {
	const raw = g.__KM_BOOTSTRAP__;
	if (!raw) return;
	const data = decodeBootstrapData(raw);
	if (!document.getElementById("main-stage")) {
		document.body.replaceChildren(...buildMapDomElements(document, data));
	}
	mountKnowledgeMap(document.body, data, {
		onOpenNote: (url: string) => {
			window.location.href = url;
		},
	});
}

if (g.__KM_BOOTSTRAP__) {
	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", boot, { once: true });
	} else {
		boot();
	}
}

export { mountKnowledgeMapInShadow };
