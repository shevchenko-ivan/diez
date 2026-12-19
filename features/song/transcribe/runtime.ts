// The little of onnxruntime-web (MIT) this folder uses. The library itself is
// downloaded with the models (model-files.ts), not bundled with the site.
export interface Tensor { data: Float32Array; dispose(): void }
export interface Session {
  inputNames: string[];
  run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
  release(): Promise<void>;
}
export interface Ort {
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => Tensor;
  InferenceSession: { create(model: Uint8Array, options: { executionProviders: string[] }): Promise<Session> };
  env: { logLevel: string; wasm: { wasmBinary?: ArrayBufferLike; wasmPaths?: { mjs: string } } };
}
