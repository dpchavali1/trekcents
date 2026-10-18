jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: {} }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: {} }));

import { receiptTargetSize } from '../../src/data/receiptFiles';

describe('receiptTargetSize', () => {
  it('keeps small images', () => {
    expect(receiptTargetSize(1500, 2000)).toBeNull();
  });

  it('shrinks a normal photo to a 2000px long edge', () => {
    expect(receiptTargetSize(3000, 4000)).toEqual({ height: 2000 });
    expect(receiptTargetSize(4000, 3000)).toEqual({ width: 2000 });
  });

  it('keeps a long receipt screenshot legible (1080 wide, not 390)', () => {
    expect(receiptTargetSize(1080, 5534)).toBeNull();
  });

  it('bounds a very long image at 8000px', () => {
    expect(receiptTargetSize(1080, 20000)).toEqual({ height: 8000 });
  });

  it('shrinks a wide long screenshot to a 1080 short edge', () => {
    expect(receiptTargetSize(1440, 7200)).toEqual({ height: 5400 });
  });
});
