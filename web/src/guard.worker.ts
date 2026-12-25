/** Runs the model off the main thread, so checking a frame never freezes the call. */
import * as tf from '@tensorflow/tfjs';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import wasm from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url';
import wasmSimd from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url';
import wasmThreads from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url';
import { load } from 'nsfwjs/core';
import { MobileNetV2Model } from 'nsfwjs/models/mobilenet_v2';

// WebAssembly rather than WebGL: it starts in about a second where compiling shaders can
// take twenty on a weak phone, and it leaves the GPU to the video.
setWasmPaths({
  'tfjs-backend-wasm.wasm': wasm,
  'tfjs-backend-wasm-simd.wasm': wasmSimd,
  'tfjs-backend-wasm-threaded-simd.wasm': wasmThreads,
});

async function start() {
  await tf.setBackend('wasm');
  return load('MobileNetV2', { modelDefinitions: [MobileNetV2Model] });
}
const model = start();

model.then(
  () => postMessage({ ready: true }),
  (err: unknown) => postMessage({ ready: false, error: String(err) }),
);

addEventListener('message', async (e: MessageEvent<ImageData>) => {
  try {
    postMessage({ predictions: await (await model).classify(e.data) });
  } catch (err) {
    postMessage({ error: String(err) });
  }
});
