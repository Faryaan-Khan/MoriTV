/** Guesses an age from the camera. Loaded only when someone asks for the check. */
import * as faceapi from '@vladmandic/face-api/dist/face-api.esm-nobundle.js';
import ageManifest from '@vladmandic/face-api/model/age_gender_model-weights_manifest.json';
import ageWeights from '@vladmandic/face-api/model/age_gender_model.bin?url';
import faceManifest from '@vladmandic/face-api/model/tiny_face_detector_model-weights_manifest.json';
import faceWeights from '@vladmandic/face-api/model/tiny_face_detector_model.bin?url';
import * as tf from '@tensorflow/tfjs';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import wasm from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url';
import wasmSimd from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url';
import wasmThreads from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url';

/** A face narrower than this part of the picture is too far away to judge. */
const MIN_FACE_WIDTH = 0.2;

setWasmPaths({
  'tfjs-backend-wasm.wasm': wasm,
  'tfjs-backend-wasm-simd.wasm': wasmSimd,
  'tfjs-backend-wasm-threaded-simd.wasm': wasmThreads,
});

type WeightMap = Parameters<typeof faceapi.nets.ageGenderNet.loadFromWeightMap>[0];

async function weights(url: string, manifest: { weights: object[] }[]): Promise<WeightMap> {
  const file = await fetch(url);
  if (!file.ok) throw new Error(`Could not load ${url}`);
  const specs = manifest.flatMap((group) => group.weights) as tf.io.WeightsManifestEntry[];
  // The same TensorFlow.js at run time. Only its bundled type declarations differ.
  return tf.io.decodeWeights(await file.arrayBuffer(), specs) as unknown as WeightMap;
}

/** Loads the models. The function it returns guesses one age, or null without a clear face. */
export async function loadFaceAge(): Promise<(video: HTMLVideoElement) => Promise<number | null>> {
  await tf.setBackend('wasm');
  const { tinyFaceDetector, ageGenderNet } = faceapi.nets;
  const [face, age] = await Promise.all([
    weights(faceWeights, faceManifest),
    weights(ageWeights, ageManifest),
  ]);
  tinyFaceDetector.loadFromWeightMap(face);
  ageGenderNet.loadFromWeightMap(age);
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.6 });

  return async (video) => {
    const found = await faceapi.detectAllFaces(video, options).withAgeAndGender();
    // With two faces in view, nobody can say whose age it is.
    const only = found.length === 1 ? found[0] : undefined;
    if (!only || only.detection.relativeBox.width < MIN_FACE_WIDTH) return null;
    return only.age;
  };
}
