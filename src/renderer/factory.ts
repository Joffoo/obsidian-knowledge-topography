import { mountKnowledgeMapInShadow } from "./mount";

export const RENDERER_FACTORY: (() => typeof mountKnowledgeMapInShadow) | null = null;

export function getDefaultShadowMount(): typeof mountKnowledgeMapInShadow {
	return mountKnowledgeMapInShadow;
}
