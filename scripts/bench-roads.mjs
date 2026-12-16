import {readFileSync} from 'node:fs'
import {VectorTile} from '@mapbox/vector-tile'
import {PbfReader} from 'pbf'
import {TrafficRoadNetwork as N} from '../src/game/TrafficBots.ts'
const vt=new VectorTile(new PbfReader(readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf')))
const get=l=>Array.from({length:vt.layers[l].length},(_,i)=>vt.layers[l].feature(i).toGeoJSON(7808,6190,14))
const roads=get('transportation')

const percentile = (a, q) => a.slice().sort((x,y) => x-y)[Math.ceil(a.length*q)-1].toFixed(2)
for (const sliced of [false, true]) {
  const totals = [], peaks = []
  for (let i = -5; i < 30; i++) {
    const start = performance.now()
    const network = new N()
    network.addFeatures(roads)
    let peak = 0
    if (sliced) {
      const steps = network.flushSteps(1.5)
      for (;;) {
        const before = performance.now()
        const step = steps.next()
        peak = Math.max(peak, performance.now() - before)
        if (step.done) break
      }
    } else network.flushRebuild()
    const total = performance.now() - start
    if (i >= 0) { totals.push(total); peaks.push(peak) }
    if (!i) console.log(process.version, roads.length, network.nodes.size)
  }
  for (const [label, values] of sliced ? [['sliced', totals], ['peak', peaks]] : [['sync', totals]]) {
    console.log(label, 'ms median / p95', percentile(values, .5), percentile(values, .95))
  }
}
