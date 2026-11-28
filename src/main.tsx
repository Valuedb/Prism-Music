import './globals.css'; // <--- اضافه کردن استایل‌های کلی

import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/700.css';
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { initTauriDesktopBridge } from './utils/tauriBridge';

initTauriDesktopBridge();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)