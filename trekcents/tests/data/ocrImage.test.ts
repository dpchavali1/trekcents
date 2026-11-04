// prepareOcrImage must not leave temp files behind: not partial results when a save fails midway, and not the
// freshly encoded source when moving it into place fails.
const mockDeleted: string[] = [];
const mockDirsDeleted: string[] = [];
let mockMoveFailsAt = -1; // fail the nth move (0-based); -1 never
let mockMoves = 0;
let mockSaves = 0;

jest.mock('expo-file-system', () => {
  const path = (parts: Array<string | { uri?: string }>) =>
    parts.map((p) => (typeof p === 'string' ? p : (p.uri ?? '/cache'))).join('/');
  class Directory {
    uri: string;
    exists = true;
    constructor(...parts: Array<string | { uri?: string }>) {
      this.uri = path(parts);
    }
    create() {}
    delete() {
      mockDirsDeleted.push(this.uri);
    }
  }
  class File {
    uri: string;
    exists = true;
    constructor(...parts: Array<string | { uri?: string }>) {
      this.uri = path(parts);
    }
    delete() {
      mockDeleted.push(this.uri);
    }
    async move(dest: File) {
      if (mockMoves++ === mockMoveFailsAt) throw new Error('disk full');
      this.uri = dest.uri;
    }
  }
  return { File, Directory, Paths: { cache: 'cache' } };
});

jest.mock('expo-image-manipulator', () => {
  const image = {
    width: 1080,
    height: 5500,
    saveAsync: async () => ({ uri: `file:///tmp/raw-${mockSaves++}.jpg` }),
    resize: () => ({ renderAsync: async () => image }),
    crop: () => ({ renderAsync: async () => image }),
  };
  return {
    ImageManipulator: { manipulate: () => ({ ...image, renderAsync: async () => image }) },
    SaveFormat: { JPEG: 'jpeg' },
  };
});

import { prepareOcrImage, sweepOcrTemps } from '../../src/data/ocrImage';

describe('prepareOcrImage', () => {
  beforeEach(() => {
    mockDeleted.length = 0;
    mockDirsDeleted.length = 0;
    mockMoveFailsAt = -1;
    mockMoves = 0;
    mockSaves = 0;
  });

  it('keeps the full width of a long screenshot', async () => {
    const img = await prepareOcrImage('file:///picked.jpg', 'a');
    expect(img.uri).toMatch(/ocr-a-\w+\.jpg$/);
    img.cleanup();
  });

  it('deletes the encoded source and rethrows when moving the first copy fails', async () => {
    mockMoveFailsAt = 0;
    await expect(prepareOcrImage('file:///picked.jpg', 'b')).rejects.toThrow('disk full');
    expect(mockDeleted).toContain('file:///tmp/raw-0.jpg');
  });

  it('cleanup deletes the encoded source of a tile whose move failed', async () => {
    const img = await prepareOcrImage('file:///picked.jpg', 'm');
    mockMoveFailsAt = mockMoves + 1; // second tile
    await expect(img.tiles()).rejects.toThrow('disk full');
    mockDeleted.length = 0;
    img.cleanup();
    expect(mockDeleted).toContain('file:///tmp/raw-2.jpg'); // second tile's source, never moved
    expect(mockDeleted.some((u) => /ocr-m-\w+-t0\.jpg$/.test(u))).toBe(true); // first tile, moved
    expect(mockDeleted.some((u) => /ocr-m-\w+\.jpg$/.test(u))).toBe(true); // main copy
  });

  it('tiles still being made when cleanup runs (an abandoned, timed-out preparation) are deleted, not kept', async () => {
    const img = await prepareOcrImage('file:///picked.jpg', 'late');
    const movesBefore = mockMoves;
    const pending = img.tiles(); // the reader gave up waiting for this
    img.cleanup();
    await expect(pending).rejects.toThrow('cleaned up');
    expect(mockDeleted).toContain('file:///tmp/raw-1.jpg'); // encoded after cleanup, deleted right away
    expect(mockMoves).toBe(movesBefore); // never moved into the cache folder
    expect(mockSaves).toBe(2); // and no further tiles were made
    await expect(img.tiles()).rejects.toThrow('cleaned up');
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

  it('keeps OCR copies in one folder that the launch sweep removes', async () => {
    const img = await prepareOcrImage('file:///picked.jpg', 'd');
    const folder = img.uri.slice(0, img.uri.lastIndexOf('/'));
    sweepOcrTemps();
    expect(mockDirsDeleted).toEqual([folder]);
  });
});
