// The Advanced memory notebook: topics, their entries, and each entry's history.
//
// The Play page reads the notebook, because the story feed needs it too. This
// panel writes through the API and then asks the page to read it again.

import { useCallback, useEffect, useState } from 'react'
import { api } from '../../../api'
import { AutoTextarea } from '../../../components'
import { useDebouncedSave } from '../../../hooks/useDebouncedSave'

const MAX_TOPICS = 12
// The pass reads a block of 6 actions once 1 more action has settled past it.
// A smaller gap is the normal wait for the next block, not a catch-up.
const BLOCK_GAP = 7
const CATCH_UP_GAP = 13
// shortcut: polls while the panel is open and work is pending. Replace with a
// server push if the panel ever needs to update while closed.
const POLL_MS = 5000
// A rebuild of a short story leaves a gap below CATCH_UP_GAP, so the panel
// polls on its own flag. A failed call never closes the gap, so the flag
// expires.
const REBUILD_POLL_LIMIT_MS = 180000

const turnOf = (depth) => depth + 1

function nameProblem(name) {
  if (!name.trim()) return 'Give the topic a name.'
  // The pass reads `ADD <topic>: <text>`, so a colon would end the name early.
  if (/[:,]/.test(name)) return 'A topic name cannot contain ":" or ",".'
  return null
}

