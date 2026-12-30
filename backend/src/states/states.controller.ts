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
  ApiBody,
} from '@nestjs/swagger';
import { ApiBadRequest, ApiResourceId, ApiConflict } from '../responses.dto';
import {
  WorkflowStateResponseDto,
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

  @Get()
  @ApiOkResponse({ type: [WorkflowStateResponseDto] })
  async findAll() {
    return (await this.service.findAll()).map(WorkflowStateResponseDto.from);
  }

  @Post()
  @ApiBadRequest()
  @ApiConflict()
  @ApiCreatedResponse({ type: WorkflowStateResponseDto })
  async create(@Body() dto: CreateStateDto) {
    return WorkflowStateResponseDto.from(await this.service.create(dto));
  }

  @Patch('reorder')
  @ApiBadRequest()
  @ApiConflict()
  @ApiOkResponse({ type: [WorkflowStateResponseDto] })
  async reorder(@Body() dto: ReorderStatesDto) {
    return (await this.service.reorder(dto)).map(WorkflowStateResponseDto.from);
  }

  @Patch(':id')
  @ApiResourceId()
  @ApiConflict()
  @ApiOkResponse({ type: WorkflowStateResponseDto })
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateStateDto
  ) {
    return WorkflowStateResponseDto.from(await this.service.update(id, dto));
  }

  @Delete(':id')
  @ApiResourceId()
  @ApiConflict()
  @ApiBody({ type: DeleteStateDto, required: false })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DeleteStateDto
  ) {
    return this.service.remove(id, dto);
  }
}
