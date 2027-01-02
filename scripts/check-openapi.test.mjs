import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const backend = createRequire(
  new URL('../backend/package.json', import.meta.url)
);
const { Test } = backend('@nestjs/testing');
const { DataSource } = backend('typeorm');
const ts = backend('typescript');
const { TasksService } = backend('./dist/tasks/tasks.service');
const { AppModule } = backend('./dist/app.module');
const { configureApp } = backend('./dist/configure-app');
const { AppDataSource } = backend('./dist/database/data-source');

let app;
let document;
before(async () => {
  // Use the Nest CLI build (including its AST plugin), with an unconnected
  // DataSource in place of TypeORM's connection factory.
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(AppDataSource)
    .compile();
  app = module.createNestApplication();
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const response = await fetch(`${await app.getUrl()}/api/docs-json`);
  assert.equal(response.status, 200);
  document = await response.json();
});
after(() => app?.close());

test('HTTP responses project only public fields, including nested relations', async t => {
  const resource = {
    id: 'resource',
    createdAt: new Date(0),
    updatedAt: new Date(1),
  };
  const state = {
    ...resource,
    name: 'To do',
    color: '#111111',
    position: 0,
    isCompletionState: false,
  };
  const assignee = { ...resource, name: 'Alex', avatarColor: '#112233' };
  const task = {
    ...resource,
    title: 'Review',
    description: '',
    stateId: state.id,
    state,
    assigneeId: assignee.id,
    assignee,
    priority: 'HIGH',
    dueDate: null,
    position: 0,
    version: 3,
    archivedAt: null,
  };
  t.mock.method(app.get(TasksService), 'findAll', async () => [
    {
      ...task,
      active_position: 0,
      state: { ...state, privateColumn: 'hidden' },
      assignee: { ...assignee, privateColumn: 'hidden' },
    },
  ]);
  const response = await fetch(`${await app.getUrl()}/api/tasks`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), JSON.parse(JSON.stringify([task])));
});

// Method, route, success status, response and (when present) request.
const operations = [
  ['get', 'health', 200, 'HealthDto'],
  ['get', 'health/live', 200, 'LivenessDto'],
  ['get', 'health/ready', 200, 'ReadinessDto'],
  ['get', 'states', 200, 'WorkflowStateResponseDto[]'],
  ['post', 'states', 201, 'WorkflowStateResponseDto', 'CreateStateDto'],
  [
    'patch',
    'states/reorder',
    200,
    'WorkflowStateResponseDto[]',
    'ReorderStatesDto',
  ],
  ['patch', 'states/{id}', 200, 'WorkflowStateResponseDto', 'UpdateStateDto'],
  ['delete', 'states/{id}', 204, null, 'DeleteStateDto'],
  ['get', 'assignees', 200, 'AssigneeResponseDto[]'],
  ['post', 'assignees', 201, 'AssigneeResponseDto', 'CreateAssigneeDto'],
  ['patch', 'assignees/{id}', 200, 'AssigneeResponseDto', 'UpdateAssigneeDto'],
  ['delete', 'assignees/{id}', 204],
  ['get', 'tasks', 200, 'TaskResponseDto[]'],
  ['get', 'tasks/{id}', 200, 'TaskResponseDto'],
  ['post', 'tasks', 201, 'TaskResponseDto', 'CreateTaskDto'],
  ['patch', 'tasks/{id}', 200, 'TaskResponseDto', 'UpdateTaskDto'],
  ['patch', 'tasks/{id}/move', 200, 'TaskResponseDto', 'MoveTaskDto'],
  ['post', 'tasks/{id}/archive', 200, 'TaskResponseDto'],
  ['post', 'tasks/{id}/restore', 200, 'TaskResponseDto'],
  ['delete', 'tasks/{id}', 204],
  ['get', 'board/export', 200, 'BoardFileDto'],
  ['post', 'board/import', 204, null, 'BoardFileDto'],
  ['get', 'board/backups', 200, 'BoardBackupDto[]'],
  ['post', 'board/backups/{id}/restore', 204],
];

// BL-49 auth session operations: the browser handshake redirects (302) and the
// logout revokes with 204, so they carry no JSON success body except session.
const authOperations = [
  ['get', 'auth/session', 200, 'SessionResponseDto'],
  ['get', 'auth/login', 302],
  ['get', 'auth/callback', 302],
  ['post', 'auth/logout', 204],
];

function ref(name) {
  return { $ref: '#/components/schemas/' + name };
}

function checkBody(body, name, label) {
  const expected = name.endsWith('[]')
    ? { type: 'array', items: ref(name.slice(0, -2)) }
    : ref(name);
  assert.deepEqual(
    body?.content?.['application/json']?.schema,
    expected,
    label
  );
  const component = document.components.schemas[name.replace('[]', '')];
  assert.ok(Object.keys(component?.properties ?? {}).length, name);
}

