import 'reflect-metadata'
import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import type { Server } from 'node:http'
import { resolve } from 'node:path'
import { Assistance } from './assistance/application/assistance'
import { AssistanceController } from './assistance/http/assistance.controller'
import { configuredGenerators } from './assistance/infrastructure/models'
import { profiles } from './runners/domain/profiles'
import { Execution, type StagingPort } from './runners/application/execute'
import type { RunnerPort } from './runners/application/ports'
import { Podman } from './runners/infrastructure/podman'
import { PrivateStaging } from './runners/infrastructure/staging'
import { RunnerController } from './runners/http/runner.controller'
import { configureHttp } from './http'

@Module({})
class ApiModule {}

export async function createApp(
  env: NodeJS.ProcessEnv,
  send: typeof fetch = fetch,
  webRoot = resolve('dist/apps/web'),
  overrides: { runner?: RunnerPort; staging?: StagingPort } = {},
) {
  const environments = profiles(env)
  const execution = new Execution(
    environments,
    overrides.runner ?? new Podman(),
    overrides.staging ?? new PrivateStaging(),
  )
  const app = await NestFactory.create<NestExpressApplication>(
    {
      module: ApiModule,
      controllers: [AssistanceController, RunnerController],
      providers: [
        { provide: Execution, useValue: execution },
        { provide: Assistance, useValue: new Assistance(configuredGenerators(env, send)) },
      ],
    },
    { logger: false, bodyParser: false, abortOnError: false },
  )
  configureHttp(app, env.NODE_ENV === 'production', webRoot)
  const server: Server = app.getHttpServer()
  server.headersTimeout = 10_000
  server.requestTimeout = environments.length ? 1800_000 : 15_000
  return app
}
