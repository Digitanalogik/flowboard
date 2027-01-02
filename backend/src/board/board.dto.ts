import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  Equals,
  IsArray,
  IsBoolean,
  IsEnum,
  IsHexColor,
  IsInt,
  IsObject,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { TaskPriority } from '../database/entities';
import { MAX_WORKFLOW_STATES } from '../states/states.dto';
import { ISO_DATE, IsCalendarDateConstraint } from '../tasks/tasks.dto';

/** The column still has room to count up from here. */
const MAX_POSITION = 1_000_000_000;
/** All that the column holds, because every edit of a task adds one. */
const MAX_VERSION = 2_147_483_647;

const trimmed = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const nullable = () => ValidateIf((_, value) => value !== null);

const ISO_MOMENT = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

/** `Date` reads 30 February as 2 March, and PostgreSQL refuses it. */
function isRealMoment(value: string): boolean {
  const date = new Date(value);
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 19) === value.slice(0, 19)
  );
}

/** Only links the rows of one file: an import gives every row a new id. */
const FILE_ID = /^[\w-]{1,64}$/;

@ValidatorConstraint({ name: 'isMoment', async: false })
class IsMomentConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      typeof value === 'string' && ISO_MOMENT.test(value) && isRealMoment(value)
    );
  }

  defaultMessage(): string {
    return '$property must be a UTC time such as 2027-01-02T10:00:00.000Z';
  }
}

class BoardRowDto {
  @ApiProperty()
  @Matches(FILE_ID)
  id: string;

  @ApiProperty({ format: 'date-time' })
  @Validate(IsMomentConstraint)
  createdAt: string;

  @ApiProperty({ format: 'date-time' })
  @Validate(IsMomentConstraint)
  updatedAt: string;
}

@ApiSchema({ additionalProperties: false })
export class BoardStateDto extends BoardRowDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @trimmed()
  @IsString()
  @Length(1, 100)
  name: string;

  @ApiProperty({ description: 'Hex color' })
  @IsHexColor()
  color: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(MAX_POSITION)
  position: number;

  @ApiProperty()
  @IsBoolean()
  isCompletionState: boolean;
}

@ApiSchema({ additionalProperties: false })
export class BoardAssigneeDto extends BoardRowDto {
  @ApiProperty({ minLength: 1, maxLength: 120 })
  @trimmed()
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiProperty({ description: 'Hex color' })
  @IsHexColor()
  avatarColor: string;
}

@ApiSchema({ additionalProperties: false })
export class BoardTaskDto extends BoardRowDto {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @trimmed()
  @IsString()
  @Length(1, 200)
  title: string;

  @ApiProperty({ maxLength: 20_000 })
  @IsString()
  @MaxLength(20_000)
  description: string;

  @ApiProperty()
  @Matches(FILE_ID)
  stateId: string;

  @ApiProperty({ type: String, nullable: true })
  @nullable()
  @Matches(FILE_ID)
  assigneeId: string | null;

  @ApiProperty({ enum: TaskPriority, enumName: 'TaskPriority' })
  @IsEnum(TaskPriority)
  priority: TaskPriority;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  @nullable()
  @Matches(ISO_DATE)
  @Validate(IsCalendarDateConstraint)
  dueDate: string | null;

  @ApiProperty({ type: 'integer', minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(MAX_POSITION)
  position: number;

  @ApiProperty({ type: 'integer', minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  version: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  @nullable()
  @Validate(IsMomentConstraint)
  archivedAt: string | null;
}

/**
 * A whole board: what the export returns and what the import takes. The version
 * that runs in the browser alone reads and writes the same file.
 */
@ApiSchema({ additionalProperties: false })
export class BoardFileDto {
  @ApiProperty({ type: String, enum: ['flowboard'] })
  @Equals('flowboard')
  format: 'flowboard';

  @ApiProperty({ type: 'integer', enum: [1] })
  @Equals(1)
  version: 1;

  @ApiProperty({ format: 'date-time' })
  @Validate(IsMomentConstraint)
  exportedAt: string;

  @ApiProperty({
    type: [BoardStateDto],
    minItems: 1,
    maxItems: MAX_WORKFLOW_STATES,
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_WORKFLOW_STATES)
  // `ValidateNested` alone lets a list inside the list through.
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BoardStateDto)
  states: BoardStateDto[];

  @ApiProperty({ type: [BoardAssigneeDto] })
  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BoardAssigneeDto)
  assignees: BoardAssigneeDto[];

  @ApiProperty({ type: [BoardTaskDto] })
  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BoardTaskDto)
  tasks: BoardTaskDto[];
}

/** A board that an import replaced. */
@ApiSchema({ additionalProperties: false })
export class BoardBackupDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    type: 'integer',
    description: 'Grows with every replaced board, also when a clock does not',
  })
  number: number;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: 'integer' })
  states: number;

  @ApiProperty({ type: 'integer' })
  assignees: number;

  @ApiProperty({ type: 'integer' })
  tasks: number;
}