test('OpenAPI 3.1 covers all 24 resource operations, request bodies and statuses', () => {
  assert.match(document.openapi, /^3\.1\.\d+$/);
  const methods = Object.values(document.paths).flatMap(path =>
    Object.keys(path)
  );
  assert.equal(methods.length, operations.length + authOperations.length);

  for (const [method, path, status, output, input] of operations) {
    const label = method + ' /api/' + path;
    const operation = document.paths['/api/' + path]?.[method];
    assert.ok(operation, label);
    const { requestBody, responses, parameters } = operation;
    if (input) {
      checkBody(requestBody, input, label);
      assert.equal(requestBody.required, method !== 'delete', label);
      assert.equal(
        document.components.schemas[input].additionalProperties,
        false,
        input
      );
    } else assert.equal(requestBody, undefined, label);

    if (output) checkBody(responses[status], output, label);
    else {
      assert.ok(responses[204], label);
      assert.equal(responses[204].content, undefined, label);
    }

    const errors = [];
    if (method !== 'get' || path.startsWith('tasks')) errors.push(400);
    if (path.includes('{id}')) {
      // BL-23: DELETE /api/states/{id} additionally documents the optional
      // moveTasksToStateId query fallback for body-stripping proxies.
      const queryParameters =
        method === 'delete' && path === 'states/{id}'
          ? [
              {
                name: 'moveTasksToStateId',
                in: 'query',
                required: false,
                schema: { type: 'string', format: 'uuid' },
              },
            ]
          : [];
      const headers = path.startsWith('board/')
        ? [
            {
              name: 'X-Board-Revision',
              in: 'header',
              description: 'From the export of the board that this replaces',
              required: true,
              schema: { type: 'string' },
            },
          ]
        : [];
      assert.deepEqual(
        parameters,
        [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
          ...queryParameters,
          ...headers,
        ],
        label
      );
      errors.push(404);
    }
    if (method !== 'get') errors.push(409);
    for (const code of errors) {
      const schemaName =
        code === 409 && method === 'patch' && path === 'tasks/{id}'
          ? 'TaskConflictResponseDto'
          : 'ErrorResponseDto';
      checkBody(responses[code], schemaName, label + ' ' + code);
    }
  }
});

test('OpenAPI 3.1 documents the auth session handshake and logout operations', () => {
  for (const [method, path, status, output] of authOperations) {
    const label = method + ' /api/' + path;
    const operation = document.paths['/api/' + path]?.[method];
    assert.ok(operation, label);
    assert.ok(operation.responses[status], label + ' ' + status);
    if (output) checkBody(operation.responses[status], output, label);
    assert.equal(operation.requestBody, undefined, label);
    for (const code of [400, 401, 403, 503]) {
      if (operation.responses[code]) {
        checkBody(
          operation.responses[code],
          'ErrorResponseDto',
          label + ' ' + code
        );
      }
    }
  }
  assert.deepEqual(
    document.paths['/api/auth/login'].get.parameters.map(parameter => [
      parameter.name,
      parameter.in,
      parameter.required,
    ]),
    [
      ['returnTo', 'query', false],
      ['prompt', 'query', false],
    ]
  );
  assert.deepEqual(
    Object.keys(document.paths['/api/auth/callback'].get.responses).sort(),
    ['302', '401', '503']
  );
  assert.deepEqual(
    Object.keys(document.paths['/api/auth/logout'].post.responses).sort(),
    ['204', '401', '403']
  );
});

test('task filters, formats and constraints are preserved', () => {
  const parameters = document.paths['/api/tasks'].get.parameters;
  const query = Object.fromEntries(
    parameters.map(({ name, required, schema, in: location }) => {
      assert.equal(location, 'query');
      assert.equal(required, false);
      return [name, schema];
    })
  );
  assert.deepEqual(query, {
    stateId: { type: 'string', format: 'uuid' },
    assigneeId: { type: 'string' },
    priority: ref('TaskPriority'),
    search: { type: 'string', maxLength: 200 },
    archived: { type: 'string', enum: ['true', 'false'], default: 'false' },
  });
  const schemas = document.components.schemas;
  for (const name of ['CreateTaskDto', 'UpdateTaskDto', 'TaskResponseDto']) {
    const fields = schemas[name].properties;
    assert.equal(fields.assigneeId.format, 'uuid');
    assert.equal(fields.dueDate.format, 'date');
    assert.equal(fields.stateId.format, 'uuid');
  }
  assert.equal(
    schemas.TaskResponseDto.properties.archivedAt.format,
    'date-time'
  );
  assert.equal(schemas.CreateTaskDto.properties.description.maxLength, 20000);
  assert.deepEqual(schemas.UpdateTaskDto.properties.expectedVersion, {
    type: 'integer',
    minimum: 1,
  });
  assert.deepEqual(schemas.MoveTaskDto.properties.targetIndex, {
    type: 'integer',
    minimum: 0,
  });
  assert.equal(
    schemas.ReorderStatesDto.properties.stateIds.items.format,
    'uuid'
  );
});

