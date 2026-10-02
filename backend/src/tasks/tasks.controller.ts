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
import { ApiTags } from '@nestjs/swagger';
import {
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
  @Get() findAll(@Query() query: TaskQueryDto) {
    return this.service.findAll(query);
  }
  @Get(':id') findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.findOne(id);
  }
  @Post() create(@Body() dto: CreateTaskDto) {
    return this.service.create(dto);
  }
  @Patch(':id') update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTaskDto
  ) {
    return this.service.update(id, dto);
  }
  @Patch(':id/move') move(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MoveTaskDto
  ) {
    return this.service.move(id, dto);
  }
  @Post(':id/archive') archive(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.archive(id);
  }
  @Post(':id/restore') restore(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.restore(id);
  }
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.remove(id);
  }
}
