import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api'
import { ScenarioArt, splitTags, useBeginAdventure, useToast } from '../components'

/** What a story is about, with the ways to play it or change it. */
export default function ScenarioSummary() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const [scenario, setScenario] = useState(null)
  const [copying, setCopying] = useState(false)
  const { start: startAdventure, modal } = useBeginAdventure()

  useEffect(() => {
    api.getScenario(id).then(setScenario).catch(() => navigate('/scenarios'))
  }, [id, navigate])

  // Nobody owns a built-in story, so changing one means changing a copy. The
  // export bundle already carries the cards, scripts, stats, and artwork.
  const customize = async () => {
    setCopying(true)
    try {
      const bundle = await api.exportScenario(id)
      const { scenario: copy } = await api.importScenario({
        ...bundle, title: `${bundle.title} (my copy)`,
      })
      navigate(`/scenarios/${copy.id}/edit`)
    } catch (err) {
      toast(err.message, 'error')
      setCopying(false)
    }
  }

  if (!scenario) return null
  const opening = scenario.prompt.trim().split(/\n\s*\n/)[0]

  return (
    <div className="page scenario-summary">
      <header className="card-head">
        <ScenarioArt image={scenario.image} icon={scenario.icon} title={scenario.title} large />
        <h1>{scenario.title}</h1>
      </header>
      <p className="scenario-about">{scenario.description || 'No description yet.'}</p>
      <div className="tag-cluster">
        {splitTags(scenario.tags).map((tag) => <span key={tag} className="tag small">{tag}</span>)}
      </div>
      {opening && (
        <section>
          <h2>How it begins</h2>
          <blockquote>{opening}</blockquote>
        </section>
      )}
      <div className="scenario-actions">
        <button className="primary" onClick={(e) => startAdventure(e, scenario.id)}>Play</button>
        {scenario.is_public ? (
          <button onClick={customize} disabled={copying}
            title="Make your own copy of this story and edit it">
            {copying ? 'Copying…' : 'Customize'}
          </button>
        ) : (
          <button onClick={() => navigate(`/scenarios/${id}/edit`)}>Edit</button>
        )}
      </div>
      {modal}
    </div>
  )
}
