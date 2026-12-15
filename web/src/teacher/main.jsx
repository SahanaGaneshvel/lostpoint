import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/ui.css';
import './teacher.css';
import { StringsProvider } from '../lib/i18n.jsx';
import { MotionRoot } from '../ui/components.jsx';
import TeacherApp from './TeacherApp.jsx';
import ProjectorApp from './Projector.jsx';

const projectorId = new URLSearchParams(location.search).get('projector');

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <StringsProvider initialLang={localStorage.getItem('lp.teacherLang') || 'en'}>
      <MotionRoot>
        {projectorId ? <ProjectorApp sessionId={projectorId} /> : <TeacherApp />}
      </MotionRoot>
    </StringsProvider>
  </StrictMode>
);
