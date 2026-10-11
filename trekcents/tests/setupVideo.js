// expo-video is a native module; the UI tests only need it to import.
jest.mock('expo-video', () => ({
  VideoView: () => null,
  useVideoPlayer: () => ({}),
}));
