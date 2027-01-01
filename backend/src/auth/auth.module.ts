import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { authConfigWarnings } from './auth-config';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { InMemorySessionStore } from './session-store';

@Module({
  controllers: [AuthController],
  providers: [AuthGuard, AuthService, InMemorySessionStore],
  exports: [AuthGuard, InMemorySessionStore],
})
export class AuthModule implements OnModuleInit {
  private readonly logger = new Logger(AuthModule.name);

  // Not in the guard, which Nest builds twice: here and as the global guard.
  onModuleInit(): void {
    for (const warning of authConfigWarnings()) {
      this.logger.warn(`auth.config_warning ${warning}`);
    }
  }
}
