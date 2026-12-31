import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { AuthMode } from './auth-config';
import type { ActorType, Role } from './request-principal';

export class SessionPrincipalDto {
  @ApiProperty()
  actorId: string;

  @ApiProperty({ enum: ['human', 'service'] })
  actorType: ActorType;

  @ApiProperty({ enum: ['viewer', 'member', 'admin'], isArray: true })
  roles: Role[];

  @ApiProperty({ type: 'string', isArray: true })
  scopes: string[];

  @ApiProperty()
  workspaceId: string;

  @ApiPropertyOptional()
  email?: string;
}

export class SessionResponseDto {
  @ApiProperty()
  authenticated: boolean;

  @ApiProperty({ enum: ['disabled_trusted_lan', 'enforced'] })
  mode: AuthMode;

  @ApiProperty({ type: SessionPrincipalDto, nullable: true })
  principal: SessionPrincipalDto | null;
}
