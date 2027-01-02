import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { AssigneeResponseDto } from '../assignees/assignees.dto';
import { Task, TaskPriority } from '../database/entities';
import { ErrorResponseDto, ResourceDto } from '../responses.dto';
import { WorkflowStateResponseDto } from '../states/states.dto';

export const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function isCalendarDate(value: string): boolean {
  const [y, m, d] = value.split('-').map(Number);
  // PostgreSQL has no year zero, and Date.UTC() maps 0-99 to 1900-1999, so
  // set the full year explicitly instead.
  if (y === 0) return false;
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

@ValidatorConstraint({ name: 'isCalendarDate', async: false })
export class IsCalendarDateConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && isCalendarDate(value);
  }

  defaultMessage(): string {
    return '$property must be a valid calendar date (YYYY-MM-DD)';
  }
}

@ApiSchema({ additionalProperties: false })
export class CreateTaskDto {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 200)
  title: string;

  @ApiPropertyOptional({ maxLength: 20_000 })
  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  description?: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  stateId: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @ApiProperty({ enum: TaskPriority, enumName: 'TaskPriority' })
  @IsEnum(TaskPriority)
  priority: TaskPriority;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @Matches(ISO_DATE)
  @Validate(IsCalendarDateConstraint)
  dueDate?: string | null;
}

@ApiSchema({ additionalProperties: false })
export class UpdateTaskDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional({ maxLength: 20_000 })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(20_000)
  description?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  stateId?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional({ enum: TaskPriority, enumName: 'TaskPriority' })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @Matches(ISO_DATE)
  @Validate(IsCalendarDateConstraint)
  dueDate?: string | null;

  @ApiPropertyOptional({ type: 'integer', minimum: 1 })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

@ApiSchema({ additionalProperties: false })
export class MoveTaskDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  stateId: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  @Transform(({ value }) =>
    typeof value === 'string' &&
    value.trim() !== '' &&
    /^\d+$/.test(value.trim())
      ? Number(value.trim())
      : value
  )
  @IsInt()
  @Min(0)
  targetIndex: number;
}

export class TaskQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  stateId?: string;

  @ApiPropertyOptional({ description: 'Assignee UUID or unassigned' })
  @IsOptional()
  @IsString()
  assigneeId?: string;

  @ApiPropertyOptional({ enum: TaskPriority, enumName: 'TaskPriority' })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'], default: 'false' })
  @IsOptional()
  @IsIn(['true', 'false'], { message: 'archived must be "true" or "false"' })
  archived?: 'true' | 'false';
}

@ApiSchema({ additionalProperties: false })
export class TaskResponseDto extends ResourceDto {
  @ApiProperty()
  title: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ format: 'uuid' })
  stateId: string;

  @ApiProperty({ type: WorkflowStateResponseDto })
  state: WorkflowStateResponseDto;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  assigneeId: string | null;

  @ApiProperty({ type: AssigneeResponseDto, nullable: true })
  assignee: AssigneeResponseDto | null;

  @ApiProperty({ enum: TaskPriority, enumName: 'TaskPriority' })
  priority: TaskPriority;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  dueDate: string | null;

  @ApiProperty({ type: 'integer', minimum: 0 })
  position: number;

  @ApiProperty({ type: 'integer', minimum: 1, readOnly: true })
  version: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: Date | null;

  static from(task: Task): TaskResponseDto {
    return {
      id: task.id,
      title: task.title,
      description: task.description,
      stateId: task.stateId,
      state: WorkflowStateResponseDto.from(task.state),
      assigneeId: task.assigneeId,
      assignee: task.assignee ? AssigneeResponseDto.from(task.assignee) : null,
      priority: task.priority,
      dueDate: task.dueDate,
      position: task.position,
      version: task.version,
      archivedAt: task.archivedAt,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    };
  }
}

@ApiSchema({ additionalProperties: false })
export class TaskConflictResponseDto extends ErrorResponseDto {
  @ApiPropertyOptional({ type: TaskResponseDto })
  currentTask?: TaskResponseDto;
}
