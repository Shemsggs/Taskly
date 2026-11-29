'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  closestCorners, DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin,
  useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type KeyboardCoordinateGetter, type Over,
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
type Card = { id: string; title: string; status: Status; version: number };
const motionEase = 'cubic-bezier(.16, 1, .3, 1)';
function pageRect(node: Element) {
  const rect = node.getBoundingClientRect();
  return new DOMRect(rect.x + window.scrollX, rect.y + window.scrollY, rect.width, rect.height);
}

export function ProjectProgress({ completed, total }: { completed: number; total: number }) {
  const fraction = total ? completed / total : 0;
  return <div className="project-progress">
    <svg className="project-progress-ring" viewBox="0 0 44 44" aria-hidden="true">
      <circle cx="22" cy="22" r="18" />
      <circle cx="22" cy="22" r="18" pathLength="1" strokeDasharray={`${fraction} 1`} />
    </svg>
    <div><span>Progress</span><strong key={fraction} className="metric-value">{Math.round(fraction * 100)}%</strong>
      <span className="hint">{completed} of {total} complete</span><i className="progress-track" aria-hidden="true">
        <span style={{ transform: `scaleX(${fraction})` }} /></i></div>
  </div>;
}

export function BoardSummary({ tasks }: { tasks: Card[] }) {
  const counts = { todo: 0, in_progress: 0, done: 0 };
  for (const { status } of tasks) counts[status]++;
  return <div className="board-summary">
    <ProjectProgress completed={counts.done} total={tasks.length} />
    {statuses.map(({ id, label }) => <div className="board-metric" key={id}><span>{label}</span>
      <strong key={counts[id]} className="metric-value">{counts[id]}</strong></div>)}
  </div>;
}

const collisionDetection: CollisionDetection = (args) => {
  if (!args.pointerCoordinates) return closestCorners(args);
  const collisions = pointerWithin(args);
  const card = collisions.find(({ id }) => args.droppableContainers.find((container) => container.id === id)?.data.current?.sortable);
  return card ? [card] : collisions;
};

const boardKeyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') return sortableKeyboardCoordinates(event, args);
  event.preventDefault();
  const { active, collisionRect, droppableRects, over } = args.context;
  if (!active || !collisionRect) return;
  const current = over?.data.current?.status ?? active.data.current?.status;
  const index = statuses.findIndex(({ id }) => id === current);
  const target = statuses[index + (event.code === 'ArrowRight' ? 1 : -1)];
  const lane = target && droppableRects.get(target.id);
  if (!lane) return;
  const y = Math.max(lane.top, Math.min(collisionRect.top, lane.bottom - collisionRect.height));
  return { x: lane.left, y };
};

function dropTarget(over: Over) {
  return over.data.current?.title ?? statuses.find(({ id }) => id === over.id)?.label;
}

