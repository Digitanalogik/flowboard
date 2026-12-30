import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { AssigneeResponseDto } from '../assignees/assignees.dto';
import { Task, TaskPriority } from '../database/entities';
import { ErrorResponseDto, ResourceDto } from '../responses.dto';
import { WorkflowStateResponseDto } from '../states/states.dto';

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
  @IsUUID('4')
  stateId: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('4')
  assigneeId?: string | null;

  @ApiProperty({ enum: TaskPriority, enumName: 'TaskPriority' })
  @IsEnum(TaskPriority)
  priority: TaskPriority;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @IsDateString({ strict: true })
  dueDate?: string | null;
}

@ApiSchema({ additionalProperties: false })
export class UpdateTaskDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional({ maxLength: 20_000 })
  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  description?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID('4')
  stateId?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('4')
  assigneeId?: string | null;

  @ApiPropertyOptional({ enum: TaskPriority, enumName: 'TaskPriority' })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @IsDateString({ strict: true })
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
  @IsUUID('4')
  stateId: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  targetIndex: number;
}

export class TaskQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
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

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  archived?: boolean;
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
