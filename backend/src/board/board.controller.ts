import {
  applyDecorators,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiPreconditionFailedResponse,
  ApiPreconditionRequiredResponse,
  ApiTags,
} from '@nestjs/swagger';
import { getPrincipal } from '../auth/request-principal';
import { hasRole } from '../auth/roles';
import {
  ApiBadRequest,
  ApiConflict,
  ApiResourceId,
  ErrorResponseDto,
} from '../responses.dto';
import { BoardBackupDto, BoardFileDto } from './board.dto';
import { BoardService } from './board.service';

/** Names the exact board that an export returned. */
export const BOARD_REVISION_HEADER = 'X-Board-Revision';

const ApiAdmin = () =>
  ApiForbiddenResponse({
    description: 'The caller is not an admin',
    type: ErrorResponseDto,
  });

/** A write that deletes the board which the caller has seen. */
const ApiReplacesBoard = () =>
  applyDecorators(
    HttpCode(HttpStatus.NO_CONTENT),
    ApiHeader({
      name: BOARD_REVISION_HEADER,
      description: 'From the export of the board that this replaces',
      required: true,
      schema: { type: 'string' },
    }),
    ApiNoContentResponse(),
    ApiAdmin(),
    ApiConflict(),
    ApiPreconditionFailedResponse({
      description: 'The board has changed since that export',
      type: ErrorResponseDto,
    }),
    ApiPreconditionRequiredResponse({
      description: 'The revision is missing',
      type: ErrorResponseDto,
    })
  );

/** An import deletes everybody's board, so a member is not enough. */
function requireAdmin(request: object): void {
  if (!hasRole(getPrincipal(request)?.roles ?? [], 'admin')) {
    throw new ForbiddenException('Forbidden');
  }
}

function requireRevision(headers: Record<string, string | undefined>): string {
  const revision = headers[BOARD_REVISION_HEADER.toLowerCase()];
  if (!revision) {
    throw new HttpException(
      'Export the board first, and send its X-Board-Revision.',
      HttpStatus.PRECONDITION_REQUIRED
    );
  }
  return revision;
}

@ApiTags('board')
@Controller('board')
export class BoardController {
  constructor(private readonly service: BoardService) {}

  @Get('export')
  @ApiOkResponse({
    type: BoardFileDto,
    headers: {
      [BOARD_REVISION_HEADER]: {
        description: 'An import has to send this back',
        schema: { type: 'string' },
      },
    },
  })
  async export(
    @Res({ passthrough: true })
    response: {
      setHeader(name: string, value: string): void;
    }
  ): Promise<BoardFileDto> {
    const { file, revision } = await this.service.export();
    response.setHeader(BOARD_REVISION_HEADER, revision);
    return file;
  }

  @Post('import')
  @ApiReplacesBoard()
  @ApiBadRequest()
  import(
    @Req() request: object,
    @Headers() headers: Record<string, string | undefined>,
    @Body() file: BoardFileDto
  ): Promise<void> {
    requireAdmin(request);
    return this.service.import(file, requireRevision(headers));
  }

  /** The boards that an import replaced, the latest first. */
  @Get('backups')
  @ApiOkResponse({ type: [BoardBackupDto] })
  @ApiAdmin()
  backups(@Req() request: object): Promise<BoardBackupDto[]> {
    requireAdmin(request);
    return this.service.backups();
  }

  @Post('backups/:id/restore')
  @ApiReplacesBoard()
  @ApiResourceId()
  restore(
    @Req() request: object,
    @Headers() headers: Record<string, string | undefined>,
    @Param('id', ParseUUIDPipe) id: string
  ): Promise<void> {
    requireAdmin(request);
    return this.service.restore(id, requireRevision(headers));
  }
}
