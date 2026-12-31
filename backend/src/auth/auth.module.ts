import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { InMemorySessionStore } from './session-store';

@Module({
  controllers: [AuthController],
  providers: [AuthGuard, AuthService, InMemorySessionStore],
  exports: [AuthGuard, InMemorySessionStore],
})
export class AuthModule {}
