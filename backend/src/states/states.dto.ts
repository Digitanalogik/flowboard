import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsHexColor,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateIf,
} from 'class-validator';
import { WorkflowState } from '../database/entities';
import { ResourceDto } from '../responses.dto';

/**
 * BL-22 · Workspace column ceiling (`AUD-37`).
 *
 * Enforced on `POST /api/states` (`409`) and mirrored by `@ArrayMaxSize` on
 * `ReorderStatesDto` (`400`), so a board that was created inside the limit can
 * never become un-reorderable. The value is the widest board measured by the
 * `scale-benchmark` integration spec; widen it only with fresh measurements.
 */
export const MAX_WORKFLOW_STATES = 50;

@ApiSchema({ additionalProperties: false })
export class CreateStateDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  name: string;

  @ApiProperty({ description: 'Hex color' })
  @IsHexColor()
  color: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Marks the column as terminal: tasks in it are never reported as overdue',
  })
  @IsOptional()
  @IsBoolean()
  isCompletionState?: boolean;
}

@ApiSchema({ additionalProperties: false })
export class UpdateStateDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  name?: string;

  @ApiPropertyOptional({ description: 'Hex color' })
  @ValidateIf((_, value) => value !== undefined)
  @IsHexColor()
  color?: string;

  @ApiPropertyOptional({
    description:
      'Marks the column as terminal; omitted leaves the stored value intact',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isCompletionState?: boolean;
}

@ApiSchema({ additionalProperties: false })
export class ReorderStatesDto {
  @ApiProperty({
    type: 'array',
    items: { type: 'string', format: 'uuid' },
    minItems: 1,
    maxItems: MAX_WORKFLOW_STATES,
    uniqueItems: true,
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_WORKFLOW_STATES)
  @IsUUID(undefined, { each: true })
  stateIds: string[];
}

@ApiSchema({ additionalProperties: false })
export class DeleteStateDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  moveTasksToStateId?: string;
}

@ApiSchema({ additionalProperties: false })
export class WorkflowStateResponseDto extends ResourceDto {
  @ApiProperty()
  name: string;

  @ApiProperty()
  color: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  position: number;

  @ApiProperty()
  isCompletionState: boolean;

  static from(state: WorkflowState): WorkflowStateResponseDto {
    return {
      id: state.id,
      name: state.name,
      color: state.color,
      position: state.position,
      isCompletionState: state.isCompletionState,
      createdAt: state.createdAt,
      updatedAt: state.updatedAt,
    };
  }
}
