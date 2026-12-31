import {
  BadRequestException,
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
  ApiCreatedResponse,
  ApiOkResponse,
  ApiNoContentResponse,
  ApiBody,
  ApiQuery,
} from '@nestjs/swagger';
import { normalizeUuid } from '../common';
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
  @ApiQuery({
    name: 'moveTasksToStateId',
    required: false,
    schema: { type: 'string', format: 'uuid' },
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('moveTasksToStateId', new ParseUUIDPipe({ optional: true }))
    moveTasksToStateId: string | undefined,
    @Body() body?: DeleteStateDto
  ) {
    // Strict proxies, CDNs, and M2M clients may strip the DELETE body, so the
    // destination can also arrive via the query string. A bodyless request
    // leaves `body` nil; normalize it before resolving the destination.
    // `@IsOptional()` admits an explicit JSON `null`, which stays an omitted
    // destination (the service treats it as falsy) instead of a conflict.
    const dto: DeleteStateDto = body ?? {};
    if (moveTasksToStateId !== undefined) {
      const bodyDestination = dto.moveTasksToStateId;
      if (
        bodyDestination !== undefined &&
        bodyDestination !== null &&
        normalizeUuid(bodyDestination) !== normalizeUuid(moveTasksToStateId)
      ) {
        throw new BadRequestException(
          'Conflicting moveTasksToStateId in query and body'
        );
      }
      dto.moveTasksToStateId = moveTasksToStateId;
    }
    return this.service.remove(id, dto);
  }
}
