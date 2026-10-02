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
import { ApiTags } from '@nestjs/swagger';
import {
  CreateStateDto,
  DeleteStateDto,
  ReorderStatesDto,
  UpdateStateDto,
} from './states.dto';
import { StatesService } from './states.service';

@ApiTags('states')
@Controller('states')
export class StatesController {
  constructor(private readonly service: StatesService) {}
  @Get() findAll() {
    return this.service.findAll();
  }
  @Post() create(@Body() dto: CreateStateDto) {
    return this.service.create(dto);
  }
  @Patch('reorder') reorder(@Body() dto: ReorderStatesDto) {
    return this.service.reorder(dto);
  }
  @Patch(':id') update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateStateDto
  ) {
    return this.service.update(id, dto);
  }
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DeleteStateDto
  ) {
    return this.service.remove(id, dto);
  }
}
