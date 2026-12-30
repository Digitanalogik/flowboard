import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';

export class ResourceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt: Date;
}

export class ErrorResponseDto {
  @ApiProperty({ type: 'integer' })
  statusCode: number;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
  })
  message: string | string[];

  @ApiPropertyOptional()
  error?: string;
}

export function ApiBadRequest() {
  return ApiBadRequestResponse({
    description: 'Invalid request',
    type: ErrorResponseDto,
  });
}

export function ApiResourceId() {
  return applyDecorators(
    ApiParam({ name: 'id', format: 'uuid', type: String }),
    ApiBadRequest(),
    ApiNotFoundResponse({
      description: 'Resource not found',
      type: ErrorResponseDto,
    })
  );
}

export function ApiConflict() {
  return ApiConflictResponse({
    description: 'Resource or concurrent modification conflict',
    type: ErrorResponseDto,
  });
}
