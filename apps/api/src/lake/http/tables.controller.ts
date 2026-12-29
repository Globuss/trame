import { Controller, Get, HttpCode, HttpException, Inject, Post, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { RunnerError, type Problem } from '../../runners/domain/errors'
import { VersionedTables } from '../application/tables'

const errors: Partial<Record<Problem, [number, string]>> = {
  unavailable: [503, 'DuckLake est désactivé. Démarrez Trame avec npm run trame -- --lake.'],
  invalid: [
    400,
    'Vérifiez le fichier, les valeurs ou la requête. Une lecture accepte un seul SELECT sur la table.',
  ],
  limit: [
    413,
    'Limite de calcul ou de taille atteinte. Pour un tri ou un regroupement, réduisez les données en entrée. Vérifiez aussi les limites de 512 Mio par fichier, 100 versions par table et 2 Mio par résultat.',
  ],
  conflict: [
    409,
    'La table a changé ou la version demandée est absente. Rouvrez la table avant de continuer.',
  ],
  expired: [410, 'Cette copie locale est introuvable. Vérifiez le serveur et son stockage Podman.'],
  space: [507, 'Espace temporaire insuffisant. Prévoyez la taille du fichier et 4 Gio libres.'],
  busy: [429, 'Une autre opération DuckLake est en cours. Réessayez dans un instant.'],
  timeout: [504, 'Opération interrompue. Vérifiez la dernière version avant de recommencer.'],
}

@Controller('api/lake')
export class TablesController {
  constructor(@Inject(VersionedTables) private readonly tables: VersionedTables) {}

  @Get()
  capabilities() {
    return { enabled: this.tables.enabled }
  }

  @Post()
  @HttpCode(200)
  async run(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const abort = new AbortController()
    const disconnect = () => abort.abort()
    req.once('aborted', disconnect)
    res.once('close', disconnect)
    const timer = setTimeout(() => {
      if (!req.complete) req.destroy()
    }, 1800_000)
    try {
      return await this.tables.run(
        req.iterator({ destroyOnReturn: false }),
        Number(req.get('content-length')),
        abort.signal,
      )
    } catch (error) {
      if (!req.complete) res.set('Connection', 'close')
      const [code, message] = errors[error instanceof RunnerError ? error.problem : 'failure'] ?? [
        502,
        'DuckLake est indisponible. Vérifiez Podman et rouvrez la table avant de réessayer.',
      ]
      throw new HttpException({ message }, code)
    } finally {
      clearTimeout(timer)
      req.off('aborted', disconnect)
      res.off('close', disconnect)
    }
  }
}
