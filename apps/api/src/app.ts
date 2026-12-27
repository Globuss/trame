import 'reflect-metadata'
import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import type { Server } from 'node:http'
import { resolve } from 'node:path'
import { Assistance } from './assistance/application/assistance'
import { AssistanceController } from './assistance/http/assistance.controller'
import { configuredGenerators } from './assistance/infrastructure/models'
import { configureHttp } from './http'

@Module({})
class ApiModule {}

export async function createApp(
  env: NodeJS.ProcessEnv,
  send: typeof fetch = fetch,
  webRoot = resolve('dist/apps/web'),
) {
  const app = await NestFactory.create<NestExpressApplication>(
    {
      module: ApiModule,
      controllers: [AssistanceController],
      providers: [{ provide: Assistance, useValue: new Assistance(configuredGenerators(env, send)) }],
    },
    { logger: false, bodyParser: false, abortOnError: false },
  )
  configureHttp(app, env.NODE_ENV === 'production', webRoot)
  const server: Server = app.getHttpServer()
  server.headersTimeout = 10_000
  server.requestTimeout = 15_000
  return app
}
