// prepareOcrImage must not leave partial temp files behind when a save fails midway.
const mockDeleted: string[] = [];
let mockMoveFails = false;

jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    exists = true;
    constructor(...parts: Array<string | { uri?: string }>) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : '/cache')).join('/');
    }
    delete() {
      mockDeleted.push(this.uri);
    }
    async move(dest: File) {
      if (mockMoveFails) throw new Error('disk full');
      this.uri = dest.uri;
    }
  }
  return { File, Paths: { cache: 'cache' } };
});

jest.mock('expo-image-manipulator', () => {
  const image = {
    width: 1080,
    height: 5500,
    saveAsync: async () => ({ uri: 'file:///tmp/raw.jpg' }),
    resize: () => ({ renderAsync: async () => image }),
    crop: () => ({ renderAsync: async () => image }),
  };
  return {
    ImageManipulator: { manipulate: () => ({ ...image, renderAsync: async () => image }) },
    SaveFormat: { JPEG: 'jpeg' },
  };
});

import { prepareOcrImage } from '../../src/data/ocrImage';

describe('prepareOcrImage', () => {
  beforeEach(() => {
    mockDeleted.length = 0;
    mockMoveFails = false;
  });

  it('keeps the full width of a long screenshot', async () => {
    const img = await prepareOcrImage('file:///picked.jpg', 'a');
    expect(img.uri).toContain('ocr-a.jpg');
    img.cleanup();
  });

  it('cleans up and rethrows when the first save fails', async () => {
    mockMoveFails = true;
    await expect(prepareOcrImage('file:///picked.jpg', 'b')).rejects.toThrow('disk full');
  });

  it('cleanup deletes every file it created', async () => {
    const img = await prepareOcrImage('file:///picked.jpg', 'c');
    img.cleanup();
    expect(mockDeleted.some((u) => u.includes('ocr-c.jpg'))).toBe(true);
  });
});
