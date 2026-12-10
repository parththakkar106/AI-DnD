// The Advanced memory notebook: topics, their entries, and each entry's history.
//
// The Play page reads the notebook, because the story feed needs it too. This
// panel writes through the API and then asks the page to read it again.

import { useEffect, useState } from 'react'
import { api } from '../../../api'
import { AutoTextarea } from '../../../components'
import { useDebouncedSave } from '../../../hooks/useDebouncedSave'

const MAX_TOPICS = 12
// The pass reads a block of 6 actions once 1 more action has settled past it.
// A smaller gap is the normal wait for the next block, not a catch-up.
const CATCH_UP_GAP = 13
// shortcut: polls while the panel is open and work is pending. Replace with a
// server push if the panel ever needs to update while closed.
const POLL_MS = 5000

const turnOf = (depth) => depth + 1

function nameProblem(name) {
  if (!name.trim()) return 'Give the topic a name.'
  // The pass reads `ADD <topic>: <text>`, so a colon would end the name early.
  if (/[:,]/.test(name)) return 'A topic name cannot contain ":" or ",".'
  return null
}

function TopicForm({ topic, onSubmit, onCancel }) {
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
      await onSubmit({ name: name.trim(), description: description.trim() }, build)
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <form className="notebook-form" onSubmit={submit}>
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
      {!topic && (
        <label className="script-attach">
          <input type="checkbox" checked={build} onChange={(e) => setBuild(e.target.checked)} />
          <span>Build from the story so far</span>
        </label>
      )}
      {error && <div className="notebook-error" role="alert">{error}</div>}
      <div className="branch-tools">
        <button type="submit" disabled={saving}>{topic ? 'Save' : 'Add topic'}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

function EntryRow({ advId, notebook, entry, inPlay, onChange, onDelete }) {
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

  const historyId = `nb-history-${entry.id}`
  return (
    <div className="memory-row notebook-entry">
      {draft !== null ? (
        <div className="action-edit" style={{ margin: 0 }}>
          <AutoTextarea autoFocus value={draft} rows={2} maxLength={5000}
            aria-label="Entry text" onChange={(e) => edit(e.target.value)} />
          <div className="edit-buttons">
            <button className="primary" onClick={finish}>Done</button>
            <span className="dim">Saves as you type.</span>
          </div>
        </div>
      ) : (
        <button type="button" className="notebook-entry-text" aria-expanded={open}
          aria-controls={historyId} onClick={() => setOpen(!open)}>
          {entry.text}
        </button>
      )}
      <div className="memory-meta">
        {inPlay && <span className="memory-badge">In play this turn</span>}
        {entry.depth != null && (
          <span className="memory-badge">
            {entry.history_count > 1 ? 'Updated' : 'New'} turn {turnOf(entry.depth)}
          </span>
        )}
        {entry.pinned && <span className="memory-badge">📌 Pinned</span>}
        <span className="action-tools">
          <button aria-pressed={entry.pinned}
            title={entry.pinned ? 'Unpin' : 'Pin (always included, and the AI leaves it alone)'}
            aria-label={entry.pinned ? 'Unpin entry' : 'Pin entry'}
            onClick={() => onChange({ pinned: !entry.pinned })}>📌</button>
          {draft === null && (
            <button title="Edit" aria-label="Edit entry" onClick={() => setDraft(entry.text)}>✎</button>
          )}
          <button title="Delete" aria-label="Delete entry" onClick={onDelete}>✕</button>
        </span>
      </div>
      {open && (
        <ol id={historyId} className="notebook-history">
          {!fresh && <li className="dim">Loading…</li>}
          {fresh?.error && <li className="notebook-error">{fresh.error}</li>}
          {fresh?.list?.map((v, i) => {
            const text = v.deleted ? <em>deleted</em> : v.text
            return (
              <li key={v.id}>
                <span className="dim">
                  Turn {v.depth == null ? '?' : turnOf(v.depth)} · {v.author === 'ai' ? 'AI' : 'You'}
                </span>
                {/* The last version is the current text. */}
                {i < fresh.list.length - 1 ? <s>{text}</s> : <span>{text}</span>}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

function NotebookPanel({ advId, notebook, onReload, lastAiId, focusTopicId, onFocused }) {
  const [adding, setAdding] = useState(false)
  const [editingTopic, setEditingTopic] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [addingEntry, setAddingEntry] = useState(null) // { topicId, text }
  // One line under a topic: a build that started, or an error.
  const [topicNotes, setTopicNotes] = useState({})
  const [error, setError] = useState(null)
  const [inPlay, setInPlay] = useState(null) // { of: lastAiId, ids: Set }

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

  const topics = notebook?.topics ?? []
  const catchingUp = !!notebook
    && notebook.head_depth - notebook.cursor_depth >= CATCH_UP_GAP
  const building = topics.some((t) => topicNotes[t.id]?.building && t.entries.length === 0)
  const pending = catchingUp || building

  useEffect(() => {
    if (!pending) return undefined
    const timer = setTimeout(onReload, POLL_MS)
    return () => clearTimeout(timer)
  }, [pending, notebook, onReload])

  // "view" in the story feed names a topic to show.
  useEffect(() => {
    if (focusTopicId == null || !notebook) return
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
      note(topicId, 'Building from the story. Entries appear here as it reads.', { building: true })
    } catch (err) {
      note(topicId, `Build failed: ${err.message}`, { error: true })
    }
  }

  // Errors propagate to TopicForm, which shows them inline.
  const createTopic = async (data, buildIt) => {
    const topic = await api.createNotebookTopic(advId, data)
    setAdding(false)
    await onReload()
    if (buildIt) await build(topic.id)
  }

  const updateTopic = async (topic, data) => {
    await api.updateNotebookTopic(advId, topic.id, data)
    setEditingTopic(null)
    await onReload()
  }

  const addEntry = async (e) => {
    e.preventDefault()
    const { topicId, text } = addingEntry
    if (!text.trim()) return
    try {
      await api.createNotebookEntry(advId, topicId, text.trim())
      setAddingEntry(null)
      await onReload()
    } catch (err) {
      note(topicId, err.message, { error: true })
    }
  }

  const playerTopics = topics.filter((t) => !t.is_misc).length

  return (
    <div className="notebook">
      <div className="page-header notebook-head">
        <h3 style={{ margin: 0 }}>Notebook</h3>
        <div className="notebook-head-tools">
          <button onClick={onReload}>Refresh</button>
          <button aria-expanded={adding} disabled={playerTopics >= MAX_TOPICS}
            onClick={() => setAdding(!adding)}>
            + Topic · {playerTopics} of {MAX_TOPICS}
          </button>
        </div>
      </div>
      {catchingUp && (
        <div className="notebook-status" role="status">
          Catching up: turn {turnOf(notebook.cursor_depth)} of {turnOf(notebook.head_depth)}
        </div>
      )}
      {adding && <TopicForm onSubmit={createTopic} onCancel={() => setAdding(false)} />}
      {error && <div className="notebook-error" role="alert">{error}</div>}

      {topics.map((topic) => {
        const count = topic.entries.length
        const topicNote = topicNotes[topic.id]
        const showNote = topicNote && !(topicNote.building && count > 0)
        const headingId = `nb-topic-name-${topic.id}`
        return (
          <section key={topic.id} id={`nb-topic-${topic.id}`} className="notebook-topic"
            aria-labelledby={headingId} tabIndex={-1}>
            <div className="notebook-topic-head">
              <h4 id={headingId}>{topic.name}</h4>
              <span className="dim">{count} {count === 1 ? 'entry' : 'entries'}</span>
            </div>
            {topic.is_misc && (
              <div className="branch-meta">Important facts that fit no other topic.</div>
            )}
            {!topic.is_misc && topic.description && (
              <div className="branch-meta">{topic.description}</div>
            )}

            {editingTopic === topic.id ? (
              <TopicForm topic={topic} onSubmit={(data) => updateTopic(topic, data)}
                onCancel={() => setEditingTopic(null)} />
            ) : confirming === topic.id ? (
              <div className="branch-confirm">
                <span>Delete this topic from this turn on? Going back before now shows it again.</span>
                <button type="button" className="danger" onClick={() => {
                  setConfirming(null)
                  run(() => api.deleteNotebookTopic(advId, topic.id))
                }}>Delete</button>
                <button type="button" onClick={() => setConfirming(null)}>Keep</button>
              </div>
            ) : (
              <div className="branch-tools">
                <button type="button" aria-expanded={addingEntry?.topicId === topic.id}
                  onClick={() => setAddingEntry(addingEntry?.topicId === topic.id
                    ? null : { topicId: topic.id, text: '' })}>+ Entry</button>
                {!topic.is_misc && (
                  <>
                    {count === 0 && (
                      <button type="button" onClick={() => build(topic.id)}>Build from story</button>
                    )}
                    <button type="button" onClick={() => setEditingTopic(topic.id)}>Edit topic</button>
                    <button type="button" className="danger"
                      onClick={() => setConfirming(topic.id)}>Delete</button>
                  </>
                )}
              </div>
            )}
            {showNote && (
              <div className={topicNote.error ? 'notebook-error' : 'notebook-status'}
                role={topicNote.error ? 'alert' : 'status'}>{topicNote.text}</div>
            )}

            {addingEntry?.topicId === topic.id && (
              <form className="input-bar notebook-add" onSubmit={addEntry}>
                <input type="text" autoFocus maxLength={5000} value={addingEntry.text}
                  aria-label={`New entry in ${topic.name}`} placeholder="Add an entry…"
                  onChange={(e) => setAddingEntry({ ...addingEntry, text: e.target.value })} />
                <button type="submit">Add</button>
              </form>
            )}

            {topic.entries.map((entry) => (
              <EntryRow key={entry.id} advId={advId} notebook={notebook} entry={entry}
                inPlay={!!inPlayIds?.has(entry.id)}
                onChange={(data) => run(() => api.updateNotebookEntry(advId, entry.id, data))}
                onDelete={() => run(() => api.deleteNotebookEntry(advId, entry.id))} />
            ))}
          </section>
        )
      })}
    </div>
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

export { NotebookPanel, NotebookNotice }
