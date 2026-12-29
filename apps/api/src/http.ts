import { existsSync, realpathSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { json, type ErrorRequestHandler, type RequestHandler } from 'express'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { isLoopbackPeer } from './loopback'

const policy = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

function localRequests(production: boolean): RequestHandler {
  return (req, res, next) => {
    res.set({
      'Content-Security-Policy': policy,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    const literal = req.socket.localAddress === '::1' ? '[::1]' : '127.0.0.1'
    const hosts = [literal, 'localhost'].flatMap((name) =>
      (production ? [req.socket.localPort] : [req.socket.localPort, 5173]).map(
        (port) => name + ':' + port,
      ),
    )
    const origin = req.get('origin')
    if (
      !hosts.includes(req.get('host') ?? '') ||
      (origin !== undefined && !hosts.some((host) => origin === 'http://' + host))
    ) {
      res.sendStatus(403)
      return
    }
    if (req.path.startsWith('/api/')) {
      res.set('Cache-Control', 'no-store')
      if (req.originalUrl !== req.path) {
        res.sendStatus(400)
        return
      }
      if (req.method === 'POST' && (req.path === '/api/runners/run' || req.path === '/api/lake')) {
        if (
          !isLoopbackPeer(req.socket.remoteAddress) ||
          origin !== 'http://' + req.get('host') ||
          req.get('x-trame-run') !== '1' ||
          (req.get('sec-fetch-site') && req.get('sec-fetch-site') !== 'same-origin')
        ) {
          res.sendStatus(403)
          return
        }
        if (
          !req.is('application/octet-stream') ||
          req.get('content-encoding') ||
          !req.get('content-length')
        ) {
          res.sendStatus(415)
          return
        }
        next()
        return
      }
      if (req.method === 'POST' && req.path === '/api/assist') {
        req.setTimeout(15000, () => req.destroy())
        if (!origin || req.get('sec-fetch-site') === 'cross-site') {
          res.sendStatus(403)
          return
        }
        if (!req.is('application/json')) {
          res.sendStatus(415)
          return
        }
        next()
        return
      }
      if (
        ['/api/health', '/api/capabilities', '/api/runners', '/api/lake'].includes(req.path) &&
        ['GET', 'HEAD'].includes(req.method)
      ) {
        next()
        return
      }
    } else if (['GET', 'HEAD'].includes(req.method)) {
      next()
      return
    }
    res.sendStatus(404)
  }
}

function serveBuild(directory: string): RequestHandler {
  const root = realpathSync(directory)
  return async (req, res, next) => {
    if (req.path.startsWith('/api/')) return next()
    const path = req.path === '/' ? '/index.html' : req.path
    if (!/^\/[a-zA-Z0-9_/.@+-]+$/.test(path) || path.split('/').some((part) => part.startsWith('.'))) {
      res.sendStatus(404)
      return
    }
    // Même les liens symboliques du build doivent désigner un fichier de ce build.
    const file = await realpath(join(root, path)).catch(() => undefined)
    if (!file?.startsWith(root + sep)) {
      res.sendStatus(404)
      return
    }
    if (file.endsWith('.wasm')) res.type('application/wasm')
    res.sendFile(file, (err) => {
      if (err && !res.headersSent) res.sendStatus(404)
    })
  }
}

export function configureHttp(app: NestExpressApplication, production: boolean, directory: string) {
  app.disable('x-powered-by')
  app.use(localRequests(production))
  if (production && existsSync(directory)) app.use(serveBuild(directory))
  app.use('/api/assist', json({ limit: '64kb', inflate: false }))
  // Les erreurs du parseur JSON peuvent contenir un extrait de la requête.
  const invalidJson: ErrorRequestHandler = (error, _req, res, _next) => {
    const code = error.status === 413 ? 413 : error.status === 415 ? 415 : 400
    res.status(code).json({ message: 'Le bloc JSON est invalide ou trop volumineux.' })
  }
  app.use(invalidJson)
}
