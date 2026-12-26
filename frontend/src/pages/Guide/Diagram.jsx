import { sectionColor } from '../Play/format.js'

// One story, with a second take at turn 10 that became a branch. The new line
// is dashed as well as a different color.
function Branches() {
  return (
    <svg className="gd-branches" viewBox="0 18 340 148" role="img"
      aria-label="A line of story turns. Both lines share turns 1 to 9. Turn 10 has two takes. Take 1, accept the offer, continues the original line to turn 30. Take 2, refuse the offer, starts a new branch.">
      <path className="gd-shared" d="M14 62H118" />
      <path className="gd-line" d="M118 62H326" />
      <path className="gd-line gd-new" d="M118 62V128Q118 140 130 140H262" />
      <rect className="gd-turn" x="134" y="44" width="32" height="114" rx="8" />
      {[14, 27, 40, 53, 66, 79, 92, 105, 118].map((x) => (
        <circle key={x} className="gd-dot-shared" cx={x} cy="62" r="3.5" />
      ))}
      <circle className="gd-dot" cx="150" cy="62" r="6" />
      <circle className="gd-dot" cx="326" cy="62" r="5" />
      <circle className="gd-dot gd-new" cx="150" cy="140" r="6" />
      <circle className="gd-dot gd-new" cx="262" cy="140" r="5" />
      <text x="10" y="44" className="gd-strong">Turns 1 to 9</text>
      <text x="10" y="84">Shared by</text>
      <text x="10" y="99">both lines</text>
      <text x="150" y="34" textAnchor="middle" className="gd-strong">Turn 10</text>
      <text x="174" y="51" className="gd-strong">Take 1: accept the offer</text>
      <text x="174" y="82">Original line, to turn 30</text>
      <text x="174" y="129" className="gd-strong">Take 2: refuse the offer</text>
      <text x="174" y="160">New branch</text>
    </svg>
  )
}

// The order that `backend/app/context/builder.py` builds. `always` is false for
// a part that depends on the scene or on the scenario.
const PROMPT = [
  ['narrator', 'Narrator prompt', 'Every turn', true],
  ['world_state_guide', 'Rules for the stats', 'If there are stats', false],
  ['ai_instructions', 'AI Instructions', 'Every turn', true],
  ['persona', 'Your character', 'Every turn', true],
  ['plot_essentials', 'Plot Essentials', 'Every turn', true],
  ['history', 'Older story', 'As much as fits', false],
  ['authors_note', "Author's Note", 'Every turn', true],
  ['recent_history', 'Newest 3 actions', 'Every turn', true],
  ['story_summary', 'Story Summary', 'Every turn', true],
  ['world_lore', 'Story cards', 'If a trigger matches', false],
  ['used_memories', 'Memories', 'If close to the scene', false],
  ['world_state', 'Current stats', 'If there are stats', false],
]

function Prompt() {
  return (
    <ol className="gd-prompt">
      {PROMPT.map(([label, name, when, always]) => (
        <li key={label} className={`gd-part${label === 'history' ? ' gd-tall' : ''}`}
          style={{ borderLeftColor: sectionColor(label) }}>
          <span className="gd-strong">{name}</span>
          <span className="gd-when"><span aria-hidden="true">{always ? '●' : '○'}</span> {when}</span>
        </li>
      ))}
    </ol>
  )
}

function Budget() {
  return [['A short setup', 2000, '2,000', '14,000'], ['A long setup', 9000, '9,000', '7,000']].map(
    ([title, fixed, fixedText, restText]) => (
      <div key={title} className="gd-budget">
        <div className="gd-strong">{title}</div>
        <div className="gd-bar" aria-hidden="true">
          <span className="gd-fixed" style={{ width: `${(fixed / 16384) * 100}%` }} />
          <span className="gd-rest" style={{ background: sectionColor('history') }} />
        </div>
        <div className="gd-ends">
          <span>Fixed text: {fixedText} tokens</span>
          <span>Story and story cards: about {restText}</span>
        </div>
      </div>
    ),
  )
}

// Tokens on the first turn and in a long adventure. The sizes follow a built-in
// story at the default settings, rounded. The long adventure fills the budget.
const BUDGET = 16384
const BREAKDOWN = [
  ['history', 'Story', 350, 12700],
  ['world_state_guide', 'Stats: rules and current values', 1750, 1750],
  ['ai_instructions', 'AI Instructions', 440, 440],
  ['world_lore', 'Story cards', 400, 400],
  ['used_memories', 'Memories', 0, 350],
  ['story_summary', 'Story Summary', 0, 330],
  ['narrator', 'Narrator prompt and length hint', 140, 140],
  ['plot_essentials', 'Plot Essentials', 130, 130],
  ['authors_note', "Author's Note", 80, 80],
  ['persona', 'Your character', 50, 50],
]
const count = (n) => n.toLocaleString('en-US')

