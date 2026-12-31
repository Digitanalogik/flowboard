import { SetMetadata } from '@nestjs/common';

export type ActorType = 'human' | 'service';
export type Role = 'viewer' | 'member' | 'admin';

export interface RequestPrincipal {
  actorId: string;
  actorType: ActorType;
  roles: Role[];
  scopes: string[]; // reserved for BL-43 scoped M2M tokens
  workspaceId: string; // single workspace until BL-44 RLS
  /** Verified IdP email when the `email` scope/claim was provided. */
  email?: string;
}

export const PUBLIC_KEY = 'flowboard:public';

/** Marks a handler (or controller) reachable without an authenticated principal. */
export const Public = (): MethodDecorator => SetMetadata(PUBLIC_KEY, true);

export function attachPrincipal(
  request: object,
  principal: RequestPrincipal
): void {
  (request as { principal?: RequestPrincipal }).principal = principal;
}

export function getPrincipal(request: object): RequestPrincipal | undefined {
  return (request as { principal?: RequestPrincipal }).principal;
}

/** Synthesized principal for AUTH_MODE=disabled_trusted_lan (BL-49 replaces it). */
export const TRUSTED_LAN_PRINCIPAL: RequestPrincipal = {
  actorId: 'local-trusted-lan',
  actorType: 'human',
  roles: ['viewer', 'member', 'admin'],
  scopes: ['*'],
  workspaceId: 'default',
};
