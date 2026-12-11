import { ExecutionContext, Injectable } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard.js';

/**
 * Public endpoints whose response depends on who is asking (for example a
 * post that is a draft or hidden: visible only to its author and admins,
 * BLG-01/GEN-10). A valid session attaches request.user; a missing, expired or
 * otherwise unusable session is treated as an anonymous guest, never an error.
 */
@Injectable()
export class OptionalJwtAuthGuard extends JwtAuthGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ cookies?: Record<string, string>; user?: unknown }>();
    if (!request.cookies?.access_token) return true;
    try {
      await super.canActivate(context);
    } catch {
      request.user = undefined;
    }
    return true;
  }
}
