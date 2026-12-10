import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../api'
import { pickJSONFile, useToast } from '../components'

export default function Scripts() {
  const [scripts, setScripts] = useState(null)
  const navigate = useNavigate()
  const toast = useToast()

  useEffect(() => {
    api.listScripts().then(setScripts).catch(() => setScripts([]))
  }, [])

  const createScript = async () => {
    const script = await api.createScript({
      name: 'New Script',
      input_js: '// onInput — modify the player\'s input\nconst modifier = (text) => {\n  return { text }\n}\nmodifier(text)\n',
    })
    navigate(`/scripts/${script.id}`)
  }

  const importScript = async () => {
    try {
      const bundle = await pickJSONFile()
      const script = await api.importScript(bundle)
      navigate(`/scripts/${script.id}`)
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>Scripts</h1>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={importScript}>Import</button>
          <button className="primary" onClick={createScript}>+ New Script</button>
        </div>
      </div>
      {scripts === null ? null : scripts.length === 0 ? (
        <div className="empty">
          No scripts yet. Scripts are AI Dungeon-compatible JavaScript modifiers
          (onInput / onModelContext / onOutput) you can attach to scenarios.
        </div>
      ) : (
        <div className="card-grid">
          {scripts.map((s) => (
            <div key={s.id} className="card" onClick={() => navigate(`/scripts/${s.id}`)}>
              {/* The link is the keyboard's way in; see ScenarioCard. */}
              <h3>
                <Link to={`/scripts/${s.id}`} className="card-link" onClick={(e) => e.stopPropagation()}>{s.name}</Link>
              </h3>
              <p>{s.description || 'No description'}</p>
              <div className="meta">
                {['library', 'input', 'context', 'output']
                  .filter((slot) => s[`${slot}_js`].trim())
                  .join(' · ') || 'empty'}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
