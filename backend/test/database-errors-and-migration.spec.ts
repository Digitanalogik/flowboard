import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { QueryFailedError, QueryRunner } from 'typeorm';
import {
  DatabaseExceptionFilter,
  normalizeUuid,
  sortUniqueIds,
  translateDatabaseError,
} from '../src/common';
import { OrderingConstraintsAndTaskVersion1740000000000 } from '../src/database/migrations/1740000000000-OrderingConstraintsAndTaskVersion';

function makeQueryFailedError(driverError: {
  code?: string;
  constraint?: string;
  detail?: string;
}): QueryFailedError {
  return new QueryFailedError('SELECT 1', [], driverError as unknown as Error);
}

describe('DatabaseExceptionFilter & translateDatabaseError', () => {
  it('translates 23505 unique violations using constraint-specific messages', () => {
    const stateName = translateDatabaseError(
      makeQueryFailedError({
        code: '23505',
        constraint: 'uq_workflow_states_lower_name',
      })
    );
    expect(stateName).toBeInstanceOf(ConflictException);
    expect(stateName?.message).toBe(
      'A workflow state with this name already exists'
    );

    const statePos = translateDatabaseError(
      makeQueryFailedError({
        code: '23505',
        constraint: 'uq_workflow_states_position',
      })
    );
    expect(statePos).toBeInstanceOf(ConflictException);
    expect(statePos?.message).toBe(
      'Workflow state ordering conflict; please retry'
    );

    const taskPos = translateDatabaseError(
      makeQueryFailedError({
        code: '23505',
        constraint: 'uq_tasks_state_active_position',
      })
    );
    expect(taskPos).toBeInstanceOf(ConflictException);
    expect(taskPos?.message).toBe('Task ordering conflict; please retry');

    const generic = translateDatabaseError(
      makeQueryFailedError({ code: '23505' })
    );
    expect(generic).toBeInstanceOf(ConflictException);
  });

  it('translates 23503 foreign key violations cleanly', () => {
    const restricted = translateDatabaseError(
      makeQueryFailedError({
        code: '23503',
        detail:
          'Key (id)=(11111111-1111-4111-8111-111111111111) is still referenced from table "tasks".',
      })
    );
    expect(restricted).toBeInstanceOf(ConflictException);

    const missingParent = translateDatabaseError(
      makeQueryFailedError({
        code: '23503',
        detail:
          'Key (state_id)=(11111111-1111-4111-8111-111111111111) is not present in table "workflow_states".',
      })
    );
    expect(missingParent).toBeInstanceOf(BadRequestException);
  });

  it('translates 23514 check violations and 40001 / 40P01 concurrency errors', () => {
    expect(
      translateDatabaseError(makeQueryFailedError({ code: '23514' }))
    ).toBeInstanceOf(BadRequestException);
    expect(
      translateDatabaseError(makeQueryFailedError({ code: '40001' }))
    ).toBeInstanceOf(ConflictException);
    expect(
      translateDatabaseError(makeQueryFailedError({ code: '40P01' }))
    ).toBeInstanceOf(ConflictException);
    expect(
      translateDatabaseError(makeQueryFailedError({ code: '42P01' }))
    ).toBeNull();
  });

  it('sends mapped HTTP status/body and sanitizes unhandled QueryFailedError codes', () => {
    const filter = new DatabaseExceptionFilter();
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch(makeQueryFailedError({ code: '40P01' }), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.CONFLICT,
        message: 'Concurrent modification conflict; please retry',
      })
    );

    status.mockClear();
    json.mockClear();
    const loggerSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    filter.catch(makeQueryFailedError({ code: 'XX000' }), host);
    expect(loggerSpy).toHaveBeenCalledTimes(1);
    loggerSpy.mockRestore();
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    });
  });

  it('canonicalizes, deduplicates, and sorts UUIDs in deterministic ascending order', () => {
    expect(normalizeUuid('AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    );
    expect(
      sortUniqueIds([
        'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB',
        'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        '11111111-1111-4111-8111-111111111111',
      ])
    ).toEqual([
      '11111111-1111-4111-8111-111111111111',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    ]);
  });
});

describe('OrderingConstraintsAndTaskVersion migration', () => {
  it('diagnoses invalid negative and duplicate rows before running DDL', async () => {
    const migration = new OrderingConstraintsAndTaskVersion1740000000000();
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'st-neg', name: 'Bad', position: -1 }])
      .mockResolvedValueOnce([{ position: 0, count: 2, ids: ['st-1', 'st-2'] }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 't-neg', state_id: 'st-1', position: -2 }])
      .mockResolvedValueOnce([
        { state_id: 'st-1', position: 1, count: 2, ids: ['t-1', 't-2'] },
      ])
      .mockResolvedValueOnce([]);

    await expect(
      migration.up({ query } as unknown as QueryRunner)
    ).rejects.toThrow(/Cannot apply ordering constraints/);

    // Only the 6 diagnostic queries ran; zero ALTER TABLE DDL ran
    expect(query).toHaveBeenCalledTimes(6);
  });

  it('rejects noncontiguous workflow_states and active tasks positions before DDL', async () => {
    const migration = new OrderingConstraintsAndTaskVersion1740000000000();
    const query = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          count: 2,
          min_position: 0,
          max_position: 2,
          distinct_positions: 2,
          positions: [0, 2],
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          state_id: 'st-1',
          count: 2,
          min_position: 0,
          max_position: 2,
          distinct_positions: 2,
          positions: [0, 2],
        },
      ]);

    await expect(
      migration.up({ query } as unknown as QueryRunner)
    ).rejects.toThrow(
      /workflow_states positions are noncontiguous[\s\S]*active tasks have noncontiguous positions/
    );

    expect(query).toHaveBeenCalledTimes(6);
  });

  it('applies constraints cleanly when diagnostics pass and reverts all DDL in down()', async () => {
    const migration = new OrderingConstraintsAndTaskVersion1740000000000();
    const upQueries: string[] = [];
    const upRunner = {
      query: jest.fn(async (sql: string) => {
        upQueries.push(sql.replace(/\s+/g, ' ').trim());
        return [];
      }),
    } as unknown as QueryRunner;

    await migration.up(upRunner);
    expect(
      upQueries.some(sql =>
        sql.includes('ADD COLUMN "version" integer NOT NULL DEFAULT 1')
      )
    ).toBe(true);
    expect(
      upQueries.some(sql =>
        sql.includes('ADD COLUMN "active_position" integer GENERATED ALWAYS AS')
      )
    ).toBe(true);
    expect(
      upQueries.some(sql =>
        sql.includes(
          'UNIQUE ("state_id", "active_position") DEFERRABLE INITIALLY DEFERRED'
        )
      )
    ).toBe(true);
    expect(
      upQueries.some(sql =>
        sql.includes('UNIQUE ("position") DEFERRABLE INITIALLY DEFERRED')
      )
    ).toBe(true);

    const downQueries: string[] = [];
    const downRunner = {
      query: jest.fn(async (sql: string) => {
        downQueries.push(sql.replace(/\s+/g, ' ').trim());
        return [];
      }),
    } as unknown as QueryRunner;
    await migration.down(downRunner);
    expect(
      downQueries.some(sql =>
        sql.includes(
          'DROP CONSTRAINT IF EXISTS "uq_tasks_state_active_position"'
        )
      )
    ).toBe(true);
    expect(
      downQueries.some(sql =>
        sql.includes('DROP COLUMN IF EXISTS "active_position"')
      )
    ).toBe(true);
    expect(
      downQueries.some(sql => sql.includes('DROP COLUMN IF EXISTS "version"'))
    ).toBe(true);
  });
});
