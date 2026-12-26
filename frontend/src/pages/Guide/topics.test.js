// Run with `node src/pages/Guide/topics.test.js` from `frontend`. Fails if two
// topics share an id, or if a topic links to an id that does not exist.
import assert from 'node:assert/strict'
import { GROUPS } from './topics.js'

const topics = GROUPS.flatMap((group) => group.topics)
const ids = topics.map((topic) => topic.id)
assert.equal(new Set(ids).size, ids.length, 'duplicate topic id')

for (const topic of topics) {
  for (const [, target] of JSON.stringify(topic).matchAll(/\]\(([^)]+)\)/g)) {
    assert.ok(target.startsWith('/') || ids.includes(target), `${topic.id} links to ${target}`)
  }
}
