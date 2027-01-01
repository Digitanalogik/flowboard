import {
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../responses.dto';
import { SessionResponseDto } from './auth.dto';
import {
  ACCOUNT_CHOOSER_PROMPT,
  AuthService,
  type AuthRequestLike,
  type RedirectResult,
} from './auth.service';
import { Public } from './request-principal';

interface RedirectResponse {
  status(code: number): RedirectResponse;
  setHeader(name: string, value: string | string[]): void;
  end(): void;
}

interface HeaderResponse {
  setHeader(name: string, value: string | string[]): void;
}

function sendRedirect(res: RedirectResponse, result: RedirectResult): void {
  res.status(302);
  res.setHeader('Location', result.location);
  res.setHeader('Cache-Control', 'no-store');
  if (result.setCookies.length > 0) {
    res.setHeader('Set-Cookie', result.setCookies);
  }
  res.end();
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Current browser session posture; anonymous callers get `authenticated: false`. */
  @Get('session')
  @Public()
  @ApiOkResponse({ type: SessionResponseDto })
  session(@Req() req: AuthRequestLike): SessionResponseDto {
    return this.auth.sessionInfo(req);
  }

  /** Starts the OIDC Authorization Code + PKCE (S256) handshake. */
  @Get('login')
  @Public()
  @ApiQuery({ name: 'returnTo', required: false, type: String })
  @ApiQuery({
    name: 'prompt',
    required: false,
    enum: [ACCOUNT_CHOOSER_PROMPT],
    description: 'Asks the provider to let the person choose an account',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirects to the IdP authorization endpoint',
  })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  @ApiServiceUnavailableResponse({ type: ErrorResponseDto })
  async login(
    @Req() req: AuthRequestLike,
    @Res() res: RedirectResponse,
    @Query('returnTo') returnTo?: string,
    @Query('prompt') prompt?: string
  ): Promise<void> {
    sendRedirect(res, await this.auth.beginLogin(req, returnTo, prompt));
  }

  /** Handles the IdP redirect: validates state/nonce/PKCE, mints the session. */
  @Get('callback')
  @Public()
  @ApiResponse({
    status: 302,
    description:
      'Sets session cookies and returns to the SPA. If the sign-in did not succeed, it sets none, and `signin` in the address says why: `denied`, `cancelled` or `failed`',
  })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto })
  @ApiServiceUnavailableResponse({ type: ErrorResponseDto })
  async callback(
    @Req() req: AuthRequestLike,
    @Res() res: RedirectResponse,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string
  ): Promise<void> {
    sendRedirect(
      res,
      await this.auth.completeLogin({ request: req, code, state, error })
    );
  }

  /** Revokes the session and clears the session and CSRF cookies. */
  @Post('logout')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Session revoked and cookies cleared' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto })
  @ApiForbiddenResponse({ type: ErrorResponseDto })
  logout(
    @Req() req: AuthRequestLike,
    @Res({ passthrough: true }) res: HeaderResponse
  ): void {
    const result = this.auth.logout(req);
    res.setHeader('Set-Cookie', result.setCookies);
    res.setHeader('Cache-Control', 'no-store');
  }
}
