import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsHexColor,
  IsOptional,
  IsString,
  Length,
  ValidateIf,
} from 'class-validator';
import { Assignee } from '../database/entities';
import { ResourceDto } from '../responses.dto';

@ApiSchema({ additionalProperties: false })
export class CreateAssigneeDto {
  @ApiProperty({ minLength: 1, maxLength: 120 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiPropertyOptional({ description: 'Hex color' })
  @IsOptional()
  @IsHexColor()
  avatarColor?: string;
}

@ApiSchema({ additionalProperties: false })
export class UpdateAssigneeDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 120 })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ description: 'Hex color' })
  @ValidateIf((_, value) => value !== undefined)
  @IsHexColor()
  avatarColor?: string;
}

@ApiSchema({ additionalProperties: false })
export class AssigneeResponseDto extends ResourceDto {
  @ApiProperty()
  name: string;

  @ApiProperty()
  avatarColor: string;

  static from(person: Assignee): AssigneeResponseDto {
    const { id, name, avatarColor, createdAt, updatedAt } = person;
    return { id, name, avatarColor, createdAt, updatedAt };
  }
}