// Translate only the JSON Schema constructs used by Flowboard. Unsupported
// shapes must fail the check instead of degrading to an unchecked type.
function wireType(schema) {
  assert.ok(!('nullable' in schema), 'Use JSON Schema null in OpenAPI 3.1');
  if (schema.$ref) {
    assert.match(schema.$ref, /^#\/components\/schemas\/\w+$/);
    return 'Wire[' + JSON.stringify(schema.$ref.split('/').at(-1)) + ']';
  }
  if (schema.enum)
    return schema.enum.map(value => JSON.stringify(value)).join(' | ');
  if (schema.allOf) return schema.allOf.map(wireType).join(' & ');
  const alternatives = schema.anyOf ?? schema.oneOf;
  if (alternatives) return alternatives.map(wireType).join(' | ');
  if (Array.isArray(schema.type))
    return schema.type.map(type => wireType({ type })).join(' | ');
  if (schema.type === 'object') {
    const fields = Object.entries(schema.properties);
    assert.ok(fields.length, 'Empty object schema');
    return (
      '{' +
      fields
        .map(([name, value]) => {
          const optional = schema.required?.includes(name) ? '' : '?';
          return JSON.stringify(name) + optional + ': ' + wireType(value);
        })
        .join(', ') +
      '}'
    );
  }
  if (schema.type === 'array') return 'Array<' + wireType(schema.items) + '>';
  if (schema.type === 'integer') return 'number';
  assert.ok(
    ['string', 'number', 'boolean', 'null'].includes(schema.type),
    JSON.stringify(schema)
  );
  return schema.type;
}

const contracts = {
  TaskPriority: 'UI.Priority',
  TaskResponseDto: 'UI.Task',
  WorkflowStateResponseDto: 'UI.WorkflowState',
  AssigneeResponseDto: 'UI.Assignee',
  CreateTaskDto: 'UI.TaskInput',
  UpdateTaskDto: 'UI.UpdateTaskInput',
  TaskConflictResponseDto: 'UI.TaskConflictResponse',
  MoveTaskDto: 'UI.MoveTaskInput',
  CreateStateDto: 'UI.StateInput',
  UpdateStateDto: 'Partial<UI.StateInput>',
  ReorderStatesDto: 'UI.ReorderStatesInput',
  DeleteStateDto: 'UI.DeleteStateInput',
  CreateAssigneeDto: 'UI.AssigneeInput',
  UpdateAssigneeDto: 'Partial<UI.AssigneeInput>',
  SessionResponseDto: 'UI.SessionInfo',
  SessionPrincipalDto: 'UI.SessionPrincipal',
  BoardFileDto: 'UI.BoardFile',
  BoardStateDto: 'UI.WorkflowState',
  BoardAssigneeDto: 'UI.Assignee',
  BoardTaskDto: 'UI.BoardTask',
  BoardBackupDto: 'UI.BoardBackup',
};

test('DTOs match frontend/src/types.ts including optional keys, nulls and enums', () => {
  const wire = wireType({
    type: 'object',
    properties: document.components.schemas,
    required: Object.keys(document.components.schemas),
  });
  const checks = Object.entries(contracts).map(
    ([dto, ui]) => `type Check${dto} = Expect<Equal<Wire['${dto}'], ${ui}>>;`
  );
  // Explicit Swagger annotations can mask changes to TypeScript declarations.
  for (const name of Object.keys(document.components.schemas)) {
    if (name.endsWith('Dto')) {
      checks.push(
        `type CheckDeclared${name} = Expect<Equal<Wire['${name}'], Json<InstanceType<Models['${name}']>>>>;`
      );
    }
  }
  // Compile a virtual file alongside types.ts. Exact equality also rejects
  // added optional fields that plain two-way assignability would miss.
  const source = `
    import type * as UI from './types';
    type Models = typeof import('../../backend/dist/tasks/tasks.dto')
      & typeof import('../../backend/dist/states/states.dto')
      & typeof import('../../backend/dist/assignees/assignees.dto')
      & typeof import('../../backend/dist/health/health.dto')
      & typeof import('../../backend/dist/responses.dto')
      & typeof import('../../backend/dist/board/board.dto')
      & typeof import('../../backend/dist/auth/auth.dto');
    type Json<T> = T extends Date ? string
      : T extends string ? \`\${T}\`
      : T extends object ? { [K in keyof T]: Json<T[K]> } : T;
    type Wire = ${wire};
    type Expect<T extends true> = T;
    type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
      (<T>() => T extends B ? 1 : 2) ? true : false;
    ${checks.join('\n')}
  `;
  const file = fileURLToPath(
    new URL('../frontend/src/openapi-check.ts', import.meta.url)
  );
  const options = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.Preserve,
  };
  const host = ts.createCompilerHost(options);
  const read = host.readFile;
  host.readFile = path => (path === file ? source : read(path));
  const program = ts.createProgram([file], options, host);
  const errors = ts.getPreEmitDiagnostics(program);
  assert.equal(
    errors.length,
    0,
    ts.formatDiagnosticsWithColorAndContext(errors, host)
  );
});
