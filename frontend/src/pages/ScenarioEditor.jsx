import { useEffect, useState } from 'react'
import { useBlocker, useNavigate, useParams } from 'react-router-dom'
import { api } from '../api'
import { Field, StoryCardRow, downloadJSON, pickJSONFile, useToast } from '../components'
import ArtPicker from '../ArtPicker'
import SchemaEditor, { NpcEditor, addNpc } from '../SchemaEditor'

const TEXT_FIELDS = ['title', 'description', 'prompt', 'memory', 'authors_note',
  'ai_instructions', 'tags', 'image', 'icon']

const schemaToText = (schema) => (schema ? JSON.stringify(schema, null, 2) : '')

/** Returns the PATCH body that turns `saved` into `draft`, or null when they match. */
function changesBetween(saved, draft) {
  const patch = {}
  for (const field of TEXT_FIELDS) {
    if (draft[field] !== saved[field]) patch[field] = draft[field]
  }
  const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b)
  if (differs(saved.stat_schema, draft.stat_schema)) patch.stat_schema = draft.stat_schema
  const scriptIds = (s) => s.scripts.map((script) => script.id)
  if (differs(scriptIds(saved), scriptIds(draft))) patch.script_ids = scriptIds(draft)
  if (differs(saved.story_cards, draft.story_cards)) {
    // A card added since the last save has a string id. The server assigns the
    // real one.
    patch.story_cards = draft.story_cards.map(({ id, type, name, keys, entry, notes }) => ({
      id: typeof id === 'number' ? id : null, type, name, keys, entry, notes,
    }))
  }
  return Object.keys(patch).length ? patch : null
}

