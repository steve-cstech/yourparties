// An in-memory stand-in for expo-secure-store (the Keychain / Keystore aren't there
// under jest). Tests use it as jest.mock('expo-secure-store', () => memorySecureStore()).
export function memorySecureStore() {
  const store = new Map<string, string>()
  return {
    __store: store,
    getItemAsync: async (key: string) => store.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => void store.set(key, value),
    deleteItemAsync: async (key: string) => void store.delete(key),
  }
}
