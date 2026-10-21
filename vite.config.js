import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()], server: {host:'127.0.0.1',port:4173,allowedHosts:['terminal.local'],proxy:{'/api':'http://127.0.0.1:3001'}},build:{outDir:'dist/client'}});
