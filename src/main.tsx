import './globals.css'; // <--- اضافه کردن استایل‌های کلی

import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/700.css';
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { DesktopMiniPlayerApp } from './components/DesktopMiniPlayerApp.tsx'
import { initTauriDesktopBridge, isMiniPlayerMode } from './utils/tauriBridge';

initTauriDesktopBridge();

const miniPlayerMode = isMiniPlayerMode();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {miniPlayerMode ? <DesktopMiniPlayerApp /> : <App />}
  </StrictMode>,
)