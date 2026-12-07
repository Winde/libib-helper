// Shared Jest setup for Expo / React Native tests.
//
// AsyncStorage ships an official in-memory mock. Tests that need to inspect or
// fail storage calls can still spy on the mock's exported methods.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// SecureStore has no shipped mock. Keep a small in-memory implementation and
// expose a reset helper so tests start from a clean keychain.
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
    __reset: () => store.clear(),
    __store: store,
  };
});

// Skia is a native renderer; tests only need the component tree to mount.
jest.mock('@shopify/react-native-skia', () => {
  const Null = () => null;
  const makePath = () => ({
    moveTo: () => undefined,
    lineTo: () => undefined,
    close: () => undefined,
  });
  return {
    Canvas: Null,
    ImageShader: Null,
    Oval: Null,
    Path: Null,
    RadialGradient: Null,
    Vertices: Null,
    BlurMask: Null,
    useImage: () => null,
    Skia: { Path: { Polygon: makePath } },
  };
});
