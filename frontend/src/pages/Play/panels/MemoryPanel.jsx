// The memory bank panel: the entries retrieval can pull into a prompt.

import { useToast } from '../../../components'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../../api'
import { AutoTextarea } from '../../../components'
import { NotebookPanel, NotebookSetup } from './NotebookPanel'

function MemoryRow({ memory, onChange, onDelete }) {
  const [editText, setEditText] = useState(null)

  const save = () => {
    const text = editText.trim()
    setEditText(null)
    if (text && text !== memory.text) onChange({ text })
  }

  return (
    <li className={`nb-entry${memory.pinned ? ' pinned' : ''}${memory.forgotten ? ' forgotten' : ''}`}>
      {editText !== null ? (
        <div className="nb-edit">
          <AutoTextarea autoFocus value={editText} rows={3} aria-label="Memory text"
            onChange={(e) => setEditText(e.target.value)} />
          <div className="nb-row">
            <button className="primary" onClick={save}>Save</button>
            <button onClick={() => setEditText(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <div className="nb-entry-text static">{memory.text}</div>
          <div className="nb-entry-meta">
            {memory.pinned && <span className="nb-chip">Pinned</span>}
            {memory.forgotten && <span className="nb-chip">Forgotten</span>}
            {!memory.embedded && !memory.forgotten && (
              <span className="nb-chip" title="Embedded on the next turn">Not embedded yet</span>
            )}
            <span className="nb-muted">
              {memory.source_start != null && `Actions ${memory.source_start}–${memory.source_end} · `}
              used {memory.use_count}×
            </span>
            <span className="nb-tools">
              <button className="nb-icon" aria-pressed={memory.pinned}
                title={memory.pinned ? 'Unpin' : 'Pin (always included in context)'}
                aria-label={memory.pinned ? 'Unpin memory' : 'Pin memory'}
                onClick={() => onChange({ pinned: !memory.pinned })}>📌</button>
              {memory.forgotten && (
                <button className="nb-icon" title="Restore this memory" aria-label="Restore memory"
                  onClick={() => onChange({ forgotten: false })}>↩</button>
              )}
              <button className="nb-icon" title="Edit" aria-label="Edit memory"
                onClick={() => setEditText(memory.text)}>✎</button>
              <button className="nb-icon" title="Delete" aria-label="Delete memory"
                onClick={onDelete}>✕</button>
            </span>
          </div>
        </>
      )}
    </li>
  )
}

// A settings row with a switch. The label and the hint name and describe the
// input, so a screen reader reads the setting instead of "on".
function SettingSwitch({ id, label, hint, checked, disabled, onChange }) {
  return (
    <div className={`mem-setting${disabled ? ' disabled' : ''}`}>
      <div className="mem-setting-text">
        <label htmlFor={id}>{label}</label>
        <span id={`${id}-hint`} className="nb-muted">{hint}</span>
      </div>
      <input id={id} type="checkbox" role="switch" className="switch" checked={checked}
        disabled={disabled} aria-describedby={`${id}-hint`}
        onChange={(e) => onChange(e.target.checked)} />
    </div>
  )
}

function MemoryPanel({ adventure, setAdventure, refreshKey, notebook, onNotebookReload,
  lastAiId, notebookFocus, onNotebookFocused }) {
  const [memories, setMemories] = useState(null)
  const [newText, setNewText] = useState('')
  // The server runs no memory work on the shared demo key, so Advanced memory
  // would do nothing there.
  const [usingDemo, setUsingDemo] = useState(false)

  useEffect(() => {
    api.getMe().then((me) => setUsingDemo(!!me?.demo?.using_demo)).catch(() => {})
  }, [])

  const load = useCallback(() => {
    api.listMemories(adventure.id).then(setMemories).catch(() => setMemories([]))
  }, [adventure.id])

  // Summarization runs in the background after a turn, so also refresh shortly after.
  useEffect(() => {
    load()
    const timer = setTimeout(load, 4000)
    return () => clearTimeout(timer)
  }, [load, refreshKey])

  const toast = useToast()
  const [settingUp, setSettingUp] = useState(false)
  const [basicOpen, setBasicOpen] = useState(!adventure.advanced_memory)

  const setFlag = async (field, value) => {
    // Turning Advanced memory on opens the setup card first. The mode starts,
    // and the story is read, only when the player presses Start.
    if (field === 'advanced_memory' && value) {
      setSettingUp(true)
      return
    }
    if (field === 'advanced_memory') setSettingUp(false)
    setAdventure({ ...adventure, [field]: value })
    try {
      await api.updateAdventure(adventure.id, { [field]: value })
    } catch (err) {
      setAdventure({ ...adventure, [field]: !value })
      toast(err.message, 'error')
    }
  }

  // Errors propagate to NotebookSetup, which shows them inline.
  const startNotebook = async () => {
    await api.updateAdventure(adventure.id, { advanced_memory: true })
    setAdventure({ ...adventure, advanced_memory: true })
    setSettingUp(false)
    setBasicOpen(false)
    onNotebookReload()
  }

  const change = async (memory, data) => {
    try {
      const updated = await api.updateMemory(adventure.id, memory.id, data)
      setMemories((prev) => prev.map((m) => (m.id === memory.id ? updated : m)))
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  const remove = async (memory) => {
    try {
      await api.deleteMemory(adventure.id, memory.id)
      setMemories((prev) => prev.filter((m) => m.id !== memory.id))
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  const add = async () => {
    const text = newText.trim()
    if (!text) return
    setNewText('')
    try {
      const memory = await api.createMemory(adventure.id, text)
      setMemories((prev) => [...prev, memory])
    } catch (err) {
      // Put the text back, or the memory the player typed is gone.
      setNewText(text)
      toast(err.message, 'error')
    }
  }

  const active = memories?.filter((m) => !m.forgotten) ?? []
  const forgotten = memories?.filter((m) => m.forgotten) ?? []

  return (
    <div className="mem">
      <section className="mem-settings" aria-label="Memory settings">
        <SettingSwitch id="mem-auto" label="Auto-summarization" checked={adventure.auto_summarize}
          hint="Writes memories every 6 actions and the Story Summary every 15."
          onChange={(v) => setFlag('auto_summarize', v)} />
        <SettingSwitch id="mem-bank" label="Memory Bank" checked={adventure.memory_bank_enabled}
          hint="Pulls the most relevant memories into each turn. Needs an embedding model."
          onChange={(v) => setFlag('memory_bank_enabled', v)} />
        <SettingSwitch id="mem-advanced" label="Advanced memory"
          checked={adventure.advanced_memory || settingUp} disabled={usingDemo}
          hint={usingDemo
            ? 'Needs your own API key. Add one in Settings.'
            : 'A notebook of topics the AI keeps current. Uses both settings above.'}
          onChange={(v) => setFlag('advanced_memory', v)} />
      </section>

      {settingUp && !adventure.advanced_memory && (
        <NotebookSetup advId={adventure.id} onStart={startNotebook}
          onCancel={() => setSettingUp(false)} />
      )}
      {adventure.advanced_memory && (
        <NotebookPanel advId={adventure.id} notebook={notebook} onReload={onNotebookReload}
          lastAiId={lastAiId} focusTopicId={notebookFocus} onFocused={onNotebookFocused} />
      )}

      <section className="mem-basic">
        <h3 className="nb-title-row">
          <button type="button" className="nb-topic-toggle" aria-expanded={basicOpen}
            aria-controls="mem-basic-body" onClick={() => setBasicOpen(!basicOpen)}>
            <span className="nb-chevron" aria-hidden="true">›</span>
            <span className="nb-topic-name">Basic memories</span>
            {memories && <span className="nb-count">{active.length}</span>}
          </button>
          {basicOpen && <button type="button" onClick={load}>Refresh</button>}
        </h3>
        {basicOpen && (
          <div id="mem-basic-body">
            {!memories && <div className="nb-empty">Loading…</div>}
            {memories && active.length === 0 && (
              <div className="nb-empty">
                No memories yet. They are written as you play, from action 12 on, or
                add one below.
              </div>
            )}
            {active.length > 0 && (
              <ul className="nb-entries">
                {active.map((m) => (
                  <MemoryRow key={m.id} memory={m}
                    onChange={(data) => change(m, data)} onDelete={() => remove(m)} />
                ))}
              </ul>
            )}
            <div className="input-bar nb-add-entry">
              <input type="text" value={newText} placeholder="Add a memory manually…"
                aria-label="New memory"
                onChange={(e) => setNewText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
              <button onClick={add}>Add</button>
            </div>
            {forgotten.length > 0 && (
              <>
                <h4 className="mem-subhead">Forgotten ({forgotten.length})</h4>
                <ul className="nb-entries">
                  {forgotten.map((m) => (
                    <MemoryRow key={m.id} memory={m}
                      onChange={(data) => change(m, data)} onDelete={() => remove(m)} />
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

export { MemoryPanel }
