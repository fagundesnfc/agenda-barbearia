import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_BASE: caminho onde o site fica publicado.
// GitHub Pages de projeto → "/agenda-barbearia/"; domínio próprio → "/".
export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  plugins: [react()],
});
