/**
 * timeline.js — Run timeline + DAG branching core (Phase 5 · T5.5).
 *
 * Turns the flat event log into an ordered step list with branch checkpoints.
 * A checkpoint is any event flagged `payload.checkpoint` (or type
 * 'session_checkpoint' / 'git_branch'); steps after a checkpoint attach to that
 * branch, producing a DAG the UI can render and fork.
 */

export function nodeId(e, index) {
  return e.id || `${e.type}:${index}`;
}

export function buildTimeline({ events = [] } = {}) {
  const nodes = [];
  const edges = [];
  const branches = [];
  let head = null;
  let branchId = 0;

  events.forEach((e, index) => {
    const id = nodeId(e, index);
    const isCheckpoint =
      e.type === 'session_checkpoint' || e.type === 'git_branch' || !!(e.payload && e.payload.checkpoint);

    nodes.push({ id, kind: e.type, ts: e.ts ?? null, label: e.payload?.label ?? null });

    if (isCheckpoint) {
      branchId += 1;
      branches.push({ id: `branch-${branchId}`, from: id, at: index });
      if (head) edges.push({ from: head, to: id, kind: 'checkpoint' });
      head = id;
      return;
    }

    if (head) edges.push({ from: head, to: id, kind: 'step' });
    else if (index > 0) edges.push({ from: nodeId(events[index - 1], index - 1), to: id, kind: 'step' });
    head = id;
  });

  return {
    nodes,
    edges,
    branches,
    heads: [head].filter(Boolean),
    fork(checkpointId) {
      const cp = nodes.find(n => n.id === checkpointId && branches.some(b => b.from === checkpointId));
      if (!cp) return null;
      return { branch: branches.find(b => b.from === checkpointId), from: cp.id };
    },
  };
}
