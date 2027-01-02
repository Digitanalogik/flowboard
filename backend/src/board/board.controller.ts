import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { getPrincipal } from '../auth/request-principal';
import { hasRole } from '../auth/roles';
import { ApiBadRequest, ApiConflict, ErrorResponseDto } from '../responses.dto';
import { BoardFileDto } from './board.dto';
import { BoardService } from './board.service';

@ApiTags('board')
@Controller('board')
export class BoardController {
  constructor(private readonly service: BoardService) {}

  @Get('export')
  @ApiOkResponse({ type: BoardFileDto })
  export(): Promise<BoardFileDto> {
    return this.service.export();
  }

  /** Deletes everybody's board, so a member is not enough. */
  @Post('import')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBadRequest()
  @ApiConflict()
  @ApiForbiddenResponse({
    description: 'The caller is not an admin',
    type: ErrorResponseDto,
  })
  @ApiNoContentResponse()
  import(@Req() request: object, @Body() file: BoardFileDto): Promise<void> {
    if (!hasRole(getPrincipal(request)?.roles ?? [], 'admin')) {
      throw new ForbiddenException('Forbidden');
    }
    return this.service.replace(file);
  }
}
