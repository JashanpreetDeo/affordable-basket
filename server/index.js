import { app } from './app.js';
import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';

const clientDir = path.resolve('dist/client');
if (existsSync(clientDir)) {
  app.use(express.static(clientDir));
  app.get('/{*path}', (_req, res) => res.sendFile(path.join(clientDir, 'index.html')));
}
app.listen(Number(process.env.PORT ?? 3001), '127.0.0.1', () => console.log(`Affordable Basket API running on http://localhost:${process.env.PORT ?? 3001}`));
