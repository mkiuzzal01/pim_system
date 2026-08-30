import {
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class JwtOrApiKeyGuard extends AuthGuard('jwt') {
  constructor(private configService: ConfigService) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    if (this.isValidApiKey(request)) {
      return true;
    }
    return super.canActivate(context);
  }

  handleRequest<TUser = any>(
    err: any,
    user: any,
    _info: any,
    context: ExecutionContext,
    _status?: any,
  ): TUser {
    const request = context.switchToHttp().getRequest();
    if (this.isValidApiKey(request)) {
      return {
        id: 'api-key',
        email: 'api-key@system',
        role: 'admin',
      } as TUser;
    }

    if (err || !user) {
      throw err || new UnauthorizedException();
    }

    return user;
  }

  private isValidApiKey(request: { headers?: Record<string, string> }): boolean {
    const apiKey = request.headers?.['x-api-key'];
    const expectedKey = this.configService.get<string>('apiKey');
    return Boolean(apiKey && expectedKey && apiKey === expectedKey);
  }
}
