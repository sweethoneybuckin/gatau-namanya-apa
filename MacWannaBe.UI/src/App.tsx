import React, { useMemo } from 'react';
import { MotionConfig } from 'framer-motion';
import type { AppViewMode } from './types';
import { AppProvider } from './context/AppContext';
import { PreviewStudio } from './components/PreviewStudio';
import { DynamicIsland } from './components/island/DynamicIsland';
import { MacDock } from './components/dock/MacDock';
import { SettingsApp } from './components/settings/SettingsApp';

function getViewMode(): AppViewMode {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  if (mode === 'desktop' || mode === 'island' || mode === 'dock' || mode === 'settings') {
    return mode;
  }
  return 'preview';
}

export const App: React.FC = () => {
  const viewMode = useMemo(() => getViewMode(), []);

  return (
    <MotionConfig reducedMotion="user">
      <AppProvider>
        {viewMode === 'preview' && <PreviewStudio />}
        {viewMode === 'desktop' && (
          <>
            <DynamicIsland />
            <MacDock />
          </>
        )}
        {viewMode === 'island' && <DynamicIsland />}
        {viewMode === 'dock' && <MacDock />}
        {viewMode === 'settings' && <SettingsApp standalone />}
      </AppProvider>
    </MotionConfig>
  );
};

export default App;
