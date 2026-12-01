// Merging Ping's state between two machines (Mac = instance 1, tablet = instance 2).
// Rules: union of everything; a deletion marker ("tomb") newer than an entry removes it;
// for jobs the furthest-along status wins (done > cancelled > active > awaiting).
const T = (x) => (typeof x === 'number' ? x : Date.parse(x || 0) || 0);
const RANK = { awaiting: 0, active: 1, cancelled: 2, done: 3 };

export function markDeleted(state, kind, key) {
  state.tomb ||= {}; state.tomb[`${kind}:${key}`] = Date.now();
}
export const isDeleted = (state, kind, key, addedAt) => { const t = state.tomb?.[`${kind}:${key}`]; return t !== undefined && t >= T(addedAt); };

export function merge(a = {}, b = {}) {
  const tomb = { ...(a.tomb || {}) };
  for (const [k, v] of Object.entries(b.tomb || {})) tomb[k] = Math.max(tomb[k] || 0, v);
  const dead = (kind, key, addedAt) => { const t = tomb[`${kind}:${key}`]; return t !== undefined && t >= T(addedAt); };   // no marker = not deleted

  const mapMerge = (kind, x = {}, y = {}, timeOf) => {
    const out = {};
    for (const [k, v] of [...Object.entries(x), ...Object.entries(y)]) {
      if (!out[k] || timeOf(v) > timeOf(out[k])) out[k] = v;
    }
    for (const [k, v] of Object.entries(out)) if (dead(kind, k, timeOf(v))) delete out[k];
    return out;
  };

  const allowed = mapMerge('allowed', a.allowed, b.allowed, v => T(v.since));
  const pending = mapMerge('pending', a.pending, b.pending, v => T(v.at));
  const devQueue = mapMerge('devq', a.devQueue, b.devQueue, v => T(v.at));
  const contactsT = { ...(a.contactsT || {}) };
  for (const [k, v] of Object.entries(b.contactsT || {})) contactsT[k] = Math.max(contactsT[k] || 0, v);
  const contacts = {};
  for (const [k, v] of [...Object.entries(a.contacts || {}), ...Object.entries(b.contacts || {})]) contacts[k] = v;
  for (const k of Object.keys(contacts)) if (dead('contact', k, contactsT[k] || 0)) delete contacts[k];
  // b's value wins for a contact only if b set it later
  for (const [k, v] of Object.entries(b.contacts || {})) if ((b.contactsT?.[k] || 0) >= (a.contactsT?.[k] || 0) && contacts[k]) contacts[k] = v;

  const ownersT = { ...(a.ownersT || {}) };
  for (const [k, v] of Object.entries(b.ownersT || {})) ownersT[k] = Math.max(ownersT[k] || 0, v);
  const owners = [...new Set([...(a.owners || []), ...(b.owners || [])])].filter(o => !dead('owner', o, ownersT[o] || 0));

  const jobsById = {};
  for (const j of [...(a.jobs || []), ...(b.jobs || [])]) {
    const cur = jobsById[j.id];
    if (!cur || (RANK[j.status] ?? 0) > (RANK[cur.status] ?? 0)) jobsById[j.id] = j;
  }
  const jobs = Object.values(jobsById).filter(j => !dead('job', j.id, j.created || 0));

  return {
    ...a, ...b,
    allowed, pending, devQueue, contacts, contactsT, owners, ownersT, jobs, tomb,
    paused: T(b.pausedAt) > T(a.pausedAt) ? !!b.paused : !!a.paused,
    pausedAt: Math.max(T(a.pausedAt), T(b.pausedAt)),
    nextId: Math.max(a.nextId || 1, b.nextId || 1),
  };
}

/** Ids carry the machine digit in the last place so two machines never collide. */
export function newId(state, instance) {
  const id = (state.nextId || 1) * 10 + instance;
  state.nextId = (state.nextId || 1) + 1;
  return id;
}
