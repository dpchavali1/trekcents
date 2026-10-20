// Pre-release audit repro (NOT committed; expected to FAIL on 3209dee).
import { nativeCaptureFiles } from '../../src/data/captureFiles';

const mockFs = new Map<string, Uint8Array>();
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0x47, 0x50, 0x53, 0, 0, 0, 0, 0]);
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...p: Array<string | { uri: string }>) { this.uri = p.map((x) => (typeof x === 'string' ? x : x.uri)).join('/').replace(/\/{2,}/g, '/').replace(/^file:\//, 'file:///'); }
    get exists() { return mockFs.has(this.uri); }
    get size() { return mockFs.get(this.uri)?.length ?? 0; }
    async bytes() { return mockFs.get(this.uri)!; }
    async copy(to: File) { mockFs.set(to.uri, mockFs.get(this.uri)!); }
    async move(to: File) { mockFs.set(to.uri, mockFs.get(this.uri)!); mockFs.delete(this.uri); }
    delete() { mockFs.delete(this.uri); }
  }
  class Directory { exists = true; constructor(..._p: unknown[]) {} create() {} }
  return { File, Directory, Paths: { document: { uri: 'file:///doc' } } };
});
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, digest: async () => new ArrayBuffer(1) }));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
  ImageManipulator: { manipulate: () => ({ renderAsync: async () => { throw new Error('java.lang.OutOfMemoryError: Failed to allocate bitmap'); } }) },
}));

test('AUDIT-2: a transient native failure (not a bad image) must be retryable (ERROR), not INVALID, which deletes the shared item for good', async () => {
  mockFs.set('file:///cache/shot.jpg', jpeg);
  await expect(nativeCaptureFiles.store('cap-00000009', 'file:///cache/shot.jpg')).rejects.toMatchObject({ code: 'ERROR' });
});
