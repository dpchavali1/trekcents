// Android only: ML Kit Latin text recognition with the model bundled in the app (no download,
// no network). Other platforms report "unavailable" and the manual form is used instead.
import { Platform } from 'react-native';
import type { TextRecognizer } from './ocr';

export const nativeTextRecognizer: TextRecognizer | null =
  Platform.OS === 'android'
    ? {
        async recognizeLines(imageUri) {
          // Loaded lazily so the native module is only touched when an image is actually shared.
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { recognizeText } = require('@infinitered/react-native-mlkit-text-recognition') as typeof import('@infinitered/react-native-mlkit-text-recognition');
          const result = await recognizeText(imageUri);
          return result.blocks.flatMap((b) => b.lines.map((l) => l.text));
        },
      }
    : null;
