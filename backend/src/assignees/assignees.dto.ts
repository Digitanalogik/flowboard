import { Transform } from 'class-transformer';
import { IsHexColor, IsOptional, IsString, Length } from 'class-validator';

export class CreateAssigneeDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 120)
  name: string;

  @IsOptional()
  @IsHexColor()
  avatarColor?: string;
}

export class UpdateAssigneeDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsOptional()
  @IsHexColor()
  avatarColor?: string;
}
