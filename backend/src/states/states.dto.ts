import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsHexColor,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';
import { WorkflowState } from '../database/entities';
import { ResourceDto } from '../responses.dto';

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
}

@ApiSchema({ additionalProperties: false })
export class UpdateStateDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  name?: string;

  @ApiPropertyOptional({ description: 'Hex color' })
  @IsOptional()
  @IsHexColor()
  color?: string;
}

@ApiSchema({ additionalProperties: false })
export class ReorderStatesDto {
  @ApiProperty({
    type: 'array',
    items: { type: 'string', format: 'uuid' },
    minItems: 1,
    uniqueItems: true,
  })
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  stateIds: string[];
}

@ApiSchema({ additionalProperties: false })
export class DeleteStateDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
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
