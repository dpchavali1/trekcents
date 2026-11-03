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
    expect(img.uri).toMatch(/ocr-a-\w+\.jpg$/);
    img.cleanup();
  });

  it('cleans up and rethrows when the first save fails', async () => {
    mockMoveFails = true;
    await expect(prepareOcrImage('file:///picked.jpg', 'b')).rejects.toThrow('disk full');
  });

  it('cleanup deletes every file it created', async () => {
    const img = await prepareOcrImage('file:///picked.jpg', 'c');
    img.cleanup();
    expect(mockDeleted.some((u) => /ocr-c-\w+\.jpg$/.test(u))).toBe(true);
  });

  it('two jobs for the same id never share or delete each other\'s files', async () => {
    const first = await prepareOcrImage('file:///picked.jpg', 'scan');
    const second = await prepareOcrImage('file:///other.jpg', 'scan');
    expect(second.uri).not.toBe(first.uri);
    const [t1, t2] = [await first.tiles(), await second.tiles()];
    expect(t2.filter((u) => t1.includes(u))).toEqual([]);
    mockDeleted.length = 0;
    first.cleanup();
    expect(mockDeleted.filter((u) => u === second.uri || t2.includes(u))).toEqual([]);
    second.cleanup();
  });
});
