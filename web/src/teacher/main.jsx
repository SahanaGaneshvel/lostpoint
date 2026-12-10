import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/ui.css';
import './teacher.css';
import { StringsProvider } from '../lib/i18n.jsx';
import { MotionRoot } from '../ui/components.jsx';
import TeacherApp from './TeacherApp.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <StringsProvider initialLang={localStorage.getItem('lp.teacherLang') || 'en'}>
      <MotionRoot>
        <TeacherApp />
      </MotionRoot>
    </StringsProvider>
  </StrictMode>
);
