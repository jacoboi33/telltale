// Entry point. Owns the single state object; later tasks add the mutators
// (select, selectFinding, addSessions, setActiveSession, setError) and renderers.
import { createState } from './state.js';

const state = createState();

export function getState() {
  return state;
}
