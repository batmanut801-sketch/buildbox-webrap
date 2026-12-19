import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, Fonts } from '@/constants/theme';

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.background },
        tabBarActiveTintColor: '#FFFFFF',
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarLabelStyle: { fontFamily: Fonts.semiBold, fontSize: 11 },
        tabBarItemStyle: { borderRadius: 24 },
        tabBarBackground: () => <BlurView intensity={70} tint="dark" style={StyleSheet.absoluteFill} />,
        tabBarStyle: {
          position: 'absolute',
          left: 14,
          right: 14,
          bottom: Math.max(insets.bottom, 12),
          height: 64,
          borderRadius: 32,
          overflow: 'hidden',
          backgroundColor: 'rgba(22,34,82,0.65)',
          borderTopWidth: 0,
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.18)',
          paddingTop: 8,
          paddingBottom: 8,
        },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Wrappers', tabBarIcon: ({ color }) => <Ionicons name="albums-outline" size={24} color={color} /> }} />
      <Tabs.Screen name="filters" options={{ title: 'Filter Lists', tabBarIcon: ({ color }) => <Ionicons name="funnel-outline" size={24} color={color} /> }} />
      <Tabs.Screen name="export" options={{ title: 'Export & Build', tabBarIcon: ({ color }) => <Ionicons name="share-outline" size={24} color={color} /> }} />
      <Tabs.Screen name="github" options={{ title: 'GitHub', tabBarIcon: ({ color }) => <Ionicons name="logo-github" size={24} color={color} /> }} />
    </Tabs>
  );
}
