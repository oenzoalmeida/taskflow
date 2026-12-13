// Critical Path Method for a finite dependency graph. No I/O or app state.
export function analyze(tasks) {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new TypeError('tasks must be a non-empty array');
  }
  const graph = new Map();
  for (const task of tasks) {
    if (!task || typeof task.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(task.id)
        || !Number.isSafeInteger(task.duration) || task.duration <= 0
        || !Array.isArray(task.dependsOn)) {
      throw new TypeError('each task needs a valid id, positive integer duration and dependsOn array');
    }
    if (graph.has(task.id)) throw new Error('duplicate task ID: ' + task.id);
    graph.set(task.id, {
      id: task.id, duration: task.duration, dependencies: [...task.dependsOn],
      successors: [], incoming: task.dependsOn.length, es: 0, parent: null,
    });
  }

  for (const task of graph.values()) {
    const seen = new Set();
    for (const id of task.dependencies) {
      const source = graph.get(id);
      if (!source) throw new Error('unknown dependency for task ' + task.id);
      if (seen.has(id)) throw new Error('duplicate dependency for task ' + task.id);
      seen.add(id);
      source.successors.push(task);
    }
  }

  const order = [...graph.values()].filter(task => task.incoming === 0);
  let duration = 0;
  let endpoint = null;
  for (let i = 0; i < order.length; i++) {
    const task = order[i];
    task.ef = task.es + task.duration;
    if (!Number.isSafeInteger(task.ef)) throw new Error('project duration exceeds safe integer range');
    if (task.ef > duration) {
      duration = task.ef;
      endpoint = task;
    }
    for (const next of task.successors) {
      if (task.ef > next.es) {
        next.es = task.ef;
        next.parent = task;
      }
      if (--next.incoming === 0) order.push(next);
    }
  }
  if (order.length !== graph.size) throw new Error('circular dependency: cannot compute a schedule');

  for (let i = order.length - 1; i >= 0; i--) {
    const task = order[i];
    task.lf = duration;
    for (const next of task.successors) task.lf = Math.min(task.lf, next.ls);
    task.ls = task.lf - task.duration;
  }

  const criticalPath = [];
  for (let task = endpoint; task !== null; task = task.parent) criticalPath.push(task.id);
  criticalPath.reverse();
  const schedule = [...graph.values()].map(task => ({
    id: task.id, earliestStart: task.es, earliestFinish: task.ef, latestStart: task.ls,
    latestFinish: task.lf, slack: task.ls - task.es,
  }));
  return { duration, criticalPath, criticalTaskIds: schedule.filter(t => t.slack === 0).map(t => t.id), schedule };
}
