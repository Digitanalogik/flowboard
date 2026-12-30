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
import { TaskPriority } from '../database/entities';

export class CreateTaskDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 200)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  description?: string;

  @IsUUID('4')
  stateId: string;

  @IsOptional()
  @IsUUID('4')
  assigneeId?: string | null;

  @IsEnum(TaskPriority)
  priority: TaskPriority;

  @IsOptional()
  @IsDateString({ strict: true })
  dueDate?: string | null;
}

export class UpdateTaskDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 200)
  title?: string;
  @IsOptional() @IsString() @MaxLength(20_000) description?: string;
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID('4')
  stateId?: string;
  @IsOptional() @IsUUID('4') assigneeId?: string | null;
  @IsOptional() @IsEnum(TaskPriority) priority?: TaskPriority;
  @IsOptional() @IsDateString({ strict: true }) dueDate?: string | null;
}

export class MoveTaskDto {
  @IsUUID('4') stateId: string;
  @Type(() => Number)
  @IsInt()
  @Min(0)
  targetIndex: number;
}

export class TaskQueryDto {
  @IsOptional() @IsUUID('4') stateId?: string;
  @IsOptional() @IsString() assigneeId?: string;
  @IsOptional() @IsEnum(TaskPriority) priority?: TaskPriority;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  archived?: boolean;
}
