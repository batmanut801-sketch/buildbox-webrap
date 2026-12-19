import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { FontMap } from '@/constants/Typography';
import { colors } from '@/constants/theme';
import { ensureExampleFile, ensureLogFile, installLogger, log, startLogging } from '@/lib/logger';
import { loadFilterListsFromFiles } from '@/store/useAppStore';

SplashScreen.preventAutoHideAsync();
installLogger();

export default function RootLayout() {
  const [loaded, error] = useFonts(FontMap);

  useEffect(() => {
    const id = setTimeout(() => {
      void startLogging().then(() => {
        ensureExampleFile();
        const path = ensureLogFile();
        log('app', 'files folder', path ?? 'not available');
        void loadFilterListsFromFiles();
      });
    }, 500);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (loaded || error) {
      if (error) log('app', 'font error', error);
      SplashScreen.hideAsync();
    }
  }, [loaded, error]);

  if (!loaded && !error) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.background }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="wrapper/[id]" />
          <Stack.Screen name="modal/wrapper-form" options={{ presentation: 'modal' }} />
          <Stack.Screen name="modal/import-profile" options={{ presentation: 'modal' }} />
        </Stack>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
