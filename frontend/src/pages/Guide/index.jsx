import { useEffect, useState } from 'react'
import { Link, Navigate, NavLink, useParams } from 'react-router-dom'
import Diagram from './Diagram.jsx'
import { GROUPS } from './topics.js'

// Joins every string inside a topic, without its markup, so that search reads
// the text the player sees.
const words = (value) => (typeof value === 'string'
  ? value.replace(/[`*]/g, '')
  : Object.values(value).map(words).join(' '))

const TOPICS = GROUPS.flatMap((group) => group.topics)
const SEARCH_TEXT = new Map(TOPICS.map((t) => [t.id, words(t).toLowerCase()]))

// Code comes first, so that `**word**` inside backticks stays as typed.
const MARKUP = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/

/** Renders **bold**, `code`, and [links](topic-id) in one line of guide text. */
function Rich({ text }) {
  return text.split(MARKUP).map((part, i) => {
    if (i % 2 === 0) return part
    if (part[0] === '`') return <code key={i}>{part.slice(1, -1)}</code>
    if (part[0] === '*') return <strong key={i}>{part.slice(2, -2)}</strong>
    const [label, to] = part.slice(1, -1).split('](')
    return <Link key={i} to={to[0] === '/' ? to : `/guide/${to}`}>{label}</Link>
  })
}

const items = (list) => list.map((text) => <li key={text}><Rich text={text} /></li>)

function Box({ kind, title, children }) {
  return (
    <section className={`guide-box ${kind}`}>
      <h3>{title}</h3>
      {children}
    </section>
  )
}

/** Boxes joined by arrows. Each step is a label, such as who acts, and a text. */
function Flow({ steps }) {
  return (
    <ol className="guide-flow">
      {steps.map(([label, text], i) => (
        <li key={i}><b>{label}</b><span><Rich text={text} /></span></li>
      ))}
    </ol>
  )
}

/** Yes-or-no questions, top to bottom. The last row is the answer if all are no. */
function Decide({ rows }) {
  return (
    <ol className="guide-decide">
      {rows.slice(0, -1).map(([question, answer]) => (
        <li key={question}>
          <span className="ask">{question}</span>
          <span className="yes">Yes</span>
          <span className="answer"><Rich text={answer} /></span>
        </li>
      ))}
      <li><span className="answer"><Rich text={rows.at(-1)} /></span></li>
    </ol>
  )
}

function Block({ block }) {
  if (typeof block === 'string') return <p><Rich text={block} /></p>
  if (block.h) return <h2><Rich text={block.h} /></h2>
  if (block.list) return <ul>{items(block.list)}</ul>
  if (block.steps) return <ol>{items(block.steps)}</ol>
  if (block.tips) return <Box kind="tips" title="Tips"><ul>{items(block.tips)}</ul></Box>
  if (block.avoid) return <Box kind="avoid" title="What not to do"><ul>{items(block.avoid)}</ul></Box>
  if (block.note) return <Box kind="note" title="Important"><p><Rich text={block.note} /></p></Box>
  if (block.example) {
    return (
      <Box kind="example" title={`Example: ${block.example}`}>
        {block.code
          ? <pre tabIndex={0}>{block.code}</pre>
          : block.text.map((line) => <p key={line}><Rich text={line} /></p>)}
      </Box>
    )
  }
  if (!block.table) {
    return (
      <figure className="guide-figure">
        <figcaption>{block.caption}</figcaption>
        {block.flow && <Flow steps={block.flow} />}
        {block.decide && <Decide rows={block.decide} />}
        {block.diagram && <Diagram name={block.diagram} />}
      </figure>
    )
  }
  const [head, ...rows] = block.table
  return (
    <div className="guide-table" tabIndex={0} role="group" aria-label={`Table: ${head.filter(Boolean).join(', ')}`}>
      <table>
        <thead>
          <tr>{head.map((cell) => (cell ? <th key={cell} scope="col">{cell}</th> : <td key="corner" />))}</tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]}>{row.map((cell, i) => <td key={head[i]}><Rich text={cell} /></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The topic list. The contents page also shows each topic's summary. */
function Contents({ query, setQuery, summaries }) {
  const wanted = query.trim().toLowerCase()
  const groups = GROUPS
    .map((g) => ({ ...g, topics: g.topics.filter((t) => SEARCH_TEXT.get(t.id).includes(wanted)) }))
    .filter((g) => g.topics.length > 0)
  return (
    <>
      <input type="text" className="search-input" value={query} placeholder="Search the guide…"
        aria-label="Search the guide" onChange={(e) => setQuery(e.target.value)} />
      <div role="status">
        {groups.length === 0 && <p className="dim">No topic contains “{query.trim()}”.</p>}
      </div>
      {groups.map((group) => (
        <section key={group.title}>
          <h2>{group.title}</h2>
          <ul>
            {group.topics.map((t) => (
              <li key={t.id}>
                <NavLink to={`/guide/${t.id}`}>{t.title}</NavLink>
                {summaries && <p>{t.summary}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}

export default function Guide() {
  const { topic: id } = useParams()
  const [query, setQuery] = useState('')
  useEffect(() => {
    // The sidebar scrolls on its own, so bring the open topic into view there.
    // That can also move the page, so reset the page afterwards.
    document.querySelector('.guide-side .active')?.scrollIntoView({ block: 'nearest' })
    window.scrollTo(0, 0)
  }, [id])

  if (!id) {
    return (
      <div className="page guide">
        <div className="page-header"><h1>Guide</h1></div>
        <p className="guide-lede">
          How each part of AI D&D works, with examples, tips, and mistakes to avoid.
          If you are new, read the first group, and then start a story.
        </p>
        <nav className="guide-index" aria-label="Guide topics">
          <Contents query={query} setQuery={setQuery} summaries />
        </nav>
      </div>
    )
  }

  const at = TOPICS.findIndex((t) => t.id === id)
  if (at === -1) return <Navigate to="/guide" replace />
  const topic = TOPICS[at]
  const previous = TOPICS[at - 1]
  const next = TOPICS[at + 1]

  return (
    <div className="page guide guide-layout">
      <nav className="guide-side" aria-label="Guide topics">
        <Contents query={query} setQuery={setQuery} />
      </nav>
      <article className="guide-topic">
        <Link to="/guide" className="guide-back">‹ All topics</Link>
        <h1>{topic.title}</h1>
        <p className="guide-lede">{topic.summary}</p>
        {topic.body.map((block, i) => <Block key={i} block={block} />)}
        <nav className="guide-pager" aria-label="Previous and next topic">
          {previous && <Link to={`/guide/${previous.id}`}>‹ {previous.title}</Link>}
          {next && <Link className="next" to={`/guide/${next.id}`}>{next.title} ›</Link>}
        </nav>
      </article>
    </div>
  )
}
