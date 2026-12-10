// LostPoint server: static pages, /api, Socket.IO on /ws.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { config } from './config.js';
import { createApi } from './api.js';
import { attachSockets } from './sockets.js';

export function createServer() {
  const app = express();
  app.disable('x-powered-by');
  const server = http.createServer(app);
  const io = new Server(server, {
    path: '/ws',
    maxHttpBufferSize: 1e6,
    pingInterval: 20000,
    pingTimeout: 20000
  });

  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'microphone=(self), camera=()'
    });
    next();
  });
  app.use('/api', createApi(io));
  // In production Caddy serves these files; Express serves them too for local dev.
  app.get('/content/strings.json', (_req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(path.join(config.contentDir, 'strings.json'));
  });
  app.use(express.static(config.webDir, { extensions: ['html'], maxAge: config.isProduction ? '5m' : 0 }));
  app.get('/', (_req, res) => res.redirect('/student/'));

  const stopTimers = attachSockets(io);
  return {
    app, server, io,
    async close() {
      stopTimers();
      io.close();
      await new Promise((r) => server.close(() => r()));
    }
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { server } = createServer();
  server.listen(config.port, () => {
    console.log(`LostPoint on http://localhost:${config.port}  store=${config.store} auth=${config.authMode} ai=${config.ai}`);
  });
}
