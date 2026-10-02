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

export class CreateStateDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  name: string;

  @IsHexColor()
  color: string;
}

export class UpdateStateDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  name?: string;

  @IsOptional()
  @IsHexColor()
  color?: string;
}

export class ReorderStatesDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  stateIds: string[];
}

export class DeleteStateDto {
  @IsOptional()
  @IsUUID('4')
  moveTasksToStateId?: string;
}
