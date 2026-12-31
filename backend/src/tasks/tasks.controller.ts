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
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiNoContentResponse,
} from '@nestjs/swagger';
import { ApiBadRequest, ApiResourceId, ApiConflict } from '../responses.dto';
import {
  TaskConflictResponseDto,
  TaskResponseDto,
  CreateTaskDto,
  MoveTaskDto,
  TaskQueryDto,
  UpdateTaskDto,
} from './tasks.dto';
import { TasksService } from './tasks.service';

@ApiTags('tasks')
@Controller('tasks')
export class TasksController {
  constructor(private readonly service: TasksService) {}

  @Get()
  @ApiBadRequest()
  @ApiOkResponse({ type: [TaskResponseDto] })
  async findAll(@Query() query: TaskQueryDto) {
    return (await this.service.findAll(query)).map(TaskResponseDto.from);
  }

  @Get(':id')
  @ApiResourceId()
  @ApiOkResponse({ type: TaskResponseDto })
  async findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return TaskResponseDto.from(await this.service.findOne(id));
  }

  @Post()
  @ApiBadRequest()
  @ApiConflict()
  @ApiCreatedResponse({ type: TaskResponseDto })
  async create(@Body() dto: CreateTaskDto) {
    return TaskResponseDto.from(await this.service.create(dto));
  }

  @Patch(':id')
  @ApiResourceId()
  @ApiConflictResponse({
    description: 'Version or concurrent modification conflict',
    type: TaskConflictResponseDto,
  })
  @ApiOkResponse({ type: TaskResponseDto })
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTaskDto
  ) {
    return TaskResponseDto.from(await this.service.update(id, dto));
  }

  @Patch(':id/move')
  @ApiResourceId()
  @ApiConflict()
  @ApiOkResponse({ type: TaskResponseDto })
  async move(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MoveTaskDto
  ) {
    return TaskResponseDto.from(await this.service.move(id, dto));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @ApiResourceId()
  @ApiConflict()
  @ApiOkResponse({ type: TaskResponseDto })
  async archive(@Param('id', new ParseUUIDPipe()) id: string) {
    return TaskResponseDto.from(await this.service.archive(id));
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @ApiResourceId()
  @ApiConflict()
  @ApiOkResponse({ type: TaskResponseDto })
  async restore(@Param('id', new ParseUUIDPipe()) id: string) {
    return TaskResponseDto.from(await this.service.restore(id));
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
