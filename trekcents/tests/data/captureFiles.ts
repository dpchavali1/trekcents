// In-memory CaptureFiles for tests, with failure injection for the paths a device only hits rarely.
import { CaptureFileError, type CaptureFileFailure, type CaptureFiles } from '../../src/data/captureDrafts';

export interface FakeCaptureFiles extends CaptureFiles {
  // What the "device" holds: ref -> size and write time.
  stored: Map<string, { bytes: number; modifiedAt: number }>;
  // Sources the fake can copy: uri -> size and digest. Anything else fails as a missing file.
  sources: Map<string, { bytes: number; digest: string }>;
  failNext(code: CaptureFileFailure): void;
  failRemove: boolean;
  clock: { now: number };
}

export function fakeCaptureFiles(clock = { now: 1_000 }): FakeCaptureFiles {
  let fail: CaptureFileFailure | null = null;
  const f: FakeCaptureFiles = {
    stored: new Map(),
    sources: new Map(),
    failRemove: false,
    clock,
    failNext: (code) => { fail = code; },
    async store(captureId, sourceUri) {
      if (fail) {
        const code = fail;
        fail = null;
        throw new CaptureFileError(code); // like a full disk: nothing is left behind
      }
      const src = f.sources.get(sourceUri);
      if (!src) throw new CaptureFileError('ERROR');
      const ref = `${captureId}.jpg`;
      f.stored.set(ref, { bytes: src.bytes, modifiedAt: clock.now });
      return { ref, bytes: src.bytes, digest: src.digest };
    },
    async remove(ref) {
      if (f.failRemove) throw new Error('EBUSY');
      f.stored.delete(ref);
    },
    async list() {
      return [...f.stored].map(([ref, v]) => ({ ref, modifiedAt: v.modifiedAt }));
    },
    async exists(ref) {
      return f.stored.has(ref);
    },
    uri: (ref) => `file:///captures/${ref}`,
  };
  return f;
}
