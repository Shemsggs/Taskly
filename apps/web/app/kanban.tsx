'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  closestCorners, DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin,
  useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type Over,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { GripVertical } from 'lucide-react';

export const statuses = [
  { id: 'todo', label: 'To do' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'done', label: 'Done' },
] as const;
export type Status = typeof statuses[number]['id'];
export type Placement = { previousId: string | null; nextId: string | null };
type Card = { id: string; title: string; status: Status };

export function ProjectProgress({ completed, total }: { completed: number; total: number }) {
  const fraction = total ? completed / total : 0;
  return <div className="project-progress">
    <span>Progress</span>
    <strong>{completed} of {total} complete</strong>
    <div className="project-progress-track" aria-hidden><span style={{ transform: `scaleX(${fraction})` }} /></div>
  </div>;
}

const collisionDetection: CollisionDetection = (args) => {
  if (!args.pointerCoordinates) return closestCorners(args);
  const collisions = pointerWithin(args);
  const card = collisions.find(({ id }) => args.droppableContainers.find((container) => container.id === id)?.data.current?.sortable);
  return card ? [card] : collisions;
};

function dropTarget(over: Over) {
  return over.data.current?.title ?? statuses.find(({ id }) => id === over.id)?.label;
}

export function Kanban<T extends Card>({ tasks, readOnly, saving, renderTask, onMove }: {
  tasks: T[];
  readOnly: boolean;
  saving: boolean;
  renderTask: (task: T, handle?: ReactNode) => ReactNode;
  onMove: (task: T, status: Status, placement: Placement) => void;
}) {
  const [drag, setDrag] = useState<{ task: T; snapshot: T[] }>();
  const grid = useRef<HTMLDivElement>(null);
  const lastStatuses = useRef(new Map<string, Status>());
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useLayoutEffect(() => {
    const previous = lastStatuses.current;
    lastStatuses.current = new Map(tasks.map(({ id, status }) => [id, status]));
    if (!previous.size || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const changed = new Set(tasks.filter(({ id, status }) => previous.has(id) && previous.get(id) !== status).map(({ id }) => id));
    if (!changed.size) return;
    grid.current?.querySelectorAll<HTMLElement>('[data-card-id]').forEach((card) => {
      if (!card.dataset.cardId || !changed.has(card.dataset.cardId)) return;
      card.firstElementChild?.animate([
        { transform: 'translateY(-9px) scale(.985)', boxShadow: '0 0 0 1px var(--control-border)' },
        { transform: 'translateY(0) scale(1)', boxShadow: '0 0 0 1px transparent' },
      ], { duration: 370, easing: 'cubic-bezier(.16, 1, .3, 1)' });
    });
  }, [tasks]);

  function drop({ over }: DragEndEvent) {
    setDrag(undefined);
    if (!drag || !over || over.id === drag.task.id) return;
    const hovered = drag.snapshot.find((task) => task.id === over.id);
    const status = hovered?.status ?? statuses.find(({ id }) => id === over.id)?.id;
    if (!status) return;
    const column = drag.snapshot.filter((task) => task.status === status);
    const destination = column.filter((task) => task.id !== drag.task.id);
    const index = hovered ? column.indexOf(hovered) : destination.length;
    if (drag.task.status === status && column.indexOf(drag.task) === index) return;
    onMove(drag.task, status, {
      previousId: destination[index - 1]?.id ?? null,
      nextId: destination[index]?.id ?? null,
    });
  }

  return <DndContext id="taskly-kanban" sensors={sensors} collisionDetection={collisionDetection}
    accessibility={{
      screenReaderInstructions: { draggable: 'Press Space to pick up a card, use the arrow keys to move it, then press Space to drop it. Press Escape to cancel.' },
      announcements: {
        onDragStart: ({ active }) => `Picked up ${active.data.current?.title}.`,
        onDragOver: ({ active, over }) => over && over.id !== active.id ? `Over ${dropTarget(over)}.` : undefined,
        onDragEnd: ({ over }) => over ? 'Card dropped.' : 'Move canceled.',
        onDragCancel: () => 'Move canceled.',
      },
    }}
    onDragStart={({ active }) => {
      const task = tasks.find((item) => item.id === active.id);
      if (task) setDrag({ task, snapshot: tasks });
    }} onDragCancel={() => setDrag(undefined)} onDragEnd={drop}>
    <div className="board-grid" ref={grid}>
      {statuses.map(({ id, label }) => {
        const column = (drag?.snapshot ?? tasks).filter((task) => task.status === id);
        return <Column key={id} id={id} label={label} cards={column} disabled={readOnly || saving}>
          {column.length ? column.map((task) => <SortableCard key={task.id} task={task} readOnly={readOnly} saving={saving}>
            {(handle) => renderTask(task, handle)}
          </SortableCard>) : <p className="empty-column">{drag ? 'Drop task here' : 'No tasks'}</p>}
        </Column>;
      })}
    </div>
    <DragOverlay dropAnimation={null}>
      {drag && <div className="drag-preview" aria-hidden><GripVertical size={16} />{drag.task.title}</div>}
    </DragOverlay>
  </DndContext>;
}

function Column({ id, label, cards, disabled, children }: {
  id: Status; label: string; cards: Card[]; disabled: boolean; children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled });
  return <section ref={setNodeRef} className="board-column" aria-label={label} data-drop-over={isOver || undefined}>
    <h2 className="column-name"><i data-status={id} aria-hidden />{label}<span className="column-count">{cards.length}</span></h2>
    <SortableContext items={cards.map(({ id }) => id)} strategy={verticalListSortingStrategy}>
      {children}
    </SortableContext>
  </section>;
}

function SortableCard({ task, readOnly, saving, children }: {
  task: Card; readOnly: boolean; saving: boolean; children: (handle?: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging, isOver } =
    useSortable({ id: task.id, data: { title: task.title }, disabled: readOnly || saving });
  return <div className="sortable-card" ref={setNodeRef} data-card-id={task.id} data-dragging={isDragging || undefined}
    data-drop-over={(isOver && !isDragging) || undefined}
    style={{ transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined, transition }}>
    {children(readOnly ? undefined : <button type="button" className="drag-handle" ref={setActivatorNodeRef}
      {...attributes} {...listeners} aria-label={`Drag ${task.title}`}>
      <GripVertical size={18} aria-hidden />
    </button>)}
  </div>;
}
