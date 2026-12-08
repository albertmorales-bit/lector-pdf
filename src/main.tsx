import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/fonts.css';
import './styles/app.css';
import { App } from './App';
import { installWebApi, WEB_MODE } from './lib/webApi';

// En la web publicada no hay servidor local: la IA usa la clave de Gemini de cada persona.
if (WEB_MODE) installWebApi();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
