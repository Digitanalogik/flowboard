import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiTags,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiNoContentResponse,
} from '@nestjs/swagger';
import { ApiBadRequest, ApiResourceId, ApiConflict } from '../responses.dto';
import {
  AssigneeResponseDto,
  CreateAssigneeDto,
  UpdateAssigneeDto,
} from './assignees.dto';
import { AssigneesService } from './assignees.service';

@ApiTags('assignees')
@Controller('assignees')
export class AssigneesController {
  constructor(private readonly service: AssigneesService) {}

  @Get()
  @ApiOkResponse({ type: [AssigneeResponseDto] })
  async findAll() {
    return (await this.service.findAll()).map(AssigneeResponseDto.from);
  }

  @Post()
  @ApiBadRequest()
  @ApiConflict()
  @ApiCreatedResponse({ type: AssigneeResponseDto })
  async create(@Body() dto: CreateAssigneeDto) {
    return AssigneeResponseDto.from(await this.service.create(dto));
  }

  @Patch(':id')
  @ApiResourceId()
  @ApiConflict()
  @ApiOkResponse({ type: AssigneeResponseDto })
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateAssigneeDto
  ) {
    return AssigneeResponseDto.from(await this.service.update(id, dto));
  }

  @Delete(':id')
  @ApiResourceId()
  @ApiConflict()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.remove(id);
  }
}