function Breakdown() {
  return (
    <>
      {[['First turn', 2], ['Long adventure', 3]].map(([title, column]) => (
        <div key={title} className="gd-budget">
          <div className="gd-ends">
            <span className="gd-strong">{title}</span>
            <span>{count(BREAKDOWN.reduce((sum, row) => sum + row[column], 0))} of {count(BUDGET)} tokens</span>
          </div>
          <div className="gd-bar" aria-hidden="true">
            {BREAKDOWN.filter((row) => row[column]).map((row) => (
              <span key={row[0]} className="gd-slice"
                style={{ width: `${(row[column] / BUDGET) * 100}%`, background: sectionColor(row[0]) }} />
            ))}
          </div>
        </div>
      ))}
      <table className="gd-key">
        <thead>
          <tr><th scope="col">Part, in bar order</th><th scope="col">First turn</th><th scope="col">Long adventure</th></tr>
        </thead>
        <tbody>
          {BREAKDOWN.map(([label, name, first, long]) => (
            <tr key={label}>
              <td><i style={{ background: sectionColor(label) }} />{name}</td>
              <td>{count(first)}</td>
              <td>{count(long)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

const MEMORIES = [
  ['1 to 6', 'You find a torn page in the journal.', false],
  ['7 to 12', 'You give Odo the ferryman a false name.', true],
  ['13 to 18', 'Gwen opens the chain gate.', false],
]

function Memory() {
  return (
    <table className="gd-memory">
      <thead>
        <tr><th scope="col">Story</th><th scope="col">Its memory</th><th scope="col">Next prompt</th></tr>
      </thead>
      <tbody>
        {MEMORIES.map(([actions, memory, sent]) => (
          <tr key={actions}>
            <td className="gd-off">Actions {actions}: too old to fit</td>
            <td className={sent ? 'gd-on' : ''}>{memory}</td>
            <td className={sent ? 'gd-on' : 'gd-off'}>{sent ? '✓ Close to the scene' : 'Stays in the bank'}</td>
          </tr>
        ))}
        <tr className="gd-more"><td colSpan={3}>More actions and memories</td></tr>
        <tr>
          <td className="gd-on" colSpan={2}><b>Newest actions:</b> you meet Odo again.</td>
          <td className="gd-on">✓ Full text</td>
        </tr>
      </tbody>
    </table>
  )
}

const RULERS = [
  [[[0, 25, 'near death'], [25, 60, 'wounded'], [60, 100, 'healthy']], '✓ Correct: the value 25 is wounded.'],
  [[[0, 25, 'near death'], [26, 60, 'wounded'], [60, 100, 'healthy']], '✕ Wrong: the value 25 has no label.'],
]

function Bands() {
  return RULERS.map(([bands, result], i) => (
    <div key={result} className={`gd-ruler${i ? ' gd-wrong' : ''}`}>
      <div className="gd-strong">{result}</div>
      <div className="gd-bands">
        {bands.map(([low, high, label]) => (
          <div key={label} style={{ flex: high - low }}>
            <div className="gd-band">{label}</div>
            <div className="gd-ends"><span>{low}</span><span>{high}</span></div>
          </div>
        ))}
      </div>
    </div>
  ))
}

function Copies() {
  return (
    <div className="gd-copies">
      <div className="gd-strong">Scenario</div>
      <div />
      <div className="gd-strong">Your adventure</div>

      <div className="gd-cell">Plot text, story cards, and scripts</div>
      <div className="gd-arrow">Copied once, at the start</div>
      <div className="gd-cell">Its own copy. It changes only if you update it.</div>

      <div className="gd-cell">Stats, flags, milestones, and characters</div>
      <div className="gd-arrow gd-live">Read on every turn</div>
      <div className="gd-cell gd-off">No copy. It keeps only its current values.</div>
    </div>
  )
}

const DIAGRAMS = {
  branches: Branches,
  prompt: Prompt,
  budget: Budget,
  breakdown: Breakdown,
  memory: Memory,
  bands: Bands,
  copies: Copies,
}

/** One of the guide's custom drawings, by name. The caller adds the caption. */
export default function Diagram({ name }) {
  const Drawing = DIAGRAMS[name]
  return <div className="gd"><Drawing /></div>
}
