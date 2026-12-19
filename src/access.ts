import type { IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { isConnectionOrLoopbackAllowed } from './pair-access.ts'

export function isPetAllowed(ctx: Context, request: IncomingMessage): boolean {
  return isConnectionOrLoopbackAllowed(ctx, request)
}
