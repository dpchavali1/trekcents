// On-device text recognition, no network and no upload:
//  - Android: ML Kit Latin recognition with the model bundled in the app.
//  - iOS: Apple Vision (VNRecognizeTextRequest, .accurate, language correction) through the local
//    `MoniSplitShare` Expo module (`recognizeText`).
// Anywhere else (web, Expo Go, an iOS build without the module) the recognizer is null and the
// manual form is used instead.
import { Platform } from 'react-native';
import type { RecognizedLine, TextRecognizer } from './ocr';

interface NativeVision {
  recognizeText?: (uri: string) => Promise<RecognizedLine[]>;
}

function iosRecognizer(): TextRecognizer | null {
  try {
    // Lazy so Expo Go / jest simply get no iOS recognizer.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
    const native = requireOptionalNativeModule<NativeVision>('MoniSplitShare');
    if (!native || typeof native.recognizeText !== 'function') return null; // older build without OCR
    const recognize = native.recognizeText.bind(native);
    const layout = async (imageUri: string): Promise<RecognizedLine[]> =>
      (await recognize(imageUri)).filter((l) => l && typeof l.text === 'string');
    return {
      recognizeLines: async (imageUri) => (await layout(imageUri)).map((l) => l.text),
      recognizeLayout: layout,
    };
  } catch {
    return null;
  }
}

function androidRecognizer(): TextRecognizer {
  const read = async (imageUri: string) => {
    // Loaded lazily so the native module is only touched when an image is actually shared.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { recognizeText } = require('@infinitered/react-native-mlkit-text-recognition') as typeof import('@infinitered/react-native-mlkit-text-recognition');
    return recognizeText(imageUri);
  };
  return {
    async recognizeLines(imageUri) {
      const result = await read(imageUri);
      return result.blocks.flatMap((b) => b.lines.map((l) => l.text));
    },
    async recognizeLayout(imageUri) {
      const result = await read(imageUri);
      return result.blocks.flatMap((b) => b.lines.map((l) => ({
        text: l.text,
        left: l.frame.left,
        top: l.frame.top,
        width: Math.max(0, l.frame.right - l.frame.left),
        height: Math.max(0, l.frame.bottom - l.frame.top),
      })));
    },
  };
}

export const nativeTextRecognizer: TextRecognizer | null =
  Platform.OS === 'android' ? androidRecognizer() : Platform.OS === 'ios' ? iosRecognizer() : null;
