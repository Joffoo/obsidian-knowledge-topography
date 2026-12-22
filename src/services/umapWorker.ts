import { fitFastUmap, projectIncremental } from "./fastUmap";

type WorkerRequest =
	| {
			type: "full";
			vectors: Float32Array;
			count: number;
			dim: number;
			nNeighbors: number;
			nEpochs?: number;
			seed?: number;
	  }
	| {
			type: "incremental";
			existingVectors: Float32Array;
			existingCoords: Float32Array;
			existingCount: number;
			newVectors: Float32Array;
			newCount: number;
			dim: number;
			k?: number;
			seed?: number;
	  };

interface WorkerScope {
	onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
	postMessage: (message: unknown, transfer?: Transferable[]) => void;
}

const workerSelf = self as unknown as WorkerScope;

workerSelf.onmessage = (event: MessageEvent<WorkerRequest>) => {
	const req = event.data;
	const start = typeof performance !== "undefined" ? performance.now() : Date.now();
	try {
		if (req.type === "full") {
			const coords = fitFastUmap(req.vectors, req.count, req.dim, {
				nNeighbors: req.nNeighbors,
				nEpochs: req.nEpochs,
				seed: req.seed,
				onProgress: (percent, message) => {
					workerSelf.postMessage({ type: "progress", percent, message });
				},
			});
			const elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - start;
			workerSelf.postMessage({ type: "result", mode: "full", coords, elapsedMs }, [coords.buffer]);
			return;
		}

		if (req.type === "incremental") {
			const coords = projectIncremental(
				req.existingVectors,
				req.existingCoords,
				req.existingCount,
				req.newVectors,
				req.newCount,
				req.dim,
				{
					k: req.k,
					seed: req.seed,
					onProgress: (percent, message) => {
						workerSelf.postMessage({ type: "progress", percent, message });
					},
				}
			);
			const elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - start;
			workerSelf.postMessage({ type: "result", mode: "incremental", coords, elapsedMs }, [coords.buffer]);
			return;
		}

		workerSelf.postMessage({ type: "error", message: "Unsupported worker request type." });
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : String(err);
		workerSelf.postMessage({ type: "error", message });
	}
};
