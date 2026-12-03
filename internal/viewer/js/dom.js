// The two small DOM builders every renderer uses. Text goes in with textContent only.

/** An element with an optional class and text. */
export function h(tag, className, content) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (content !== undefined) e.textContent = content;
  return e;
}

/** The span of chips for a list of { text, tone, unavailable }, or null when there are none. */
export function chipsNode(chips) {
  if (chips.length === 0) return null;
  const wrap = h('span', 'chips');
  for (const c of chips) wrap.append(h('span', `chip chip--${c.tone}${c.unavailable ? ' unavailable' : ''}`, c.text));
  return wrap;
}