export function Kanban<T extends Card>({ tasks, readOnly, saving, pendingId, renderTask, onMove, onAdd }: {
  tasks: T[];
  readOnly: boolean;
  saving: boolean;
  pendingId?: string;
  renderTask: (task: T, handle?: ReactNode) => ReactNode;
  onMove: (task: T, status: Status, placement: Placement, restoreFocus: boolean) => void;
  onAdd?: (status: Status) => void;
}) {
  const [drag, setDrag] = useState<{ task: T; snapshot: T[] }>();
  const grid = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const dropStart = useRef<{ id: string; rect: DOMRect }>(null);
  const layout = useRef<{ cards: Map<string, DOMRect>; versions: Map<string, number>; pendingId?: string }>(null);
  const [reduce, setReduce] = useState(false);
  useLayoutEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduce(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: boardKeyboardCoordinates, scrollBehavior: reduce ? 'instant' : 'smooth' }),
  );

  useLayoutEffect(() => {
    if (drag || !grid.current) return;
    const previous = layout.current;
    const nodes = [...grid.current.querySelectorAll<HTMLElement>('[data-card-id]')];
    const next = new Map(nodes.map((node) => [node.dataset.cardId!, pageRect(node)]));
    const versions = new Map(tasks.map(({ id, version }) => [id, version]));
    layout.current = { cards: next, versions, pendingId };
    const fromDrop = dropStart.current;
    dropStart.current = null;
    if (!previous || reduce) return;
    for (const node of nodes) {
      const id = node.dataset.cardId!;
      const card = node.firstElementChild;
      if (!card) continue;
      const before = fromDrop?.id === id ? fromDrop.rect : previous.cards.get(id);
      const after = next.get(id)!;
      if (!before) {
        card.animate([{ opacity: .4, translate: '0 8px' }, { opacity: 1, translate: '0 0' }], { duration: 200, easing: motionEase });
      } else {
        const x = before.left - after.left, y = before.top - after.top;
        if (Math.abs(x) > 1 || Math.abs(y) > 1) {
          card.animate([{ translate: `${x}px ${y}px`, scale: id === pendingId ? '1.02' : '1' },
            { translate: '0 0', scale: '1' }], { duration: 250, easing: motionEase });
        }
        if (id !== pendingId && id !== previous.pendingId && previous.versions.get(id) !== versions.get(id)) {
          card.animate([{ boxShadow: 'inset 0 0 0 2px var(--control-border)' }, { boxShadow: 'inset 0 0 0 2px transparent' }],
            { duration: 1200, easing: motionEase });
        }
      }
    }
  }, [tasks, drag, pendingId, reduce]);

  function drop({ over, activatorEvent }: DragEndEvent) {
    setDrag(undefined);
    if (!drag || !over || over.id === drag.task.id) return;
    const hovered = drag.snapshot.find((task) => task.id === over.id);
    const status = hovered?.status ?? statuses.find(({ id }) => id === over.id)?.id;
    if (!status) return;
    const column = drag.snapshot.filter((task) => task.status === status);
    const destination = column.filter((task) => task.id !== drag.task.id);
    const index = hovered ? column.indexOf(hovered) : destination.length;
    if (drag.task.status === status && column.indexOf(drag.task) === index) return;
    if (ghost.current) dropStart.current = { id: drag.task.id, rect: pageRect(ghost.current) };
    onMove(drag.task, status, {
      previousId: destination[index - 1]?.id ?? null,
      nextId: destination[index]?.id ?? null,
    }, activatorEvent instanceof KeyboardEvent);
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
        return <Column key={id} id={id} label={label} cards={column} disabled={readOnly || saving} dragging={!!drag}
          onAdd={onAdd ? () => onAdd(id) : undefined}>
          {column.length ? column.map((task) => <SortableCard key={task.id} task={task} readOnly={readOnly} saving={saving} reduce={reduce}>
            {(handle) => renderTask(task, handle)}
          </SortableCard>) : <p className="empty-column">{drag ? 'Drop task here' : 'No tasks'}</p>}
        </Column>;
      })}
    </div>
    <DragOverlay dropAnimation={null}>
      {drag && <div className="drag-preview" ref={ghost} aria-hidden inert>{renderTask(drag.task)}</div>}
    </DragOverlay>
  </DndContext>;
}

function Column({ id, label, cards, disabled, dragging, onAdd, children }: {
  id: Status; label: string; cards: Card[]; disabled: boolean; dragging: boolean; onAdd?: () => void; children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled, data: { status: id } });
  return <section ref={setNodeRef} className="board-column" aria-label={label} data-drop-over={isOver || undefined} data-drag-active={dragging || undefined}>
    <h2 className="column-name"><i data-status={id} aria-hidden />{label}<span className="column-count">{cards.length}</span></h2>
    <SortableContext items={cards.map(({ id }) => id)} strategy={verticalListSortingStrategy}>
      {children}
    </SortableContext>
    <div className="board-drop-slot" aria-hidden="true">Drop here</div>
    {onAdd && <button className="text-button column-add" aria-label={`Add task to ${label}`} type="button" disabled={dragging} onClick={onAdd}>+ Add task</button>}
  </section>;
}

function SortableCard({ task, readOnly, saving, reduce, children }: {
  task: Card; readOnly: boolean; saving: boolean; reduce: boolean; children: (handle?: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging, isOver } =
    useSortable({ id: task.id, data: { title: task.title, status: task.status }, disabled: readOnly || saving });
  return <div className="sortable-card" ref={setNodeRef} data-card-id={task.id} data-dragging={isDragging || undefined}
    data-drop-over={(isOver && !isDragging) || undefined}
    style={{ transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined, transition: reduce ? undefined : transition }}>
    {children(readOnly ? undefined : <button type="button" className="drag-handle" ref={setActivatorNodeRef}
      {...attributes} {...listeners} aria-label={`Drag ${task.title}`}>
      <GripVertical size={18} aria-hidden />
    </button>)}
  </div>;
}