function TopicForm({ topic, allowBuild = true, onSubmit, onCancel }) {
  const [name, setName] = useState(topic?.name ?? '')
  const [description, setDescription] = useState(topic?.description ?? '')
  const [build, setBuild] = useState(true)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    const problem = nameProblem(name)
    if (problem) {
      setError(problem)
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSubmit({ name: name.trim(), description: description.trim() }, allowBuild && build)
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <form className="nb-form" onSubmit={submit}>
      <label className="field">
        <span className="label">Topic name</span>
        <input type="text" autoFocus maxLength={80} value={name} placeholder="Gwen"
          onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span className="label">What belongs here (optional)</span>
        <input type="text" maxLength={400} value={description}
          placeholder="The ranger: her loyalties, debts, and injuries"
          onChange={(e) => setDescription(e.target.value)} />
      </label>
      {!topic && allowBuild && (
        <label className="nb-check">
          <input type="checkbox" checked={build} onChange={(e) => setBuild(e.target.checked)} />
          <span>Fill it from the story so far</span>
        </label>
      )}
      {error && <div className="nb-error" role="alert">{error}</div>}
      <div className="nb-row">
        <button type="submit" className="primary" disabled={saving}>{topic ? 'Save' : 'Add topic'}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

// Shown when the player turns Advanced memory on. Nothing reads the story
// until Start, so the first read files entries under the player's topics
// instead of putting everything in Misc.
function NotebookSetup({ advId, onStart, onCancel }) {
  const [topics, setTopics] = useState(null)
  const [adding, setAdding] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(
    () => api.getNotebook(advId)
      .then((nb) => setTopics(nb.topics.filter((t) => !t.is_misc)))
      .catch((err) => setError(err.message)),
    [advId],
  )
  useEffect(() => { load() }, [load])

  const create = async (data) => {
    await api.createNotebookTopic(advId, data)
    setAdding(false)
    await load()
  }

  const remove = async (topicId) => {
    try {
      await api.deleteNotebookTopic(advId, topicId)
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  const start = async () => {
    setStarting(true)
    setError(null)
    try {
      await onStart()
    } catch (err) {
      setError(err.message)
      setStarting(false)
    }
  }

  return (
    <section className="nb-setup" aria-labelledby="nb-setup-title">
      <h3 id="nb-setup-title" className="nb-title">Set up your notebook</h3>
      <p className="nb-lede">
        Add the people, places, and threads you want tracked. When you start, the
        AI reads the story once and files what matters under these topics.
        Important facts that fit none of them go to Misc.
      </p>
      {topics === null && !error && <div className="nb-muted">Loading…</div>}
      {topics?.length > 0 && (
        <ul className="nb-setup-list">
          {topics.map((t) => (
            <li key={t.id}>
              <span className="nb-setup-name">{t.name}</span>
              {t.description && <span className="nb-muted">{t.description}</span>}
              <button type="button" className="nb-icon" aria-label={`Remove ${t.name}`}
                title="Remove" onClick={() => remove(t.id)}>✕</button>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <TopicForm allowBuild={false} onSubmit={create} onCancel={() => setAdding(false)} />
      ) : (
        <button type="button" className="nb-add-topic" onClick={() => setAdding(true)}
          disabled={topics?.length >= MAX_TOPICS}>+ Add a topic</button>
      )}
      {topics?.length === 0 && (
        <div className="nb-muted">With no topics, everything goes to Misc.</div>
      )}
      {error && <div className="nb-error" role="alert">{error}</div>}
      <div className="nb-row nb-setup-actions">
        <button type="button" className="primary" disabled={starting || topics === null}
          onClick={start}>Start notebook</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  )
}

function EntryRow({ advId, notebook, entry, topics, inPlay, onChange, onDelete }) {
  const [open, setOpen] = useState(false)
  // The history is cached against the notebook read it came from, so a reload
  // after a turn, an undo, or a branch switch fetches it again.
  const [history, setHistory] = useState(null)
  const [draft, setDraft] = useState(null) // null while not editing
  const debounceSave = useDebouncedSave()
  const fresh = history?.of === notebook ? history : null

  useEffect(() => {
    if (!open || fresh) return undefined
    let stale = false
    api.getNotebookHistory(advId, entry.id)
      .then((list) => { if (!stale) setHistory({ of: notebook, list }) })
      .catch((err) => { if (!stale) setHistory({ of: notebook, error: err.message }) })
    return () => { stale = true }
  }, [open, fresh, advId, entry.id, notebook])

  const edit = (text) => {
    setDraft(text)
    if (text.trim()) debounceSave('text', () => onChange({ text }))
  }

  // The pending debounced save sends the same text afterwards, and the server
  // writes no version for unchanged text.
  const finish = () => {
    if (draft.trim() && draft !== entry.text) onChange({ text: draft })
    setDraft(null)
  }

  const detailsId = `nb-details-${entry.id}`
  return (
    <li className={`nb-entry${inPlay ? ' in-play' : ''}${entry.pinned ? ' pinned' : ''}`}>
      {draft !== null ? (
        <div className="nb-edit">
          <AutoTextarea autoFocus value={draft} rows={2} maxLength={5000}
            aria-label="Entry text" onChange={(e) => edit(e.target.value)} />
          <div className="nb-row">
            <button className="primary" onClick={finish}>Done</button>
            <span className="nb-muted">Saves as you type.</span>
          </div>
        </div>
      ) : (
        <button type="button" className="nb-entry-text" aria-expanded={open}
          aria-controls={detailsId} onClick={() => setOpen(!open)}>
          {entry.text}
        </button>
      )}
      <div className="nb-entry-meta">
        {inPlay && <span className="nb-chip live">In play</span>}
        {entry.pinned && <span className="nb-chip">Pinned</span>}
        {entry.depth != null && (
          <span className="nb-muted">
            {entry.history_count > 1 ? 'Updated' : 'Added'} turn {turnOf(entry.depth)}
            {entry.author === 'player' && ' · by you'}
          </span>
        )}
        <span className="nb-tools">
          <button className="nb-icon" aria-pressed={entry.pinned}
            title={entry.pinned ? 'Unpin' : 'Pin (always included, and the AI leaves it alone)'}
            aria-label={entry.pinned ? 'Unpin entry' : 'Pin entry'}
            onClick={() => onChange({ pinned: !entry.pinned })}>📌</button>
          {draft === null && (
            <button className="nb-icon" title="Edit" aria-label="Edit entry"
              onClick={() => setDraft(entry.text)}>✎</button>
          )}
          <button className="nb-icon" title="Delete" aria-label="Delete entry"
            onClick={onDelete}>✕</button>
        </span>
      </div>
      {open && (
        <div id={detailsId} className="nb-details">
          <label className="nb-move">
            <span className="nb-muted">Move to</span>
            <select value={entry.topic_id} onChange={(e) => onChange({ topic_id: Number(e.target.value) })}>
              {topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <ol className="nb-history" aria-label="History">
            {!fresh && <li className="nb-muted">Loading…</li>}
            {fresh?.error && <li className="nb-error">{fresh.error}</li>}
            {fresh?.list?.map((v, i) => {
              const text = v.deleted ? <em>deleted</em> : v.text
              const last = i === fresh.list.length - 1
              return (
                <li key={v.id} className={last ? 'current' : ''}>
                  <span className="nb-muted">
                    Turn {v.depth == null ? '?' : turnOf(v.depth)} · {v.author === 'ai' ? 'AI' : 'You'}
                  </span>
                  {/* The last version is the current text. */}
                  {last ? <span>{text}</span> : <s>{text}</s>}
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </li>
  )
}

// Rebuild and Purge, each behind its own confirmation.
function ManageTools({ entryCount, onRebuild, onPurge }) {
  const [confirming, setConfirming] = useState(null) // 'rebuild' | 'purge'
  const [busy, setBusy] = useState(false)

  const go = async (work) => {
    setBusy(true)
    try {
      await work()
      setConfirming(null)
    } finally {
      setBusy(false)
    }
  }

  const items = [
    {
      key: 'rebuild', label: 'Rebuild from story', action: onRebuild,
      text: 'Deletes every entry, then rereads the whole story with your current topics. Uses up to 30 model calls on your key.',
      confirm: `Delete all ${entryCount} entries and reread the story?`, yes: 'Yes, rebuild',
    },
    {
      key: 'purge', label: 'Purge entries', action: onPurge,
      text: 'Deletes every entry and its history on all branches. Your topics stay. This cannot be undone.',
      confirm: `Delete all ${entryCount} entries for good?`, yes: 'Yes, purge',
    },
  ]

  return (
    <div className="nb-manage">
      {items.map((item) => (
        <div key={item.key} className="nb-manage-item">
          {confirming === item.key ? (
            <>
              <div className="nb-manage-text" role="alert">{item.confirm}</div>
              <div className="nb-row">
                <button type="button" className="danger" disabled={busy}
                  onClick={() => go(item.action)}>{item.yes}</button>
                <button type="button" onClick={() => setConfirming(null)}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <div className="nb-manage-text">
                <strong>{item.label}</strong>
                <span className="nb-muted">{item.text}</span>
              </div>
              <button type="button" className="danger"
                onClick={() => setConfirming(item.key)}>{item.key === 'rebuild' ? 'Rebuild' : 'Purge'}</button>
            </>
          )}
        </div>
      ))}
    </div>
  )
}

function TopicCard({ advId, notebook, topic, topics, open, onToggle, changed, inPlayIds, run,
  onBuild, note }) {
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [draft, setDraft] = useState(null) // new entry text, null while closed
  const count = topic.entries.length
  const showNote = note && !(note.building && count > 0)
  const bodyId = `nb-topic-body-${topic.id}`

  const addEntry = async (e) => {
    e.preventDefault()
    if (!draft.trim()) return
    await run(() => api.createNotebookEntry(advId, topic.id, draft.trim()))
    setDraft(null)
  }

  return (
    <section id={`nb-topic-${topic.id}`} tabIndex={-1}
      className={`nb-topic${open ? ' open' : ''}${topic.is_misc ? ' misc' : ''}`}>
      <h4 className="nb-topic-title">
        <button type="button" className="nb-topic-toggle" aria-expanded={open}
          aria-controls={bodyId} onClick={onToggle}>
          <span className="nb-chevron" aria-hidden="true">›</span>
          <span className="nb-topic-name">{topic.name}</span>
          {changed && <span className="nb-chip live">Updated</span>}
          <span className="nb-count" aria-label={`${count} ${count === 1 ? 'entry' : 'entries'}`}>
            {count}
          </span>
        </button>
      </h4>
      <div className="nb-topic-desc">
        {topic.is_misc ? 'Important facts that fit no other topic.' : topic.description}
      </div>

      {open && (
        <div id={bodyId} className="nb-topic-body">
          {editing ? (
            <TopicForm topic={topic} onCancel={() => setEditing(false)}
              onSubmit={async (data) => {
                await api.updateNotebookTopic(advId, topic.id, data)
                setEditing(false)
                await run(async () => {})
              }} />
          ) : confirming ? (
            <div className="nb-confirm" role="alert">
              <span>Delete this topic from this turn on? Going back before now shows it again.</span>
              <div className="nb-row">
                <button type="button" className="danger" onClick={() => {
                  setConfirming(false)
                  run(() => api.deleteNotebookTopic(advId, topic.id))
                }}>Delete</button>
                <button type="button" onClick={() => setConfirming(false)}>Keep</button>
              </div>
            </div>
          ) : (
            <div className="nb-row nb-topic-tools">
              <button type="button" aria-expanded={draft !== null}
                onClick={() => setDraft(draft === null ? '' : null)}>+ Entry</button>
              {!topic.is_misc && (
                <>
                  {count === 0 && (
                    <button type="button" onClick={() => onBuild(topic.id)}>Fill from story</button>
                  )}
                  <button type="button" onClick={() => setEditing(true)}>Edit</button>
                  <button type="button" className="danger" onClick={() => setConfirming(true)}>
                    Delete
                  </button>
                </>
              )}
            </div>
          )}
          {showNote && (
            <div className={note.error ? 'nb-error' : 'nb-muted'}
              role={note.error ? 'alert' : 'status'}>{note.text}</div>
          )}
          {draft !== null && (
            <form className="input-bar nb-add-entry" onSubmit={addEntry}>
              <input type="text" autoFocus maxLength={5000} value={draft}
                aria-label={`New entry in ${topic.name}`} placeholder="Add an entry…"
                onChange={(e) => setDraft(e.target.value)} />
              <button type="submit">Add</button>
            </form>
          )}
          {count === 0 ? (
            <div className="nb-empty">Nothing recorded yet.</div>
          ) : (
            <ul className="nb-entries">
              {topic.entries.map((entry) => (
                <EntryRow key={entry.id} advId={advId} notebook={notebook}
                  entry={{ ...entry, topic_id: topic.id }} topics={topics}
                  inPlay={!!inPlayIds?.has(entry.id)}
                  onChange={(data) => run(() => api.updateNotebookEntry(advId, entry.id, data))}
                  onDelete={() => run(() => api.deleteNotebookEntry(advId, entry.id))} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

function NotebookPanel({ advId, notebook, onReload, lastAiId, focusTopicId, onFocused }) {
  const [adding, setAdding] = useState(false)
  const [managing, setManaging] = useState(false)
  // One line under a topic: a build that started, or an error.
  const [topicNotes, setTopicNotes] = useState({})
  const [error, setError] = useState(null)
  const [inPlay, setInPlay] = useState(null) // { of: lastAiId, ids: Set }
  const [openIds, setOpenIds] = useState(null) // Set, filled on the first read
  const [rebuilding, setRebuilding] = useState(false)

  // The entries the newest turn retrieved come from that turn's stored
  // context, the same record Insights reads.
  useEffect(() => {
    if (lastAiId == null) return undefined
    let stale = false
    api.getActionContext(advId, lastAiId)
      .then((r) => {
        if (!stale) setInPlay({ of: lastAiId, ids: new Set(r.notebook?.used?.map((e) => e.id)) })
      })
      .catch(() => { if (!stale) setInPlay({ of: lastAiId, ids: new Set() }) })
    return () => { stale = true }
  }, [advId, lastAiId])
  const inPlayIds = inPlay?.of === lastAiId ? inPlay.ids : null

  // Misc goes last, because it holds only what fits no other topic.
  const topics = [...(notebook?.topics ?? [])].sort((a, b) => a.is_misc - b.is_misc)
  // The topics the newest pass changed open on the first read.
  const changedIds = new Set(notebook?.recent_changes?.[0]?.changes.map((c) => c.topic_id))
  useEffect(() => {
    if (notebook && openIds === null) {
      setOpenIds(new Set(notebook.recent_changes?.[0]?.changes.map((c) => c.topic_id)))
    }
  }, [notebook, openIds])

  const gap = notebook ? notebook.head_depth - notebook.cursor_depth : 0
  const catchingUp = gap >= CATCH_UP_GAP || (rebuilding && gap >= BLOCK_GAP)
  const building = topics.some((t) => topicNotes[t.id]?.building && t.entries.length === 0)
  const pending = catchingUp || building

  useEffect(() => {
    if (!pending) return undefined
    const timer = setTimeout(onReload, POLL_MS)
    return () => clearTimeout(timer)
  }, [pending, notebook, onReload])

  useEffect(() => {
    if (!rebuilding) return undefined
    const timer = setTimeout(() => setRebuilding(false), REBUILD_POLL_LIMIT_MS)
    return () => clearTimeout(timer)
  }, [rebuilding])

  // "view" in the story feed names a topic to show.
  useEffect(() => {
    if (focusTopicId == null || !notebook) return
    setOpenIds((ids) => new Set(ids ?? []).add(focusTopicId))
    const el = document.getElementById(`nb-topic-${focusTopicId}`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      el.focus({ preventScroll: true })
    }
    onFocused()
  }, [focusTopicId, notebook, onFocused])

  if (!notebook) return <div className="panel-empty">Reading the notebook…</div>

  const note = (topicId, text, extra) =>
    setTopicNotes((n) => ({ ...n, [topicId]: { text, ...extra } }))

  // Reports a failure in the panel, so a refused write is never silent.
  const run = async (work) => {
    setError(null)
    try {
      await work()
      await onReload()
    } catch (err) {
      setError(err.message)
    }
  }

  const build = async (topicId) => {
    try {
      await api.buildNotebookTopic(advId, topicId)
      note(topicId, 'Reading the story. Entries appear here as it goes.', { building: true })
    } catch (err) {
      note(topicId, `Could not fill the topic: ${err.message}`, { error: true })
    }
  }

  // Errors propagate to TopicForm, which shows them inline.
  const createTopic = async (data, buildIt) => {
    const topic = await api.createNotebookTopic(advId, data)
    setAdding(false)
    setOpenIds((ids) => new Set(ids ?? []).add(topic.id))
    await onReload()
    if (buildIt) await build(topic.id)
  }

  const toggle = (topicId) => setOpenIds((ids) => {
    const next = new Set(ids ?? [])
    if (next.has(topicId)) next.delete(topicId)
    else next.add(topicId)
    return next
  })

  const playerTopics = topics.filter((t) => !t.is_misc).length
  const entryCount = topics.reduce((n, t) => n + t.entries.length, 0)
  const allTopics = topics.map(({ id, name }) => ({ id, name }))

  return (
    <section className="nb" aria-labelledby="nb-title">
      <div className="nb-head">
        <div>
          <h3 id="nb-title" className="nb-title">Notebook</h3>
          <div className="nb-muted">
            {playerTopics} of {MAX_TOPICS} topics · {entryCount} {entryCount === 1 ? 'entry' : 'entries'}
          </div>
        </div>
        <div className="nb-row">
          <button type="button" aria-expanded={adding} disabled={playerTopics >= MAX_TOPICS}
            onClick={() => setAdding(!adding)}>+ Topic</button>
          <button type="button" aria-expanded={managing} onClick={() => setManaging(!managing)}>
            Manage
          </button>
        </div>
      </div>

      {catchingUp && (
        <div className="nb-progress" role="status">
          <span>
            Reading the story: turn {turnOf(Math.max(notebook.cursor_depth, 0))} of {turnOf(notebook.head_depth)}
          </span>
          <progress max={notebook.head_depth + 1} value={Math.max(notebook.cursor_depth + 1, 0)} />
        </div>
      )}
      {managing && (
        <ManageTools entryCount={entryCount}
          onRebuild={() => run(async () => {
            await api.rebuildNotebook(advId)
            setRebuilding(true)
            setManaging(false)
          })}
          onPurge={() => run(async () => {
            await api.purgeNotebook(advId)
            setManaging(false)
          })} />
      )}
      {adding && <TopicForm onSubmit={createTopic} onCancel={() => setAdding(false)} />}
      {error && <div className="nb-error" role="alert">{error}</div>}
      {playerTopics === 0 && !adding && (
        <div className="nb-hint">
          Add topics for the people, places, and threads you care about. Until
          then, only Misc is filled.
        </div>
      )}

      <div className="nb-topics">
        {topics.map((topic) => (
          <TopicCard key={topic.id} advId={advId} notebook={notebook} topic={topic}
            topics={allTopics} open={!!openIds?.has(topic.id)} onToggle={() => toggle(topic.id)}
            changed={changedIds.has(topic.id)} inPlayIds={inPlayIds} run={run}
            onBuild={build} note={topicNotes[topic.id]} />
        ))}
      </div>
    </section>
  )
}

// One line under a turn in the story feed, for the AI's notebook changes there.
function NotebookNotice({ changes, onView }) {
  const byTopic = new Map()
  for (const c of changes) {
    const t = byTopic.get(c.topic_id) ?? { id: c.topic_id, name: c.topic, changed: 0, added: 0 }
    t[c.kind === 'added' ? 'added' : 'changed'] += 1
    byTopic.set(c.topic_id, t)
  }
  const topics = [...byTopic.values()]
  const summary = topics.map((t) => {
    const counts = [t.changed && `${t.changed} changed`, t.added && `${t.added} added`]
    return `${t.name} (${counts.filter(Boolean).join(', ')})`
  }).join('; ')
  return (
    <div className="notebook-notice">
      Notebook updated: {summary} ·{' '}
      <button type="button" className="linklike" onClick={() => onView(topics[0].id)}
        aria-label={`View ${topics[0].name} in the notebook`}>view</button>
    </div>
  )
}

export { NotebookPanel, NotebookNotice, NotebookSetup }
