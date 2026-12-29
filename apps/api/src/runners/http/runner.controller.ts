import { Controller, Get, HttpCode, HttpException, Inject, Post, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { Execution } from '../application/execute'
import { RunnerError } from '../domain/errors'

const errors = {
  compilation: [412, 'Le module Rust a expiré. Relancez la cellule Rust puis le calcul.'],
  lake: [503, 'DuckLake est désactivé. Démarrez Trame avec npm run trame -- --lake.'],
  relation: [
    422,
    'Impossible de préparer la vue complète. Vérifiez le SELECT, la version de la source et la taille du Parquet temporaire (512 Mio au maximum, selon le profil).',
  ],
  invalid: [
    400,
    'Requête ou fichier invalide. Vérifiez le format et l’encodage UTF-8 des fichiers texte.',
  ],
  limit: [413, 'La taille du code, des entrées ou des fichiers dépasse le plafond du profil.'],
  space: [507, 'Espace temporaire insuffisant. Prévoyez la taille des fichiers et 4 Gio libres.'],
  unavailable: [503, 'Podman rootless est indisponible sur ce serveur.'],
  conflict: [409, 'Profil modifié ou moteur absent. Choisissez à nouveau un environnement.'],
  busy: [429, 'Les ressources de calcul sont occupées. Réessayez ou fermez une session inactive.'],
  expired: [
    410,
    'La session de calcul a expiré. Réinitialisez le mode interactif et relancez les cellules.',
  ],
  timeout: [504, 'Calcul interrompu ou délai dépassé.'],
  failure: [502, 'Le conteneur a échoué. Vérifiez son image, ses limites et le format du résultat.'],
} as const

@Controller('api/runners')
export class RunnerController {
  constructor(@Inject(Execution) private readonly execution: Execution) {}
  @Get()
  catalog() {
    return this.execution.catalog()
  }

  @Post('run')
  @HttpCode(200)
  async run(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const abort = new AbortController()
    const disconnect = () => abort.abort()
    res.once('close', disconnect)
    req.once('aborted', disconnect)
    const timeout = setTimeout(() => {
      if (!req.complete) req.destroy()
    }, 1800_000)
    try {
      return await this.execution.run(
        req.iterator({ destroyOnReturn: false }),
        Number(req.get('content-length')),
        abort.signal,
      )
    } catch (e) {
      if (!req.complete) res.set('Connection', 'close')
      const [code, message] = errors[e instanceof RunnerError ? e.problem : 'failure']
      throw new HttpException({ message }, code)
    } finally {
      clearTimeout(timeout)
      res.off('close', disconnect)
      req.off('aborted', disconnect)
    }
  }
}
