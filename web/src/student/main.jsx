import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/ui.css';
import './student.css';
import { StringsProvider } from '../lib/i18n.jsx';
import { MotionRoot } from '../ui/components.jsx';
import StudentApp from './StudentApp.jsx';

let lang = 'en';
try {
  lang = JSON.parse(localStorage.getItem('lp.studentPrefs') || '{}').lang || 'en';
} catch { /* default */ }

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <StringsProvider initialLang={lang}>
      <MotionRoot>
        <StudentApp />
      </MotionRoot>
    </StringsProvider>
  </StrictMode>
);
