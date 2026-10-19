import { nativeCaptureFiles } from '../../src/data/captureFiles';

// An in-memory file system: path -> bytes. `jpegWithExif` stands in for a geotagged photo.
const mockFs = new Map<string, Uint8Array>();
const jpegWithExif = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0x47, 0x50, 0x53, 0, 0, 0, 0, 0]); // "GPS" in the EXIF segment
const mockJpegClean = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const mockSaved: string[] = [];

jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: Array<string | { uri: string }>) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/').replace(/\/{2,}/g, '/').replace(/^file:\//, 'file:///');
    }
    get exists() { return mockFs.has(this.uri); }
    get size() { return mockFs.get(this.uri)?.length ?? 0; }
    get name() { return this.uri.split('/').pop()!; }
    async bytes() { return mockFs.get(this.uri)!; }
    async copy(to: File) { mockFs.set(to.uri, mockFs.get(this.uri)!); }
    async move(to: File) { mockFs.set(to.uri, mockFs.get(this.uri)!); mockFs.delete(this.uri); }
    delete() { mockFs.delete(this.uri); }
  }
  class Directory {
    uri: string;
    exists = true;
    constructor(...parts: Array<string | { uri: string }>) { this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/'); }
    create() {}
  }
  return { File, Directory, Paths: { document: { uri: 'file:///doc' }, cache: { uri: 'file:///cache' } } };
});
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, digest: async (_a: string, b: Uint8Array) => Uint8Array.from([b.length]).buffer }));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
  ImageManipulator: {
    manipulate: () => ({
      renderAsync: async () => ({
        width: 100, height: 100,
        saveAsync: async () => { const uri = 'file:///cache/out.jpg'; mockFs.set(uri, mockJpegClean); mockSaved.push(uri); return { uri }; },
      }),
    }),
  },
}));

beforeEach(() => { mockFs.clear(); mockSaved.length = 0; });

test('the kept image is a re-encoded copy without the sender metadata; the digest is of the original bytes', async () => {
  mockFs.set('file:///cache/shot.jpg', jpegWithExif);
  const r = await nativeCaptureFiles.store('cap-00000001', 'file:///cache/shot.jpg');
  expect(r.ref).toBe('cap-00000001.jpg');
  expect(mockFs.get('file:///doc/captures/cap-00000001.jpg')).toEqual(mockJpegClean);
  expect(r.bytes).toBe(mockJpegClean.length);
  expect(r.digest).toBe(Buffer.from(Uint8Array.from([jpegWithExif.length]).buffer).toString('hex')); // original length, not the clean one's
  // No unstripped copy is left behind in the captures folder.
  expect([...mockFs.keys()].filter((k) => k.includes('/captures/') && k.endsWith('.part'))).toEqual([]);
});

test('an image that cannot be decoded is refused rather than kept as is', async () => {
  mockFs.set('file:///cache/bad.jpg', jpegWithExif);
  jest.requireMock('expo-image-manipulator').ImageManipulator.manipulate = () => ({ renderAsync: async () => { throw new Error('decode'); } });
  await expect(nativeCaptureFiles.store('cap-00000002', 'file:///cache/bad.jpg')).rejects.toMatchObject({ code: 'INVALID' });
  expect([...mockFs.keys()].some((k) => k.includes('/captures/'))).toBe(false);
});
