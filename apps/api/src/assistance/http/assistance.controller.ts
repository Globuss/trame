import { Body, Controller, Get, HttpCode, HttpException, Inject, Post } from '@nestjs/common'
import { Assistance } from '../application/assistance'
import { AssistanceError } from '../domain/suggestion'

const problems = {
  invalid: [400, 'Vérifiez la consigne, le bloc et le langage sélectionné.'],
  disabled: [403, 'Ce fournisseur est désactivé sur le serveur.'],
  busy: [429, 'Deux générations sont déjà en cours. Réessayez dans un instant.'],
  localOnly: [503, 'Désactivez le cloud sur le serveur Ollama avant de continuer.'],
  unavailable: [502, 'Le modèle est indisponible ou sa réponse est incomplète.'],
  timeout: [504, 'Le modèle n’a pas répondu dans le délai imparti.'],
} as const

@Controller('api')
export class AssistanceController {
  constructor(@Inject(Assistance) private readonly assistance: Assistance) {}

  @Get('health')
  health() {
    return { status: 'ok' }
  }

  @Get('capabilities')
  capabilities() {
    return this.assistance.capabilities()
  }

  @Post('assist')
  @HttpCode(200)
  async suggest(@Body() body: unknown) {
    try {
      return await this.assistance.suggest(body)
    } catch (error) {
      const [code, message] = problems[error instanceof AssistanceError ? error.reason : 'unavailable']
      throw new HttpException({ message }, code)
    }
  }
}
