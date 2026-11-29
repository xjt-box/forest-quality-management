import assert from 'node:assert/strict'
import {
  nextSelectedPlot,
  shouldAmplifyPlot,
} from '../src/components/mapInteraction.ts'

assert.equal(shouldAmplifyPlot('a', 'a', null), true)
assert.equal(shouldAmplifyPlot('a', null, 'a'), true)
assert.equal(shouldAmplifyPlot('a', 'b', 'c'), false)
assert.equal(nextSelectedPlot(null, 'plot-09'), 'plot-09')
assert.equal(nextSelectedPlot('plot-07', 'plot-09'), 'plot-09')

console.log('mapInteraction tests passed')
