import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'workflow_states' })
@Check('chk_workflow_states_position_non_negative', '"position" >= 0')
@Unique('uq_workflow_states_position', ['position'], {
  deferrable: 'INITIALLY DEFERRED',
})
@Index('uq_workflow_states_lower_name', { synchronize: false })
export class WorkflowState {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ length: 100 }) name: string;
  @Column({ length: 20, default: '#64748b' }) color: string;
  @Index('idx_workflow_states_position')
  @Column({ type: 'integer' })
  position: number;
  @Column({ name: 'is_completion_state', default: false })
  isCompletionState: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity({ name: 'assignees' })
export class Assignee {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ length: 120 }) name: string;
  @Column({ name: 'avatar_color', length: 20, default: '#6366f1' })
  avatarColor: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

export enum TaskPriority {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}

@Entity({ name: 'tasks' })
@Check('chk_tasks_position_non_negative', '"position" >= 0')
@Check('chk_tasks_version_positive', '"version" >= 1')
@Unique('uq_tasks_state_active_position', ['stateId', 'activePosition'], {
  deferrable: 'INITIALLY DEFERRED',
})
@Index('idx_tasks_state_archive_position', [
  'stateId',
  'archivedAt',
  'position',
])
export class Task {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ length: 200 }) title: string;
  @Column({ type: 'text', default: '' }) description: string;

  @Index('idx_tasks_state')
  @Column({ name: 'state_id', type: 'uuid' })
  stateId: string;
  @ManyToOne(() => WorkflowState, { eager: true, onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'state_id',
    foreignKeyConstraintName: 'tasks_state_id_fkey',
  })
  state: WorkflowState;

  @Index('idx_tasks_assignee')
  @Column({ name: 'assignee_id', type: 'uuid', nullable: true })
  assigneeId: string | null;
  @ManyToOne(() => Assignee, {
    eager: true,
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({
    name: 'assignee_id',
    foreignKeyConstraintName: 'tasks_assignee_id_fkey',
  })
  assignee: Assignee | null;

  // BL-12: bind the entity to the enum type name the baseline migration
  // already creates (`task_priority_enum`). Without it TypeORM derives
  // `tasks_priority_enum` and reports pending DDL for the column.
  @Column({
    type: 'enum',
    enum: TaskPriority,
    enumName: 'task_priority_enum',
    default: TaskPriority.MEDIUM,
  })
  priority: TaskPriority;
  @Column({ name: 'due_date', type: 'date', nullable: true }) dueDate:
    string | null;
  @Column({ type: 'integer' }) position: number;
  @Column({ type: 'integer', default: 1 }) version: number;
  @Index('idx_tasks_archived')
  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt: Date | null;
  // PostgreSQL computes this key. Keep it out of ordinary reads and writes.
  @Column({
    name: 'active_position',
    type: 'integer',
    nullable: true,
    generatedType: 'STORED',
    asExpression: 'CASE WHEN "archived_at" IS NULL THEN "position" END',
    select: false,
    insert: false,
    update: false,
  })
  declare readonly activePosition?: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
