// In-app bill camera: framing guide and language note on the live view; each shot is previewed with
// Retake / Use photo, and only Use photo hands the photo on.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { CameraCapture } from '../../src/features/expenses/CameraCapture';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const mockTakePicture = jest.fn();
let mockFireReady: () => void = () => {};
jest.mock('expo-camera', () => {
  const R = require('react');
  const { View } = require('react-native');
  return {
    CameraView: R.forwardRef((props: { onCameraReady: () => void }, ref: unknown) => {
      R.useImperativeHandle(ref, () => ({ takePictureAsync: (...a: unknown[]) => mockTakePicture(...a) }));
      mockFireReady = props.onCameraReady;
      return R.createElement(View, { testID: 'camera-view' });
    }),
  };
});

async function openReady() {
  const onCaptured = jest.fn();
  const onClose = jest.fn();
  await render(<CameraCapture onCaptured={onCaptured} onClose={onClose} />);
  await act(async () => mockFireReady());
  return { onCaptured, onClose };
}

beforeEach(() => mockTakePicture.mockReset());

test('shows the framing guide and the supported-script note before a shot', async () => {
  await openReady();
  expect(screen.getByTestId('camera-frame')).toBeTruthy();
  expect(screen.getByText('Fit the whole bill inside the frame')).toBeTruthy();
  expect(screen.getByText(/English letters can be read/)).toBeTruthy();
  expect(screen.queryByTestId('camera-preview')).toBeNull();
});

test('a shot opens the preview; Use photo hands it on', async () => {
  mockTakePicture.mockResolvedValue({ uri: 'file:///shot1.jpg' });
  const { onCaptured } = await openReady();
  await fireEvent.press(screen.getByTestId('camera-shutter'));
  expect(onCaptured).not.toHaveBeenCalled();
  expect(screen.getByTestId('camera-preview-image').props.source).toEqual({ uri: 'file:///shot1.jpg' });
  expect(screen.queryByTestId('camera-frame')).toBeNull();
  await fireEvent.press(screen.getByTestId('camera-use'));
  expect(onCaptured).toHaveBeenCalledWith('file:///shot1.jpg');
});

test('Retake drops the shot and returns to the live view for a new one', async () => {
  mockTakePicture.mockResolvedValueOnce({ uri: 'file:///blurry.jpg' }).mockResolvedValueOnce({ uri: 'file:///sharp.jpg' });
  const { onCaptured } = await openReady();
  await fireEvent.press(screen.getByTestId('camera-shutter'));
  await fireEvent.press(screen.getByTestId('camera-retake'));
  expect(screen.queryByTestId('camera-preview')).toBeNull();
  expect(screen.getByTestId('camera-frame')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('camera-shutter'));
  await fireEvent.press(screen.getByTestId('camera-use'));
  expect(onCaptured).toHaveBeenCalledTimes(1);
  expect(onCaptured).toHaveBeenCalledWith('file:///sharp.jpg');
});

test('a failed shot stays on the live view with an error; Cancel closes', async () => {
  mockTakePicture.mockRejectedValue(new Error('boom'));
  const { onCaptured, onClose } = await openReady();
  await fireEvent.press(screen.getByTestId('camera-shutter'));
  expect(screen.getByText("Couldn't take the photo. Try again.")).toBeTruthy();
  expect(screen.queryByTestId('camera-preview')).toBeNull();
  await fireEvent.press(screen.getByTestId('camera-cancel'));
  expect(onClose).toHaveBeenCalled();
  expect(onCaptured).not.toHaveBeenCalled();
});

test('the shutter does nothing until the camera is ready', async () => {
  await render(<CameraCapture onCaptured={jest.fn()} onClose={jest.fn()} />);
  await fireEvent.press(screen.getByTestId('camera-shutter'));
  expect(mockTakePicture).not.toHaveBeenCalled();
});