export default function ScenarioEditor() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  // `saved` is what the server holds and `scenario` is the draft on screen.
  // Nothing reaches the server until Save.
  const [saved, setSaved] = useState(null)
  const [scenario, setScenario] = useState(null)
  const [allScripts, setAllScripts] = useState([])
  const [saving, setSaving] = useState(false)
  const [deleted, setDeleted] = useState(false)
  // Raw text buffer for the stat_schema JSON editor + its parse error.
  const [schemaText, setSchemaText] = useState('')
  const [schemaError, setSchemaError] = useState('')
  const [schemaView, setSchemaView] = useState('form') // 'form' | 'json'

  const adopt = (s) => {
    setSaved(s)
    setScenario(s)
    setSchemaText(schemaToText(s.stat_schema))
    setSchemaError('')
  }

  useEffect(() => {
    api.getScenario(id).then((s) => {
      // Nobody owns a built-in story, so the server refuses edits to it.
      if (s.is_public) navigate(`/scenarios/${id}`, { replace: true })
      else adopt(s)
    }).catch(() => navigate('/scenarios'))
    api.listScripts().then(setAllScripts).catch(() => {})
  }, [id, navigate])

  const jsonPending = !!scenario && schemaText !== schemaToText(scenario.stat_schema)
  const dirty = !!scenario && (jsonPending || changesBetween(saved, scenario) !== null)

  // Ask before leaving with unsaved edits. The blocker covers links inside the
  // app, and `beforeunload` covers a reload or a closed tab.
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirty && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (confirm('Leave without saving? Your changes will be lost.')) blocker.proceed()
    else blocker.reset()
  }, [blocker])
  useEffect(() => {
    if (!dirty) return undefined
    const warn = (e) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const setFields = (patch) => setScenario((prev) => ({ ...prev, ...patch }))
  const setField = (field, value) => setFields({ [field]: value })

  // Parses the JSON box. Returns `{ schema }`, or null after showing the error.
  const parseSchemaText = () => {
    if (!schemaText.trim()) return { schema: null }
    try {
      const schema = JSON.parse(schemaText)
      if (schema && typeof schema === 'object' && !Array.isArray(schema)) return { schema }
      setSchemaError('The schema must be a JSON object (e.g. { "player": { … } }).')
    } catch (err) {
      setSchemaError(`Invalid JSON: ${err.message}`)
    }
    return null
  }

  // Edits from the form editor keep the JSON text in sync. An empty schema
  // clears the RPG layer (null).
  const applySchema = (next) => {
    const schema = next && Object.keys(next).length ? next : null
    setField('stat_schema', schema)
    setSchemaText(schemaToText(schema))
    setSchemaError('')
  }

  const showForm = () => {
    // The form shows the parsed schema, so typed JSON has to be valid first.
    const parsed = parseSchemaText()
    if (!parsed) return
    if (jsonPending) applySchema(parsed.schema)
    setSchemaView('form')
  }

  // NPCs live in the same stat_schema, but are edited in their own page
  // section — so this is just the `npcs` slice of the same edit.
  const setNpcs = (npcs) => {
    const next = { ...(scenario.stat_schema || {}) }
    if (npcs && Object.keys(npcs).length) next.npcs = npcs
    else delete next.npcs
    applySchema(next)
  }

  const save = async () => {
    let draft = scenario
    if (jsonPending) {
      const parsed = parseSchemaText()
      if (!parsed) return toast('Not saved: fix the World State JSON first.', 'error')
      draft = { ...scenario, stat_schema: parsed.schema }
    }
    setSaving(true)
    try {
      const patch = changesBetween(saved, draft)
      adopt(patch ? await api.updateScenario(id, patch) : draft)
      toast('Saved')
    } catch (err) {
      toast(`Not saved: ${err.message}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  const setCards = (update) =>
    setScenario((prev) => ({ ...prev, story_cards: update(prev.story_cards) }))
  const addCard = () => setCards((cards) => [...cards, {
    id: `new-${Math.random()}`, type: '', name: '', keys: '', entry: '', notes: '',
  }])
  const updateCard = (card) =>
    setCards((cards) => cards.map((c) => (c.id === card.id ? card : c)))
  const deleteCard = (cardId) => setCards((cards) => cards.filter((c) => c.id !== cardId))

  const exportCards = async () => {
    const cards = await api.exportStoryCards({ scenario_id: Number(id) })
    downloadJSON(cards, `${saved.title.replace(/\W+/g, '-')}-cards.json`)
  }

  // Import saves at once, because the server is what reads the AI Dungeon card
  // formats. The new cards go into both copies, so other edits stay unsaved.
  const importCards = async () => {
    try {
      const parsed = await pickJSONFile()
      const cards = Array.isArray(parsed) ? parsed : (parsed.cards || parsed.storyCards)
      if (!Array.isArray(cards)) return toast('Expected a JSON array of story cards.', 'error')
      const created = await api.importStoryCards({ scenario_id: Number(id), cards })
      setSaved((prev) => ({ ...prev, story_cards: [...prev.story_cards, ...created] }))
      setCards((current) => [...current, ...created])
      toast(`Imported and saved ${created.length} cards.`)
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  const toggleScript = (script) => setScenario((prev) => ({
    ...prev,
    scripts: prev.scripts.some((s) => s.id === script.id)
      ? prev.scripts.filter((s) => s.id !== script.id)
      : [...prev.scripts, script],
  }))

  const exportScenario = async () => {
    downloadJSON(await api.exportScenario(id), `${scenario.title.replace(/\W+/g, '-')}.json`)
  }

  const deleteScenario = async () => {
    if (!confirm('Delete this scenario permanently?')) return
    try {
      await api.deleteScenario(id)
    } catch (err) {
      return toast(err.message, 'error')
    }
    // Drop the draft first, so the unsaved-changes prompt does not appear.
    setScenario(null)
    setDeleted(true)
  }
  useEffect(() => {
    if (deleted) navigate('/scenarios')
  }, [deleted, navigate])

  if (!scenario) return null
  const parsedSchema = scenario.stat_schema

  return (
    <div className="page">
      <div className="page-header editor-bar">
        <h1>Edit Scenario</h1>
        <div className="editor-actions">
          <span className="dim" role="status">{dirty ? 'Unsaved' : 'Saved'}</span>
          <button onClick={() => navigate(`/scenarios/${id}`)}>Back</button>
          <button onClick={exportScenario} disabled={dirty}
            title={dirty ? 'Save first. Export uses the saved version.' : undefined}>Export</button>
          <button className="danger" onClick={deleteScenario}>Delete</button>
          <button className="primary" onClick={save} disabled={!dirty || saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      {/* Locked while a save is in flight. The response replaces the draft, so
          anything typed in between would be lost. */}
      <fieldset disabled={saving} style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
      <Field label="Title" value={scenario.title} onChange={(v) => setField('title', v)} />
      <Field label="Description" value={scenario.description} onChange={(v) => setField('description', v)}
        textarea placeholder="Shown in the scenario list; not sent to the AI." />
      <ArtPicker
        title={scenario.title}
        image={scenario.image}
        icon={scenario.icon}
        disabled={saving}
        onChange={setFields}
      />
      <Field label="Opening Prompt" value={scenario.prompt} onChange={(v) => setField('prompt', v)}
        textarea rows={6} placeholder="The opening story text. Supports ${placeholders} (Phase 5)." />
      <Field label="Plot Essentials (Memory)" value={scenario.memory} onChange={(v) => setField('memory', v)}
        textarea placeholder="Key facts the AI should always remember." />
      <Field label="Author's Note" value={scenario.authors_note} onChange={(v) => setField('authors_note', v)}
        textarea rows={2} placeholder="Style/theme guidance, injected near the end of context." />
      <Field label="AI Instructions" value={scenario.ai_instructions} onChange={(v) => setField('ai_instructions', v)}
        textarea rows={2} placeholder="Behavioral guidance for the model (always included)." />
      <Field label="Tags" value={scenario.tags} onChange={(v) => setField('tags', v)} placeholder="fantasy, mystery" />

      <div className="page-header" style={{ marginTop: 28 }}>
        <h2 style={{ margin: 0, fontFamily: 'Georgia, serif', fontSize: '1.2rem' }}>Story Cards</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={exportCards} disabled={saved.story_cards.length === 0}>Export</button>
          <button onClick={importCards}>Import</button>
          <button onClick={addCard}>+ Add Card</button>
        </div>
      </div>
      {scenario.story_cards.length === 0 && (
        <div className="empty" style={{ padding: '20px 0' }}>
          No story cards. Cards inject their Entry into context when a trigger word appears in the story.
        </div>
      )}
      {scenario.story_cards.map((card) => (
        <StoryCardRow key={card.id} card={card}
          onChange={updateCard} onDelete={() => deleteCard(card.id)} />
      ))}

      <div className="page-header" style={{ marginTop: 28 }}>
        <h2 style={{ margin: 0, fontFamily: 'Georgia, serif', fontSize: '1.2rem' }}>World State (RPG)</h2>
        <div className="panel-toggles">
          <button type="button" className={schemaView === 'form' ? 'active' : ''}
            onClick={showForm}>Editor</button>
          <button type="button" className={schemaView === 'json' ? 'active' : ''}
            onClick={() => setSchemaView('json')}>JSON</button>
        </div>
      </div>
      <p className="dim" style={{ margin: '0 0 10px', fontSize: '0.85rem' }}>
        Optional. Define stats (with bands and rules), flags, and milestones, and the AI
        will track them each turn — HP, mana, a raised alarm, quest objectives. NPCs are
        part of this same schema but have their own section below. Leave blank for a plain
        narrative scenario.
      </p>
      {schemaView === 'form' ? (
        <SchemaEditor schema={parsedSchema} onChange={applySchema} />
      ) : (
        <>
          <textarea
            className="schema-editor"
            value={schemaText}
            onChange={(e) => { setSchemaText(e.target.value); setSchemaError('') }}
            rows={14}
            spellCheck={false}
            placeholder={'{\n  "player": { "hp": { "min": 0, "max": 100, "initial": 100 } },\n  "npcs": {\n    "gwen": { "name": "Gwen", "keys": "Gwen, ranger", "desc": "...",\n      "stats": { "trust": { "min": -100, "max": 100, "initial": 20 } } }\n  },\n  "flags": { "has_key": { "desc": "...", "initial": false } },\n  "milestones": { "goal": { "desc": "..." } }\n}'}
          />
          <div className="schema-json-actions">
            {schemaError
              ? <span className="schema-error">⚠ {schemaError}</span>
              : <span className="dim" style={{ fontSize: '0.8rem' }}>
                  Edits apply when you click Save at the top of the page.
                </span>}
          </div>
          <SchemaPreview schema={parsedSchema} />
        </>
      )}

      <div className="page-header" style={{ marginTop: 28 }}>
        <h2 style={{ margin: 0, fontFamily: 'Georgia, serif', fontSize: '1.2rem' }}>Cast &amp; NPCs</h2>
        {schemaView === 'form' && (
          <button onClick={() => setNpcs(addNpc(parsedSchema?.npcs))}>+ Add NPC</button>
        )}
      </div>
      <p className="dim" style={{ margin: '0 0 10px', fontSize: '0.85rem' }}>
        Characters the AI tracks by name. Each has its own trigger words, description and
        stats — a dragon’s <em>ferocity</em>, a ranger’s <em>trust</em> — addressed as
        <code> npc.&lt;id&gt;.&lt;stat&gt;</code>. Adding one here also creates a story card
        for it when an adventure starts.
      </p>
      {schemaView === 'form' ? (
        <NpcEditor npcs={parsedSchema?.npcs || {}} onChange={setNpcs} />
      ) : (
        <div className="empty" style={{ padding: '20px 0' }}>
          NPCs are part of the schema JSON above — switch to <strong>Editor</strong> to edit
          them as cards.
        </div>
      )}

      <div className="page-header" style={{ marginTop: 28 }}>
        <h2 style={{ margin: 0, fontFamily: 'Georgia, serif', fontSize: '1.2rem' }}>Attached Scripts</h2>
      </div>
      {allScripts.length === 0 ? (
        <div className="empty" style={{ padding: '20px 0' }}>
          No scripts in your library. Create some on the Scripts page.
        </div>
      ) : (
        allScripts.map((s) => (
          <label key={s.id} className="script-attach">
            <input
              type="checkbox"
              checked={scenario.scripts.some((att) => att.id === s.id)}
              onChange={() => toggleScript(s)}
            />
            <span>{s.name}</span>
            <span className="dim">{s.description}</span>
          </label>
        ))
      )}
      </fieldset>
    </div>
  )
}

// ---- Structured preview of a parsed stat_schema (read-only) ----

function statMeta(def) {
  const parts = []
  if (def.initial !== undefined) parts.push(`start ${def.initial}`)
  if (typeof def.min === 'number' && typeof def.max === 'number') parts.push(`${def.min}–${def.max}`)
  if (def.type === 'counter') parts.push('counter')
  if (typeof def.max_delta_per_turn === 'number') parts.push(`±${def.max_delta_per_turn}/turn`)
  if (def.cooldown) parts.push(`cooldown ${def.cooldown}`)
  return parts.join(' · ')
}

function StatDefRow({ name, def }) {
  if (!def || typeof def !== 'object') return null
  const bands = Array.isArray(def.bands)
    ? def.bands.filter((b) => Array.isArray(b) && b.length === 3)
        .map((b) => `${b[0]}–${b[1]} ${b[2]}`).join(', ')
    : null
  return (
    <div className="schema-stat">
      <div className="schema-stat-head">
        <span className="schema-stat-name">{name}</span>
        <span className="schema-stat-meta">{statMeta(def)}</span>
      </div>
      {def.desc && <div className="schema-desc">{def.desc}</div>}
      {bands && <div className="schema-bands">bands: {bands}</div>}
    </div>
  )
}

function StatDefGroup({ title, defs }) {
  const entries = Object.entries(defs || {}).filter(([, d]) => d && typeof d === 'object')
  if (entries.length === 0) return null
  return (
    <div className="schema-group">
      <div className="schema-group-title">{title}</div>
      {entries.map(([n, d]) => <StatDefRow key={n} name={n} def={d} />)}
    </div>
  )
}

function SchemaPreview({ schema }) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null
  const world = schema.world || {}
  const player = schema.player || {}
  const npcs = schema.npcs || {}
  const flags = schema.flags || {}
  const milestones = schema.milestones || {}
  const count = [world, player, npcs, flags, milestones]
    .reduce((n, o) => n + Object.keys(o || {}).length, 0)
  if (count === 0) return null

  return (
    <div className="schema-preview">
      <div className="schema-preview-title">Parsed structure</div>
      <StatDefGroup title="World" defs={world} />
      <StatDefGroup title="Player" defs={player} />
      {Object.entries(npcs).map(([npcId, npc]) => (
        npc && typeof npc === 'object' ? (
          <div key={npcId} className="schema-group">
            <div className="schema-group-title">
              {npc.name || npcId} <span className="schema-npc-id">npc.{npcId}</span>
            </div>
            {npc.keys && <div className="schema-desc">triggers: {npc.keys}</div>}
            {npc.desc && <div className="schema-desc">{npc.desc}</div>}
            {Object.entries(npc.stats || {}).map(([n, d]) => (
              <StatDefRow key={n} name={n} def={d} />
            ))}
          </div>
        ) : null
      ))}
      {Object.keys(flags).length > 0 && (
        <div className="schema-group">
          <div className="schema-group-title">Flags</div>
          {Object.entries(flags).map(([fid, f]) => (
            <div key={fid} className="schema-stat">
              <div className="schema-stat-head">
                <span className="schema-stat-name">{fid}</span>
                <span className="schema-stat-meta">{f?.initial ? 'on by default' : 'off by default'}</span>
              </div>
              {f?.desc && <div className="schema-desc">{f.desc}</div>}
            </div>
          ))}
        </div>
      )}
      {Object.keys(milestones).length > 0 && (
        <div className="schema-group">
          <div className="schema-group-title">Milestones</div>
          {Object.entries(milestones).map(([mid, m]) => (
            <div key={mid} className="schema-stat">
              <div className="schema-stat-head">
                <span className="schema-stat-name">{mid}</span>
              </div>
              {m?.desc && <div className="schema-desc">{m.desc}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
