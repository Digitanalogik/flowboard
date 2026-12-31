import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { catchError, throwError } from 'rxjs';
import type { Observable } from 'rxjs';
import {
  getRequestContext,
  type RequestContextCarrier,
} from './request-context';
import { sanitizeErrorCode } from './structured-logger';

/**
 * BL-24: annotates thrown route errors with a sanitized code before exception
 * filters turn them into responses. The middleware falls back to a
 * status-derived code for unmatched routes (404) that never reach an
 * interceptor.
 */
@Injectable()
export class RequestErrorCodeInterceptor implements NestInterceptor {
  intercept(
    executionContext: ExecutionContext,
    next: CallHandler
  ): Observable<unknown> {
    const request = executionContext
      .switchToHttp()
      .getRequest<RequestContextCarrier>();

    return next.handle().pipe(
      catchError((error: unknown) => {
        const context = getRequestContext() ?? request?.requestContext;
        if (context) {
          context.errorCode = sanitizeErrorCode(error);
        }
        return throwError(() => error);
      })
    );
  }
}
