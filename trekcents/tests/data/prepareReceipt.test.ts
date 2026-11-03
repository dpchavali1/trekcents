// prepareReceipt must not leave the encoded receipt in cache when moving it into app storage fails.
const mockDeleted: string[] = [];
let mockMoveFails = false;

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digest: async () => new ArrayBuffer(32),
}));

jest.mock('expo-file-system', () => {
  const path = (parts: Array<string | { uri?: string }>) =>
    parts.map((p) => (typeof p === 'string' ? p : (p.uri ?? '/doc'))).join('/');
  class Directory {
    uri: string;
    exists = true;
    constructor(...parts: Array<string | { uri?: string }>) {
      this.uri = path(parts);
    }
    create() {}
  }
  class File {
    uri: string;
    exists = true;
    constructor(...parts: Array<string | { uri?: string }>) {
      this.uri = path(parts);
    }
    async bytes() {
      return new Uint8Array(10);
    }
    delete() {
      mockDeleted.push(this.uri);
    }
    async move(dest: File) {
      if (mockMoveFails) throw new Error('disk full');
      this.uri = dest.uri;
    }
  }
  return { File, Directory, Paths: { document: 'doc' } };
});

jest.mock('expo-image-manipulator', () => {
  const image = { width: 1200, height: 1600, saveAsync: async () => ({ uri: 'file:///cache/enc.jpg' }) };
  return {
    ImageManipulator: { manipulate: () => ({ renderAsync: async () => image }) },
    SaveFormat: { JPEG: 'jpeg' },
  };
});

import { prepareReceipt } from '../../src/data/receiptFiles';

describe('prepareReceipt', () => {
  beforeEach(() => {
    mockDeleted.length = 0;
    mockMoveFails = false;
  });

  it('stores the receipt under its id', async () => {
    const r = await prepareReceipt('file:///picked.jpg', 'r1');
    expect(r.localUri).toBe('doc/receipts/r1.jpg');
    expect(mockDeleted).not.toContain('file:///cache/enc.jpg');
  });

  it('deletes the encoded copy and rethrows when the move fails', async () => {
    mockMoveFails = true;
    await expect(prepareReceipt('file:///picked.jpg', 'r2')).rejects.toThrow('disk full');
    expect(mockDeleted).toContain('file:///cache/enc.jpg');
  });
});
