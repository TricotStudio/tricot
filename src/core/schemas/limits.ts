// How much each field holds. The schemas check these before a call reaches the
// store, and the store checks them again as the last line, so one number
// answers for people, agents and the tests.

// The ceiling for prose: free text a person writes or pastes (a doc's worth
// and far more). It bounds abuse only, as other accounts on the computer can
// reach the port, so a field of prose never makes someone cut what they paste.
const PROSE = 1_000_000;

export const LIMITS = {
  blocks: 300,
  text: PROSE, // a note block's
  diagram: 50_000, // a diagram's source: what the page can draw (Mermaid's own maxTextSize), and every pin check reads it
  columns: 20,
  rows: 300,
  cell: 2_000,
  items: 300,
  itemText: 500,
  title: 120,
  url: 2_000,
  pins: 500, // per canvas
  pages: 100, // of a board's Sketchbook
  asked: PROSE, // what a person asked the agent that made a page to show, kept on it: the request, tidied
  quote: 1_000, // a pinned excerpt: a selection, not prose, and every line about its pin repeats it
  pinnedCells: 200,
  prompt: PROSE, // a pin's, which becomes a task's detail
  area: 60,
  focus: 50, // files in a diff's focus
  boardTitle: 200,
  goal: 2_000, // named whole in every list of boards and every board an agent reads: a board's framing, never prose
  standing: 1_500, // the status: short enough to read at a glance, long enough to stand in for the decisions
  comment: PROSE,
  message: PROSE, // in a thread
  messageImages: 6, // the pictures a person sends with one
  toldFiles: 50, // the files an agent's tell in a thread names as touched
  filePath: 500, // one of them
  topics: 5, // the topics of a thread's work one call names (core/topics.ts)
  topic: 40, // one of them
  threadTopics: 10, // a thread keeps
  request: PROSE, // an ask on the board context, or on a page
  lensName: 24,
  lensBrief: 2_000, // repeated in a thread's first update and in get_thread: a sentence or two on how to answer
  note: PROSE,
  longNote: PROSE, // what a person says when they defer, explore or answer
  rationale: 4_000,
  reason: 500, // why an option no longer applies
  optionLabel: 200,
  optionDescription: 4_000,
  options: 26,
  criterion: 120,
  criteria: 12,
  askNames: 10,
  name: 60, // of a person or an agent
  revision: 200,
  affects: 12, // decisions one names as ones it could affect
  affectWhy: 200, // why it could affect one
  revisit: 50, // decisions a person asks to be checked at once, after deciding one
  pinContext: 200, // the words around pinned text
  moves: 500,
  skills: 300, // an agent reports at most this many
  skillName: 60,
  skillDescription: 200, // longer ones are clipped
  skillInstructions: 8_000, // of a Tricot skill
  tricotSkills: 100,
  step: 160, // a line an agent's harness sends while it works (server/steps.ts)
  stepId: 120, // a harness's session or subagent id
} as const;
