import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'workflow_states' })
export class WorkflowState {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ length: 100 }) name: string;
  @Column({ length: 20, default: '#64748b' }) color: string;
  @Index()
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
@Index('idx_tasks_state_archive_position', [
  'stateId',
  'archivedAt',
  'position',
])
export class Task {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ length: 200 }) title: string;
  @Column({ type: 'text', default: '' }) description: string;

  @Index()
  @Column({ name: 'state_id', type: 'uuid' })
  stateId: string;
  @ManyToOne(() => WorkflowState, { eager: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'state_id' })
  state: WorkflowState;

  @Index()
  @Column({ name: 'assignee_id', type: 'uuid', nullable: true })
  assigneeId: string | null;
  @ManyToOne(() => Assignee, {
    eager: true,
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'assignee_id' })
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
  @Index()
  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
