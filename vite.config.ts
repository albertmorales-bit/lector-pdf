import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { traductorPlugin } from './server/traductor.ts';
import { asistentePlugin } from './server/asistente.ts';

export default defineConfig(({ mode }) => {
  // Lee lector-pdf/.env (ANTHROPIC_API_KEY). Solo lo usa el servidor local, nunca la página.
  const env = loadEnv(mode, import.meta.dirname, '');
  return {
    plugins: [react(), traductorPlugin(env), asistentePlugin(env)],
    build: {
      target: 'es2022',
    },
    test: {
      include: ['tests/**/*.test.ts'],
      environment: 'node',
    },
  };
});
